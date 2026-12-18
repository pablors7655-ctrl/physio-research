import { XMLParser } from 'fast-xml-parser';
import {
  buildResolutionCacheKey,
  getCachedFullTextByPmcid,
  getCachedIdResolution,
  getEuropePmcCircuitStatus,
  normalizePmcidKey,
  recordEuropePmcXmlFailure,
  recordEuropePmcXmlSuccess,
  setCachedFullTextByPmcid,
  setCachedIdResolution,
  shouldBypassEuropePmcXml,
} from '@/lib/retrieval/full-text-cache';
import type {
  FullTextDecisionLog,
  FullTextFetchAttemptLog,
  FullTextProvenance,
  FullTextRetrievalStatus,
  FullTextSection,
  FullTextSectionCategory,
  NormalizedStudy,
} from '@/lib/types';

const EUROPE_PMC_REST = 'https://www.ebi.ac.uk/europepmc/webservices/rest';
const NCBI_EFETCH_PMC = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi';

export interface ResilientFetchOptions {
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
  failFastOnTimeoutOr5xx?: boolean;
}

interface InFlightXmlOutcome {
  provider: 'europe_pmc_xml' | 'ncbi_pmc_efetch';
  source: 'europe_pmc' | 'pmc_resolved' | 'ncbi_pmc';
  url: string;
  resolvedViaFallback: boolean;
  parsed?: ParsedJatsArticle;
  statusCode?: number;
  logs: FullTextFetchAttemptLog[];
  decisionLogs: FullTextDecisionLog[];
  transient: boolean;
  notAccessible: boolean;
  failureMessage?: string;
}

const inFlightXmlByPmcid = new Map<string, Promise<InFlightXmlOutcome>>();

function emitStructuredRetrievalLog(
  entry: FullTextDecisionLog,
  forceLog = false
): void {
  if (!forceLog && process.env.NODE_ENV === 'test') return;
  console.info(
    `[PhysioResearch][RetrievalOA] ${JSON.stringify(entry)}`
  );
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeRetryDelayMs(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  retryAfterHeader?: string | null
): number {
  if (baseDelayMs <= 0) return 0;
  if (retryAfterHeader) {
    const secs = Number(retryAfterHeader.trim());
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(maxDelayMs, Math.round(secs * 1000));
    }
  }
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.max(0, attempt - 1));
  const jitter = Math.floor(Math.random() * Math.max(10, Math.round(baseDelayMs * 0.4)));
  return Math.min(maxDelayMs, exp + jitter);
}

async function fetchTextWithResilientRetry(
  provider: 'europe_pmc_search' | 'europe_pmc_xml' | 'ncbi_pmc_efetch',
  url: string,
  accept: string,
  options?: ResilientFetchOptions & { logUrl?: string }
): Promise<{
  ok: boolean;
  statusCode?: number;
  transient: boolean;
  timedOut?: boolean;
  text?: string;
  errorMessage?: string;
  logs: FullTextFetchAttemptLog[];
}> {
  const timeoutMs = Math.max(500, options?.timeoutMs ?? 12000);
  const maxRetries = Math.max(0, options?.maxRetries ?? 1);
  const baseDelayMs = Math.max(0, options?.retryBaseDelayMs ?? 300);
  const maxDelayMs = Math.max(baseDelayMs, options?.retryMaxDelayMs ?? 3000);
  const displayUrl = options?.logUrl ?? url;
  const logs: FullTextFetchAttemptLog[] = [];

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    const started = Date.now();
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: accept },
        cache: 'no-store',
      });
      const durationMs = Date.now() - started;

      if (res.ok) {
        const text = await res.text();
        logs.push({
          provider,
          url: displayUrl,
          attempt,
          statusCode: res.status,
          durationMs,
          outcome: 'success',
        });
        return {
          ok: true,
          statusCode: res.status,
          transient: false,
          text,
          logs,
        };
      }

      const isTransient = res.status === 429 || res.status >= 500;
      const outcome: FullTextFetchAttemptLog['outcome'] =
        res.status === 429
          ? 'rate_limited'
          : res.status === 404
            ? 'not_found'
            : res.status >= 500
              ? 'server_error'
              : 'network_error';
      const detail = `HTTP ${res.status}`;
      logs.push({
        provider,
        url: displayUrl,
        attempt,
        statusCode: res.status,
        durationMs,
        outcome,
        detail,
      });

      if (isTransient && attempt <= maxRetries) {
        const shouldFailFast =
          Boolean(options?.failFastOnTimeoutOr5xx) && res.status >= 500;
        if (!shouldFailFast) {
          const delayMs = computeRetryDelayMs(
            attempt,
            baseDelayMs,
            maxDelayMs,
            res.headers.get('Retry-After')
          );
          await sleep(delayMs);
          continue;
        }
      }

      return {
        ok: false,
        statusCode: res.status,
        transient: isTransient,
        errorMessage: detail,
        logs,
      };
    } catch (err) {
      const durationMs = Date.now() - started;
      const message = err instanceof Error ? err.message : String(err);
      const errName = err instanceof Error ? err.name : '';
      const timedOut =
        errName === 'TimeoutError' ||
        errName === 'AbortError' ||
        /timeout|abort|timed out/i.test(message);

      logs.push({
        provider,
        url: displayUrl,
        attempt,
        timedOut,
        durationMs,
        outcome: timedOut ? 'timeout' : 'network_error',
        detail: message,
      });

      if (attempt <= maxRetries && !options?.failFastOnTimeoutOr5xx) {
        const delayMs = computeRetryDelayMs(attempt, baseDelayMs, maxDelayMs);
        await sleep(delayMs);
        continue;
      }

      return {
        ok: false,
        transient: true,
        timedOut,
        errorMessage: message,
        logs,
      };
    }
  }

  return {
    ok: false,
    transient: true,
    errorMessage: 'Se agotaron los reintentos de recuperación.',
    logs,
  };
}

const jatsParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  isArray: (name) =>
    ['sec', 'p', 'table-wrap', 'tr', 'td', 'th', 'article-id'].includes(name),
});

function extractText(node: unknown): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractText).filter(Boolean).join(' ');
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    const parts: string[] = [];
    if ('#text' in obj) parts.push(extractText(obj['#text']));
    for (const [k, v] of Object.entries(obj)) {
      if (k === '#text' || k.startsWith('@_') || k === 'xref') continue;
      parts.push(extractText(v));
    }
    return parts.filter(Boolean).join(' ');
  }
  return '';
}

function cleanText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

export function classifyFullTextHeading(
  heading: string,
  kind: 'section' | 'table' = 'section'
): FullTextSectionCategory {
  if (kind === 'table') return 'tables';
  const lower = heading.toLowerCase();

  if (/\blimitation|strengths and limitations|methodological quality/i.test(lower)) {
    return 'limitations';
  }
  if (/\bconclusion|clinical implication|summary/i.test(lower)) {
    return 'conclusions';
  }
  if (/\bresult|finding|outcome|efficacy|effectiveness|effect/i.test(lower)) {
    return 'results';
  }
  if (/\bparticipant|patient|subject|sample|population|eligib|inclusion|exclusion|recruitment/i.test(lower)) {
    return 'participants';
  }
  if (/\bintervention|treatment|exercise|training|therapy|rehabilitation|protocol/i.test(lower)) {
    return 'intervention';
  }
  if (/\bmethod|methodology|materials|study design|procedure|statistical|analysis/i.test(lower)) {
    return 'methods';
  }
  if (/\bdiscussion|interpretation/i.test(lower)) {
    return 'discussion';
  }
  if (/\bintroduction|background|rationale|objective|aim|purpose/i.test(lower)) {
    return 'introduction';
  }
  return 'other';
}

function extractTableRowCells(rowNode: Record<string, unknown>): string[] {
  const cells: string[] = [];
  for (const key of ['th', 'td']) {
    const arr = rowNode[key];
    if (Array.isArray(arr)) {
      for (const cell of arr) {
        const text = cleanText(extractText(cell));
        if (text) cells.push(text);
      }
    }
  }
  return cells;
}

function formatTableWrap(tw: Record<string, unknown>, index: number): FullTextSection | null {
  const label = cleanText(extractText(tw.label)) || `Tabla ${index + 1}`;
  const caption = cleanText(extractText(tw.caption));
  const heading = caption ? `${label}: ${caption}` : label;

  const lines: string[] = [];
  const tableNode = tw.table as Record<string, unknown> | undefined;
  if (tableNode) {
    for (const partKey of ['thead', 'tbody']) {
      const part = tableNode[partKey] as Record<string, unknown> | undefined;
      if (part && Array.isArray(part.tr)) {
        for (const row of part.tr as Array<Record<string, unknown>>) {
          const cells = extractTableRowCells(row);
          if (cells.length > 0) {
            lines.push(cells.join(' | '));
          }
        }
      }
    }
    if (Array.isArray(tableNode.tr)) {
      for (const row of tableNode.tr as Array<Record<string, unknown>>) {
        const cells = extractTableRowCells(row);
        if (cells.length > 0) {
          lines.push(cells.join(' | '));
        }
      }
    }
  }

  const foot = cleanText(extractText(tw['table-wrap-foot']));
  if (foot) {
    lines.push(`Nota de tabla: ${foot}`);
  }

  const bodyText = lines.join('\n').trim() || caption;
  if (!bodyText) return null;

  return {
    heading,
    text: bodyText,
    category: 'tables',
    kind: 'table',
    tableLabel: label,
  };
}

function collectSectionsAndTables(
  secNodes: Array<Record<string, unknown>>,
  out: FullTextSection[],
  tableCounter: { count: number }
) {
  for (const sec of secNodes) {
    const heading = cleanText(extractText(sec.title)) || 'Sección';
    const paragraphs = Array.isArray(sec.p)
      ? sec.p.map((p) => cleanText(extractText(p))).filter(Boolean)
      : [];

    if (paragraphs.length > 0) {
      out.push({
        heading,
        text: paragraphs.join('\n\n'),
        category: classifyFullTextHeading(heading, 'section'),
        kind: 'section',
      });
    }

    if (Array.isArray(sec['table-wrap'])) {
      for (const tw of sec['table-wrap'] as Array<Record<string, unknown>>) {
        const tableSection = formatTableWrap(tw, tableCounter.count);
        if (tableSection) {
          out.push(tableSection);
          tableCounter.count++;
        }
      }
    }

    if (Array.isArray(sec.sec)) {
      collectSectionsAndTables(
        sec.sec as Array<Record<string, unknown>>,
        out,
        tableCounter
      );
    }
  }
}

export interface ParsedJatsArticle {
  sections: FullTextSection[];
  articleTitle: string | null;
  pmcid: string | null;
  pmid: string | null;
  doi: string | null;
}

function normalizeTitleTokens(title: string): string[] {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3);
}

export function computeTitleOverlapSimilarity(a: string, b: string): number {
  const tokensA = new Set(normalizeTitleTokens(a));
  const tokensB = new Set(normalizeTitleTokens(b));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection++;
  }
  const union = new Set([...tokensA, ...tokensB]).size;
  return union === 0 ? 0 : intersection / union;
}

export function parseJatsFullTextXml(xml: string): ParsedJatsArticle {
  type JatsArticleShape = {
    front?: {
      'article-meta'?: {
        'article-id'?: Array<Record<string, unknown>>;
        'title-group'?: {
          'article-title'?: unknown;
        };
      };
    };
    body?: {
      sec?: Array<Record<string, unknown>>;
      'table-wrap'?: Array<Record<string, unknown>>;
    };
    'floats-group'?: {
      'table-wrap'?: Array<Record<string, unknown>>;
    };
  };

  const parsed = jatsParser.parse(xml) as {
    article?: JatsArticleShape | JatsArticleShape[];
    'pmc-articleset'?: {
      article?: JatsArticleShape | JatsArticleShape[];
    };
  };

  const rawArticle = parsed.article ?? parsed['pmc-articleset']?.article;
  const article = Array.isArray(rawArticle) ? rawArticle[0] : rawArticle;

  const articleMeta = article?.front?.['article-meta'];
  const idNodes = articleMeta?.['article-id'] ?? [];

  let pmcid: string | null = null;
  let pmid: string | null = null;
  let doi: string | null = null;

  for (const node of idNodes) {
    const idType = String(node['@_pub-id-type'] ?? '').toLowerCase();
    const rawVal = cleanText(extractText(node));
    if (!rawVal) continue;

    if ((idType === 'pmc' || idType === 'pmcid' || idType === 'pmc-uid') && !pmcid) {
      pmcid = /^PMC/i.test(rawVal)
        ? rawVal.toUpperCase()
        : `PMC${rawVal.replace(/\D/g, '')}`;
    } else if (idType === 'pmid' && !pmid) {
      pmid = rawVal.replace(/\D/g, '') || null;
    } else if (idType === 'doi' && !doi) {
      doi = rawVal
        .toLowerCase()
        .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
        .trim();
    }
  }

  const rawTitle = articleMeta?.['title-group']?.['article-title'];
  const articleTitle = rawTitle ? cleanText(extractText(rawTitle)) || null : null;

  const sections: FullTextSection[] = [];
  const tableCounter = { count: 0 };

  const rootSections = article?.body?.sec ?? [];
  collectSectionsAndTables(rootSections, sections, tableCounter);

  const directBodyTables = article?.body?.['table-wrap'] ?? [];
  for (const tw of directBodyTables) {
    const tableSection = formatTableWrap(tw, tableCounter.count);
    if (tableSection) {
      sections.push(tableSection);
      tableCounter.count++;
    }
  }

  const floatTables = article?.['floats-group']?.['table-wrap'] ?? [];
  for (const tw of floatTables) {
    const tableSection = formatTableWrap(tw, tableCounter.count);
    if (tableSection) {
      sections.push(tableSection);
      tableCounter.count++;
    }
  }

  return {
    sections,
    articleTitle,
    pmcid,
    pmid,
    doi,
  };
}

export function verifyJatsDocumentIdentity(
  expected: Pick<NormalizedStudy, 'title' | 'pmid' | 'pmcid' | 'doi'>,
  parsed: ParsedJatsArticle,
  requestedPmcid: string
): {
  identityVerified: boolean;
  titleSimilarity: number;
  failureReason?: string;
} {
  const cleanRequested = requestedPmcid.trim().toUpperCase();

  if (parsed.pmcid && parsed.pmcid !== cleanRequested) {
    return {
      identityVerified: false,
      titleSimilarity: 0,
      failureReason: `El PMCID del XML (${parsed.pmcid}) no coincide con el solicitado (${cleanRequested}).`,
    };
  }

  if (expected.pmid && parsed.pmid && expected.pmid.trim() !== parsed.pmid) {
    return {
      identityVerified: false,
      titleSimilarity: 0,
      failureReason: `El PMID del XML (${parsed.pmid}) no coincide con el del estudio (${expected.pmid}).`,
    };
  }

  if (expected.doi && parsed.doi) {
    const normExpectedDoi = expected.doi
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
    if (normExpectedDoi !== parsed.doi) {
      return {
        identityVerified: false,
        titleSimilarity: 0,
        failureReason: `El DOI del XML (${parsed.doi}) no coincide con el del estudio (${normExpectedDoi}).`,
      };
    }
  }

  const titleSimilarity = parsed.articleTitle
    ? computeTitleOverlapSimilarity(expected.title, parsed.articleTitle)
    : 1;

  const hasMatchingExternalId =
    Boolean(expected.pmid && parsed.pmid && expected.pmid.trim() === parsed.pmid) ||
    Boolean(
      expected.doi &&
        parsed.doi &&
        expected.doi.trim().toLowerCase() === parsed.doi.trim().toLowerCase()
    );

  if (
    parsed.articleTitle &&
    !hasMatchingExternalId &&
    titleSimilarity < 0.35
  ) {
    return {
      identityVerified: false,
      titleSimilarity,
      failureReason: `El título del documento XML ("${parsed.articleTitle}") no corresponde al estudio identificado (similitud ${(titleSimilarity * 100).toFixed(0)}%).`,
    };
  }

  return {
    identityVerified: true,
    titleSimilarity,
  };
}

function evaluateExtractedCompleteness(
  sections: FullTextSection[]
): FullTextRetrievalStatus {
  if (sections.length === 0) return 'retrieval_failed';

  const totalChars = sections.reduce((acc, s) => acc + s.text.length, 0);
  const categories = new Set(
    sections.map((s) => s.category ?? classifyFullTextHeading(s.heading))
  );
  const hasCoreMethods =
    categories.has('methods') ||
    categories.has('participants') ||
    categories.has('intervention');
  const hasCoreResults =
    categories.has('results') || categories.has('tables');

  if ((hasCoreMethods && hasCoreResults && totalChars >= 800) || (sections.length >= 3 && totalChars >= 1200)) {
    return 'full_text_open';
  }

  return 'full_text_partial';
}

function normalizeDoiClean(doi: string): string {
  return doi
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
}

function buildSafeNcbiPmcEfetchUrl(pmcid: string): {
  fetchUrl: string;
  safeUrl: string;
} {
  const email = process.env.NCBI_CONTACT_EMAIL ?? 'contact@physioresearch.local';
  const apiKey = process.env.NCBI_API_KEY?.trim();
  const safeUrl = `${NCBI_EFETCH_PMC}?db=pmc&id=${encodeURIComponent(pmcid)}&retmode=xml&tool=PhysioResearch&email=${encodeURIComponent(email)}`;
  const fetchUrl = apiKey
    ? `${safeUrl}&api_key=${encodeURIComponent(apiKey)}`
    : safeUrl;
  return { fetchUrl, safeUrl };
}

function normalizeFetchOptions(
  timeoutMsOrOptions?: number | ResilientFetchOptions
): Required<ResilientFetchOptions> {
  if (typeof timeoutMsOrOptions === 'number') {
    return {
      timeoutMs: timeoutMsOrOptions,
      maxRetries: 1,
      retryBaseDelayMs: 250,
      retryMaxDelayMs: 2500,
      failFastOnTimeoutOr5xx: false,
    };
  }
  return {
    timeoutMs: timeoutMsOrOptions?.timeoutMs ?? 4500,
    maxRetries: timeoutMsOrOptions?.maxRetries ?? 1,
    retryBaseDelayMs: timeoutMsOrOptions?.retryBaseDelayMs ?? 250,
    retryMaxDelayMs: timeoutMsOrOptions?.retryMaxDelayMs ?? 2500,
    failFastOnTimeoutOr5xx: timeoutMsOrOptions?.failFastOnTimeoutOr5xx ?? false,
  };
}

export async function resolveLegalOpenAccessPmcid(
  study: Pick<NormalizedStudy, 'pmcid' | 'pmid' | 'doi' | 'openAccess'>,
  timeoutMsOrOptions: number | ResilientFetchOptions = 8000
): Promise<{
  pmcid: string | null;
  source: 'europe_pmc' | 'pmc_resolved' | 'none';
  isConfirmedOpenAccess: boolean;
  transientError?: boolean;
  cacheHit?: boolean;
  attemptsLog: FullTextFetchAttemptLog[];
  reason?: string;
}> {
  const opts = normalizeFetchOptions(timeoutMsOrOptions);
  const attemptsLog: FullTextFetchAttemptLog[] = [];
  const cacheKey = buildResolutionCacheKey(study);

  // Prioridad 1: PMCID confirmado + bandera Open Access ya verificada (0 peticiones extra)
  if (study.pmcid && /^PMC\d+$/i.test(study.pmcid.trim())) {
    const cleanPmcid = normalizePmcidKey(study.pmcid);
    if (study.openAccess.isOpenAccess) {
      return {
        pmcid: cleanPmcid,
        source: 'europe_pmc',
        isConfirmedOpenAccess: true,
        attemptsLog,
      };
    }

    const cachedRes = getCachedIdResolution(study);
    if (cachedRes) {
      attemptsLog.push({
        provider: 'cache',
        attempt: 1,
        durationMs: 0,
        outcome: 'cache_hit',
        detail: `Resolución en caché para ${cleanPmcid}: ${cachedRes.status}`,
      });
      return {
        pmcid: cachedRes.pmcid,
        source: cachedRes.status === 'resolved_oa' ? 'pmc_resolved' : 'none',
        isConfirmedOpenAccess: cachedRes.status === 'resolved_oa',
        cacheHit: true,
        attemptsLog,
        reason: cachedRes.reason,
      };
    }

    // Prioridad 2: comprobar en Europe PMC si ese PMCID tiene isOpenAccess === 'Y'
    const checkUrl = `${EUROPE_PMC_REST}/search?query=${encodeURIComponent(`PMCID:${cleanPmcid}`)}&format=json&pageSize=1`;
    const checkRes = await fetchTextWithResilientRetry(
      'europe_pmc_search',
      checkUrl,
      'application/json',
      {
        ...opts,
        timeoutMs: Math.min(opts.timeoutMs, 8000),
      }
    );
    attemptsLog.push(...checkRes.logs);

    if (checkRes.ok && checkRes.text) {
      try {
        const data = JSON.parse(checkRes.text) as {
          resultList?: { result?: Array<{ isOpenAccess?: string; pmcid?: string }> };
        };
        const hit = data.resultList?.result?.[0];
        if (hit?.isOpenAccess === 'Y') {
          if (cacheKey) {
            setCachedIdResolution({
              key: cacheKey,
              status: 'resolved_oa',
              pmcid: cleanPmcid,
            });
          }
          return {
            pmcid: cleanPmcid,
            source: 'pmc_resolved',
            isConfirmedOpenAccess: true,
            attemptsLog,
          };
        }
        const reason = `El depósito ${cleanPmcid} no figura con licencia Open Access (isOpenAccess=Y) en Europe PMC para descarga XML.`;
        if (cacheKey) {
          setCachedIdResolution({
            key: cacheKey,
            status: 'not_accessible',
            pmcid: cleanPmcid,
            reason,
          });
        }
        return {
          pmcid: cleanPmcid,
          source: 'none',
          isConfirmedOpenAccess: false,
          attemptsLog,
          reason,
        };
      } catch {
        // Fallback controlado si vino con pmcOpenAccess
      }
    }

    if (study.openAccess.pmcOpenAccess) {
      return {
        pmcid: cleanPmcid,
        source: 'europe_pmc',
        isConfirmedOpenAccess: true,
        attemptsLog,
      };
    }

    if (checkRes.transient) {
      return {
        pmcid: cleanPmcid,
        source: 'none',
        isConfirmedOpenAccess: false,
        transientError: true,
        attemptsLog,
        reason: `Error temporal al verificar licencia OA de ${cleanPmcid} en Europe PMC (${checkRes.errorMessage ?? 'error transitorio'}).`,
      };
    }
  }

  const cachedRes = getCachedIdResolution(study);
  if (cachedRes) {
    attemptsLog.push({
      provider: 'cache',
      attempt: 1,
      durationMs: 0,
      outcome: 'cache_hit',
      detail: `Resolución previa en caché (${cachedRes.status})`,
    });
    return {
      pmcid: cachedRes.pmcid,
      source: cachedRes.status === 'resolved_oa' ? 'pmc_resolved' : 'none',
      isConfirmedOpenAccess: cachedRes.status === 'resolved_oa',
      cacheHit: true,
      attemptsLog,
      reason: cachedRes.reason,
    };
  }

  // Prioridad 3: resolución legal por PMID o DOI en Europe PMC REST
  let query: string | null = null;
  if (study.pmid) {
    query = `EXT_ID:${study.pmid.trim()} AND SRC:MED`;
  } else if (study.doi) {
    query = `DOI:"${normalizeDoiClean(study.doi)}"`;
  }

  if (!query) {
    return {
      pmcid: null,
      source: 'none',
      isConfirmedOpenAccess: false,
      attemptsLog,
      reason: 'El estudio no dispone de PMCID, PMID ni DOI para verificar acceso abierto legal.',
    };
  }

  const url = `${EUROPE_PMC_REST}/search?query=${encodeURIComponent(query)}&format=json&pageSize=1`;
  const searchRes = await fetchTextWithResilientRetry(
    'europe_pmc_search',
    url,
    'application/json',
    {
      ...opts,
      timeoutMs: Math.min(opts.timeoutMs, 8000),
    }
  );
  attemptsLog.push(...searchRes.logs);

  if (!searchRes.ok || !searchRes.text) {
    return {
      pmcid: null,
      source: 'none',
      isConfirmedOpenAccess: false,
      transientError: searchRes.transient,
      attemptsLog,
      reason: searchRes.transient
        ? `Error temporal al verificar disponibilidad OA en Europe PMC (${searchRes.errorMessage ?? 'timeout/red'}).`
        : `Error ${searchRes.errorMessage ?? 'HTTP'} al verificar disponibilidad OA en Europe PMC.`,
    };
  }

  try {
    const data = JSON.parse(searchRes.text) as {
      resultList?: {
        result?: Array<{ pmcid?: string; isOpenAccess?: string; inPMC?: string }>;
      };
    };
    const hit = data.resultList?.result?.[0];

    if (hit?.pmcid && hit.isOpenAccess === 'Y') {
      const resolvedPmcid = normalizePmcidKey(hit.pmcid);
      if (cacheKey) {
        setCachedIdResolution({
          key: cacheKey,
          status: 'resolved_oa',
          pmcid: resolvedPmcid,
        });
      }
      return {
        pmcid: resolvedPmcid,
        source: 'pmc_resolved',
        isConfirmedOpenAccess: true,
        attemptsLog,
      };
    }

    const foundPmcid = hit?.pmcid ? normalizePmcidKey(hit.pmcid) : null;
    const reason = foundPmcid
      ? `Europe PMC no confirma isOpenAccess=Y para ${foundPmcid}.`
      : 'Sin PMCID Open Access disponible en Europe PMC.';

    if (cacheKey) {
      setCachedIdResolution({
        key: cacheKey,
        status: 'not_accessible',
        pmcid: foundPmcid,
        reason,
      });
    }

    return {
      pmcid: foundPmcid,
      source: 'none',
      isConfirmedOpenAccess: false,
      attemptsLog,
      reason,
    };
  } catch (err) {
    return {
      pmcid: null,
      source: 'none',
      isConfirmedOpenAccess: false,
      transientError: true,
      attemptsLog,
      reason:
        err instanceof Error
          ? `Respuesta JSON inesperada al verificar OA en Europe PMC: ${err.message}`
          : 'No se pudo interpretar la respuesta OA de Europe PMC.',
    };
  }
}

function buildFinalSuccessResult(
  study: Pick<NormalizedStudy, 'id' | 'title' | 'pmid' | 'pmcid' | 'doi' | 'openAccess'>,
  parsed: ParsedJatsArticle,
  identity: { identityVerified: boolean; titleSimilarity: number },
  cleanPmcid: string,
  source: 'europe_pmc' | 'pmc_resolved' | 'ncbi_pmc',
  url: string,
  retrievedAt: string,
  attemptsLog: FullTextFetchAttemptLog[],
  resolvedViaFallback: boolean
): { sections: FullTextSection[]; provenance: FullTextProvenance } {
  const tableCount = parsed.sections.filter((s) => s.kind === 'table').length;
  const status = evaluateExtractedCompleteness(parsed.sections);
  const resolvedPmcid = parsed.pmcid ?? cleanPmcid;

  const provenance: FullTextProvenance = {
    status,
    source,
    url,
    pmcid: resolvedPmcid,
    verifiedIds: {
      pmcid: resolvedPmcid,
      pmid: parsed.pmid,
      doi: parsed.doi,
      titleSimilarity: Number(identity.titleSimilarity.toFixed(2)),
      identityVerified: true,
    },
    sectionCount: parsed.sections.length,
    tableCount,
    retrievedAt,
    resolvedViaFallback,
    cacheHit: false,
    attemptsLog,
    ...(status === 'full_text_partial'
      ? {
          failureReason:
            'Texto completo recuperado parcialmente (faltan secciones de Métodos o Resultados completos en el XML).',
        }
      : {}),
  };

  if (status === 'full_text_open' || status === 'full_text_partial') {
    setCachedFullTextByPmcid({
      pmcid: resolvedPmcid,
      status,
      sections: parsed.sections,
      parsedMeta: {
        pmcid: resolvedPmcid,
        pmid: parsed.pmid,
        doi: parsed.doi,
        articleTitle: parsed.articleTitle,
      },
      provenance,
    });
  }

  return {
    sections: parsed.sections,
    provenance,
  };
}

export async function fetchVerifiedEuropePmcFullText(
  study: Pick<NormalizedStudy, 'id' | 'title' | 'pmid' | 'pmcid' | 'doi' | 'openAccess'>,
  timeoutMsOrOptions: number | ResilientFetchOptions = 4500
): Promise<{
  sections: FullTextSection[];
  provenance: FullTextProvenance;
  decisionLogs?: FullTextDecisionLog[];
}> {
  const opts = normalizeFetchOptions(timeoutMsOrOptions);
  const retrievedAt = new Date().toISOString();
  const decisionLogs: FullTextDecisionLog[] = [];

  // 0. Si el estudio ya trae un PMCID válido en caché, reutilizar antes de consultar metadatos
  if (study.pmcid && /^PMC\d+$/i.test(study.pmcid.trim())) {
    const prePmcid = normalizePmcidKey(study.pmcid);
    const preCached = getCachedFullTextByPmcid(prePmcid);
    if (preCached) {
      if (preCached.status === 'not_accessible') {
        const logEntry: FullTextDecisionLog = {
          timestamp: retrievedAt,
          studyId: study.id,
          pmcid: prePmcid,
          action: 'cache_hit',
          provider: 'cache',
          durationMs: 0,
          reason: `Inaccesibilidad previa en caché para ${prePmcid} (0 peticiones HTTP).`,
        };
        decisionLogs.push(logEntry);
        emitStructuredRetrievalLog(logEntry);
        return {
          sections: [],
          provenance: {
            ...preCached.provenance,
            retrievedAt,
            cacheHit: true,
            attemptsLog: [
              {
                provider: 'cache',
                attempt: 1,
                durationMs: 0,
                outcome: 'cache_hit',
                detail: `Inaccesibilidad legal previa en caché para ${prePmcid}`,
              },
            ],
          },
          decisionLogs,
        };
      }

      const cachedIdentity = verifyJatsDocumentIdentity(
        study,
        {
          sections: preCached.sections,
          pmcid: preCached.parsedMeta.pmcid,
          pmid: preCached.parsedMeta.pmid,
          doi: preCached.parsedMeta.doi,
          articleTitle: preCached.parsedMeta.articleTitle,
        },
        prePmcid
      );

      if (cachedIdentity.identityVerified) {
        const logEntry: FullTextDecisionLog = {
          timestamp: retrievedAt,
          studyId: study.id,
          pmcid: prePmcid,
          action: 'cache_hit',
          provider: 'cache',
          durationMs: 0,
          reason: `Reutilizado ${prePmcid} desde caché verificada (${preCached.status}).`,
        };
        decisionLogs.push(logEntry);
        emitStructuredRetrievalLog(logEntry);
        return {
          sections: preCached.sections,
          provenance: {
            ...preCached.provenance,
            verifiedIds: {
              ...preCached.provenance.verifiedIds,
              titleSimilarity: Number(cachedIdentity.titleSimilarity.toFixed(2)),
              identityVerified: true,
            },
            retrievedAt,
            cacheHit: true,
            attemptsLog: [
              {
                provider: 'cache',
                attempt: 1,
                durationMs: 0,
                outcome: 'cache_hit',
                detail: `Documento ${prePmcid} servido desde caché (${preCached.status})`,
              },
            ],
          },
          decisionLogs,
        };
      }
    }
  }

  const resolution = await resolveLegalOpenAccessPmcid(study, {
    ...opts,
    timeoutMs: Math.min(opts.timeoutMs, 5000),
  });
  const attemptsLog: FullTextFetchAttemptLog[] = [...resolution.attemptsLog];

  if (!resolution.isConfirmedOpenAccess || !resolution.pmcid) {
    const action = resolution.transientError ? 'failed' : 'not_accessible';
    const logEntry: FullTextDecisionLog = {
      timestamp: retrievedAt,
      studyId: study.id,
      pmcid: resolution.pmcid,
      action,
      provider: 'europe_pmc_search',
      reason: resolution.reason ?? 'Texto completo Open Access no accesible.',
    };
    decisionLogs.push(logEntry);
    emitStructuredRetrievalLog(logEntry);
    return {
      sections: [],
      provenance: {
        // Nunca convertir un error temporal en falsa inaccesibilidad
        status: resolution.transientError ? 'retrieval_failed' : 'not_accessible',
        source: 'none',
        url: null,
        pmcid: resolution.pmcid,
        verifiedIds: {
          pmcid: resolution.pmcid,
          pmid: study.pmid,
          doi: study.doi,
          identityVerified: false,
        },
        sectionCount: 0,
        tableCount: 0,
        retrievedAt,
        cacheHit: resolution.cacheHit ?? false,
        attemptsLog,
        failureReason: resolution.reason ?? 'Texto completo Open Access no accesible.',
      },
      decisionLogs,
    };
  }

  const cleanPmcid = normalizePmcidKey(resolution.pmcid);

  // 1. Consultar caché por PMCID verificado (tras resolver PMID/DOI)
  const cached = getCachedFullTextByPmcid(cleanPmcid);
  if (cached) {
    if (cached.status === 'not_accessible') {
      attemptsLog.push({
        provider: 'cache',
        attempt: 1,
        durationMs: 0,
        outcome: 'cache_hit',
        detail: `Inaccesibilidad legal previa en caché para ${cleanPmcid}`,
      });
      return {
        sections: [],
        provenance: {
          ...cached.provenance,
          retrievedAt,
          cacheHit: true,
          attemptsLog,
        },
        decisionLogs,
      };
    }

    const cachedIdentity = verifyJatsDocumentIdentity(
      study,
      {
        sections: cached.sections,
        pmcid: cached.parsedMeta.pmcid,
        pmid: cached.parsedMeta.pmid,
        doi: cached.parsedMeta.doi,
        articleTitle: cached.parsedMeta.articleTitle,
      },
      cleanPmcid
    );

    if (cachedIdentity.identityVerified) {
      attemptsLog.push({
        provider: 'cache',
        attempt: 1,
        durationMs: 0,
        outcome: 'cache_hit',
        detail: `Documento ${cleanPmcid} servido desde caché (${cached.status})`,
      });
      const logEntry: FullTextDecisionLog = {
        timestamp: retrievedAt,
        studyId: study.id,
        pmcid: cleanPmcid,
        action: 'cache_hit',
        provider: 'cache',
        durationMs: 0,
        reason: `Documento ${cleanPmcid} servido desde caché (${cached.status}).`,
      };
      decisionLogs.push(logEntry);
      emitStructuredRetrievalLog(logEntry);
      return {
        sections: cached.sections,
        provenance: {
          ...cached.provenance,
          verifiedIds: {
            ...cached.provenance.verifiedIds,
            titleSimilarity: Number(cachedIdentity.titleSimilarity.toFixed(2)),
            identityVerified: true,
          },
          retrievedAt,
          cacheHit: true,
          attemptsLog,
        },
        decisionLogs,
      };
    }
  }

  // 2. Deduplicación in-flight + timeout adaptativo + circuit breaker para Europe PMC -> NCBI PMC
  const existingInFlight = inFlightXmlByPmcid.get(cleanPmcid);
  const xmlPromise =
    existingInFlight ??
    (async (): Promise<InFlightXmlOutcome> => {
      const localLogs: FullTextFetchAttemptLog[] = [];
      const localDecisions: FullTextDecisionLog[] = [];
      const europeUrl = `${EUROPE_PMC_REST}/${encodeURIComponent(cleanPmcid)}/fullTextXML`;

      let epmcFailureMsg: string | null = null;
      let epmcWasEmptyXml = false;
      let epmcTransient = false;
      let epmcStatusCode: number | undefined;

      if (shouldBypassEuropePmcXml()) {
        const bypassLog: FullTextFetchAttemptLog = {
          provider: 'europe_pmc_xml',
          url: europeUrl,
          attempt: 0,
          durationMs: 0,
          outcome: 'circuit_open',
          detail:
            'Circuit breaker abierto en Europe PMC XML tras fallos consecutivos; enrutado directo a NCBI PMC.',
        };
        localLogs.push(bypassLog);
        const decision: FullTextDecisionLog = {
          timestamp: new Date().toISOString(),
          pmcid: cleanPmcid,
          action: 'circuit_breaker_bypass',
          provider: 'europe_pmc_xml',
          durationMs: 0,
          reason:
            'Circuit breaker abierto en Europe PMC XML; fallback directo a NCBI PMC sin esperar timeout.',
        };
        localDecisions.push(decision);
        emitStructuredRetrievalLog(decision);
        epmcTransient = true;
        epmcFailureMsg = 'Europe PMC XML omitido por circuit breaker activo.';
      } else {
        const circuitStatus = getEuropePmcCircuitStatus();
        const adaptiveEpmcTimeout =
          circuitStatus.state === 'half_open' || circuitStatus.consecutiveFailures >= 1
            ? Math.min(opts.timeoutMs, 2500)
            : Math.min(opts.timeoutMs, 4000);

        const epmcRes = await fetchTextWithResilientRetry(
          'europe_pmc_xml',
          europeUrl,
          'application/xml, text/xml',
          {
            ...opts,
            timeoutMs: adaptiveEpmcTimeout,
            failFastOnTimeoutOr5xx: true,
          }
        );
        localLogs.push(...epmcRes.logs);
        epmcTransient = epmcRes.transient;
        epmcStatusCode = epmcRes.statusCode;

        if (epmcRes.ok && epmcRes.text) {
          try {
            const parsed = parseJatsFullTextXml(epmcRes.text);
            if (parsed.sections.length > 0) {
              recordEuropePmcXmlSuccess();
              const decision: FullTextDecisionLog = {
                timestamp: new Date().toISOString(),
                pmcid: cleanPmcid,
                action: 'europe_pmc_primary',
                provider: 'europe_pmc_xml',
                durationMs: epmcRes.logs.reduce((a, l) => a + l.durationMs, 0),
                reason: `XML recuperado desde Europe PMC con timeout adaptativo (${adaptiveEpmcTimeout} ms).`,
              };
              localDecisions.push(decision);
              emitStructuredRetrievalLog(decision);
              return {
                provider: 'europe_pmc_xml',
                source: resolution.source === 'none' ? 'europe_pmc' : resolution.source,
                url: europeUrl,
                resolvedViaFallback: false,
                parsed,
                statusCode: epmcRes.statusCode,
                logs: localLogs,
                decisionLogs: localDecisions,
                transient: false,
                notAccessible: false,
              };
            }

            recordEuropePmcXmlSuccess();
            epmcWasEmptyXml = true;
            epmcFailureMsg = `El XML de Europe PMC para ${cleanPmcid} no contiene secciones textuales analizables.`;
            localLogs.push({
              provider: 'europe_pmc_xml',
              url: europeUrl,
              attempt: localLogs.length,
              statusCode: epmcRes.statusCode,
              durationMs: 0,
              outcome: 'empty_xml',
              detail: epmcFailureMsg,
            });
          } catch (err) {
            epmcFailureMsg =
              err instanceof Error
                ? `Fallo al parsear XML de Europe PMC para ${cleanPmcid}: ${err.message}`
                : `Fallo desconocido al parsear XML de Europe PMC para ${cleanPmcid}.`;
          }
        } else {
          epmcFailureMsg = `Europe PMC no devolvió texto completo XML para ${cleanPmcid} (${epmcRes.errorMessage ?? 'error de red'}).`;
          if (epmcRes.transient) {
            const cbRes = recordEuropePmcXmlFailure(
              epmcRes.errorMessage ?? 'transient_error'
            );
            if (cbRes.openedNow) {
              const openedLog: FullTextDecisionLog = {
                timestamp: new Date().toISOString(),
                pmcid: cleanPmcid,
                action: 'circuit_breaker_opened',
                provider: 'europe_pmc_xml',
                reason: `Circuit breaker abierto (cooldown 120s) tras fallos consecutivos en Europe PMC XML: ${epmcFailureMsg}`,
              };
              localDecisions.push(openedLog);
              emitStructuredRetrievalLog(openedLog);
            }
          }
        }
      }

      // 3. Fallback legal anticipado a NCBI PMC E-utilities
      const { fetchUrl: ncbiFetchUrl, safeUrl: ncbiSafeUrl } =
        buildSafeNcbiPmcEfetchUrl(cleanPmcid);
      const ncbiRes = await fetchTextWithResilientRetry(
        'ncbi_pmc_efetch',
        ncbiFetchUrl,
        'application/xml, text/xml',
        {
          ...opts,
          timeoutMs: Math.min(Math.max(opts.timeoutMs, 4000), 6000),
          failFastOnTimeoutOr5xx: false,
          logUrl: ncbiSafeUrl,
        }
      );
      localLogs.push(...ncbiRes.logs);

      let ncbiFailureMsg: string | null = null;
      let ncbiWasEmptyXml = false;

      if (ncbiRes.ok && ncbiRes.text) {
        try {
          const parsed = parseJatsFullTextXml(ncbiRes.text);
          if (parsed.sections.length > 0) {
            const fbDecision: FullTextDecisionLog = {
              timestamp: new Date().toISOString(),
              pmcid: cleanPmcid,
              action: 'ncbi_fallback',
              provider: 'ncbi_pmc_efetch',
              durationMs: ncbiRes.logs.reduce((a, l) => a + l.durationMs, 0),
              reason: epmcFailureMsg
                ? `Fallback legal NCBI PMC exitoso (${epmcFailureMsg}).`
                : 'Fallback legal NCBI PMC exitoso.',
            };
            localDecisions.push(fbDecision);
            emitStructuredRetrievalLog(fbDecision);
            return {
              provider: 'ncbi_pmc_efetch',
              source: 'ncbi_pmc',
              url: ncbiSafeUrl,
              resolvedViaFallback: true,
              parsed,
              statusCode: ncbiRes.statusCode,
              logs: localLogs,
              decisionLogs: localDecisions,
              transient: false,
              notAccessible: false,
            };
          }

          ncbiWasEmptyXml = true;
          ncbiFailureMsg = `NCBI PMC E-utilities no expone texto completo <body> en XML para ${cleanPmcid}.`;
          localLogs.push({
            provider: 'ncbi_pmc_efetch',
            url: ncbiSafeUrl,
            attempt: localLogs.length,
            statusCode: ncbiRes.statusCode,
            durationMs: 0,
            outcome: 'empty_xml',
            detail: ncbiFailureMsg,
          });
        } catch (err) {
          ncbiFailureMsg =
            err instanceof Error
              ? `Fallo al parsear XML de NCBI PMC para ${cleanPmcid}: ${err.message}`
              : `Fallo desconocido al parsear XML de NCBI PMC para ${cleanPmcid}.`;
        }
      } else {
        ncbiFailureMsg = `NCBI PMC fallback no devolvió XML para ${cleanPmcid} (${ncbiRes.errorMessage ?? 'error de red'}).`;
      }

      const bothDefinitelyNotAccessible =
        !epmcTransient &&
        !ncbiRes.transient &&
        (epmcStatusCode === 404 || epmcWasEmptyXml) &&
        (ncbiRes.statusCode === 404 || ncbiWasEmptyXml);

      return {
        provider: 'ncbi_pmc_efetch',
        source: resolution.source === 'none' ? 'europe_pmc' : resolution.source,
        url: europeUrl,
        resolvedViaFallback: false,
        logs: localLogs,
        decisionLogs: localDecisions,
        transient: !bothDefinitelyNotAccessible,
        notAccessible: bothDefinitelyNotAccessible,
        failureMessage: [epmcFailureMsg, ncbiFailureMsg]
          .filter(Boolean)
          .join(' | Fallback: '),
      };
    })();

  if (!existingInFlight) {
    inFlightXmlByPmcid.set(cleanPmcid, xmlPromise);
  } else {
    decisionLogs.push({
      timestamp: retrievedAt,
      studyId: study.id,
      pmcid: cleanPmcid,
      action: 'inflight_dedup',
      provider: 'cache',
      reason: `Petición concurrente deduplicada para ${cleanPmcid}.`,
    });
  }

  let outcome: InFlightXmlOutcome;
  try {
    outcome = await xmlPromise;
  } finally {
    if (!existingInFlight) {
      inFlightXmlByPmcid.delete(cleanPmcid);
    }
  }

  attemptsLog.push(...outcome.logs);
  decisionLogs.push(...outcome.decisionLogs);

  if (outcome.parsed) {
    const identity = verifyJatsDocumentIdentity(study, outcome.parsed, cleanPmcid);
    if (!identity.identityVerified) {
      attemptsLog.push({
        provider: outcome.provider,
        url: outcome.url,
        attempt: attemptsLog.length,
        statusCode: outcome.statusCode,
        durationMs: 0,
        outcome: 'identity_mismatch',
        detail: identity.failureReason,
      });
      return {
        sections: [],
        provenance: {
          status: 'retrieval_failed',
          source: outcome.source,
          url: outcome.url,
          pmcid: cleanPmcid,
          verifiedIds: {
            pmcid: outcome.parsed.pmcid ?? cleanPmcid,
            pmid: outcome.parsed.pmid,
            doi: outcome.parsed.doi,
            titleSimilarity: identity.titleSimilarity,
            identityVerified: false,
          },
          sectionCount: 0,
          tableCount: 0,
          retrievedAt,
          resolvedViaFallback: false,
          cacheHit: false,
          attemptsLog,
          failureReason: identity.failureReason,
        },
        decisionLogs,
      };
    }

    const success = buildFinalSuccessResult(
      study,
      outcome.parsed,
      identity,
      cleanPmcid,
      outcome.source,
      outcome.url,
      retrievedAt,
      attemptsLog,
      outcome.resolvedViaFallback
    );
    return {
      ...success,
      decisionLogs,
    };
  }

  const finalStatus: FullTextRetrievalStatus = outcome.notAccessible
    ? 'not_accessible'
    : 'retrieval_failed';

  const finalProvenance: FullTextProvenance = {
    status: finalStatus,
    source: outcome.source,
    url: outcome.url,
    pmcid: cleanPmcid,
    verifiedIds: {
      pmcid: cleanPmcid,
      pmid: study.pmid,
      doi: study.doi,
      identityVerified: false,
    },
    sectionCount: 0,
    tableCount: 0,
    retrievedAt,
    resolvedViaFallback: false,
    cacheHit: false,
    attemptsLog,
    failureReason: outcome.failureMessage ?? 'No se pudo recuperar el texto completo XML.',
  };

  if (finalStatus === 'not_accessible') {
    setCachedFullTextByPmcid({
      pmcid: cleanPmcid,
      status: 'not_accessible',
      sections: [],
      parsedMeta: {
        pmcid: cleanPmcid,
        pmid: study.pmid,
        doi: study.doi,
        articleTitle: study.title,
      },
      provenance: finalProvenance,
    });
  }

  return {
    sections: [],
    provenance: finalProvenance,
    decisionLogs,
  };
}

/**
 * Descarga y extrae secciones de texto completo abierto (JATS XML) desde la API
 * oficial de Europe PMC cuando el artículo posee un PMCID Open Access válido.
 */
export async function fetchEuropePmcOpenAccessFullText(
  pmcid: string,
  expectedStudy?: Pick<NormalizedStudy, 'id' | 'title' | 'pmid' | 'pmcid' | 'doi' | 'openAccess'>
): Promise<FullTextSection[]> {
  const cleanPmcid = pmcid.trim().toUpperCase();
  if (!/^PMC\d+$/i.test(cleanPmcid)) {
    throw new Error('PMCID inválido para consulta de texto completo.');
  }

  const url = `${EUROPE_PMC_REST}/${encodeURIComponent(cleanPmcid)}/fullTextXML`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(18000),
    headers: { Accept: 'application/xml, text/xml' },
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(
      `Europe PMC no devolvió texto completo XML para ${cleanPmcid} (HTTP ${res.status}).`
    );
  }

  const xml = await res.text();
  const parsed = parseJatsFullTextXml(xml);

  if (expectedStudy) {
    const identity = verifyJatsDocumentIdentity(expectedStudy, parsed, cleanPmcid);
    if (!identity.identityVerified) {
      throw new Error(identity.failureReason ?? 'La identidad del XML JATS no coincide con el estudio.');
    }
  }

  if (parsed.sections.length === 0) {
    throw new Error(
      `El XML recuperado para ${cleanPmcid} no contiene secciones textuales analizables.`
    );
  }

  return parsed.sections;
}

const SECTION_SYNTHESIS_PRIORITY: Record<FullTextSectionCategory, number> = {
  results: 1,
  tables: 2,
  methods: 3,
  participants: 3,
  intervention: 3,
  limitations: 4,
  conclusions: 5,
  discussion: 6,
  other: 7,
  introduction: 8,
};

function trimTextAtSentenceBoundary(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 60) return text.slice(0, maxChars).trim();

  const slice = text.slice(0, maxChars - 45);
  const lastPeriod = Math.max(
    slice.lastIndexOf('. '),
    slice.lastIndexOf('.\n'),
    slice.lastIndexOf('\n')
  );
  const cut = lastPeriod > maxChars * 0.4 ? lastPeriod + 1 : slice.length;
  return `${slice.slice(0, cut).trim()} [... extracto acotado por presupuesto]`;
}

/**
 * Selecciona y prioriza secciones relevantes de texto completo (Resultados,
 * Tablas, Métodos/Participantes/Intervención, Limitaciones y Conclusiones)
 * dentro de un presupuesto controlado de caracteres, evitando truncar al azar
 * por la Introducción.
 */
export function selectRelevantFullTextForSynthesis(
  sections: FullTextSection[],
  maxChars = 6000
): string {
  if (sections.length === 0 || maxChars <= 0) return '';

  const tagged = sections.map((sec, idx) => {
    const category =
      sec.category ??
      classifyFullTextHeading(sec.heading, sec.kind ?? 'section');
    return {
      idx,
      sec,
      category,
      priority: SECTION_SYNTHESIS_PRIORITY[category] ?? 7,
    };
  });

  // Ordenar por prioridad clínica y mantener orden relativo dentro de la misma categoría
  const prioritized = [...tagged].sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.idx - b.idx;
  });

  const blocks: Array<{ origIdx: number; formatted: string }> = [];
  let remaining = maxChars;

  // Asignar presupuesto por bloque evitando que una única sección consuma todo
  const perSectionCap = Math.max(1200, Math.floor(maxChars * 0.35));

  for (const item of prioritized) {
    if (remaining < 140) break;
    // Reservar para al menos métodos/limitaciones antes de incluir introducción
    if (item.category === 'introduction' && remaining < 600) continue;

    const header =
      item.sec.kind === 'table'
        ? `[TABLA · ${item.sec.heading}]`
        : `[${item.sec.heading}]`;

    const overhead = header.length + 4;
    const availableForBody = Math.min(perSectionCap, remaining - overhead);
    if (availableForBody < 100) continue;

    const body = trimTextAtSentenceBoundary(item.sec.text, availableForBody);
    const formatted = `${header}\n${body}`;

    if (formatted.length + 2 <= remaining) {
      blocks.push({ origIdx: item.idx, formatted });
      remaining -= formatted.length + 2;
    }
  }

  return blocks
    .sort((a, b) => a.origIdx - b.origIdx)
    .map((b) => b.formatted)
    .join('\n\n');
}

export interface FullTextEnrichmentResult {
  fullTextByStudyId: Record<string, FullTextSection[]>;
  provenanceByStudyId: Record<string, FullTextProvenance>;
  updatedStudies: NormalizedStudy[];
  decisionLogs: FullTextDecisionLog[];
  durationMs: number;
  circuitBreakerState: 'closed' | 'open' | 'half_open';
  stats: {
    attempted: number;
    succeededOpen: number;
    partial: number;
    notAccessible: number;
    failed: number;
    cacheHits: number;
    fallbackRecovered: number;
    circuitBypassCount: number;
    skippedWithoutOaSignal: number;
    skippedByBudget: number;
  };
}

/**
 * Enriquece de forma controlada (concurrencia limitada, timeout adaptativo,
 * circuit breaker temporal para Europe PMC, presupuesto por pregunta y caché
 * por PMCID) los estudios prioritarios recuperando texto completo Open Access
 * legal cuando existe.
 */
export async function enrichTopStudiesWithOpenAccessFullText(
  studies: NormalizedStudy[],
  existingFullText: Record<string, FullTextSection[]> = {},
  options?: {
    maxStudiesToFetch?: number;
    concurrency?: number;
    timeoutMs?: number;
    maxRetries?: number;
    retryBaseDelayMs?: number;
    maxUnflaggedResolution?: number;
    maxTotalBudgetMs?: number;
    enableDecisionLogging?: boolean;
  }
): Promise<FullTextEnrichmentResult> {
  const startedAt = Date.now();
  const maxStudiesToFetch = options?.maxStudiesToFetch ?? 5;
  const concurrency = Math.max(1, Math.min(4, options?.concurrency ?? 3));
  const maxTotalBudgetMs = Math.max(500, options?.maxTotalBudgetMs ?? 10000);
  const fetchOptions: ResilientFetchOptions = {
    timeoutMs: options?.timeoutMs ?? 4500,
    maxRetries: options?.maxRetries ?? 1,
    retryBaseDelayMs: options?.retryBaseDelayMs ?? 250,
    retryMaxDelayMs: 2500,
  };
  const maxUnflaggedResolution = Math.max(0, options?.maxUnflaggedResolution ?? 0);

  const fullTextByStudyId: Record<string, FullTextSection[]> = {
    ...existingFullText,
  };
  const provenanceByStudyId: Record<string, FullTextProvenance> = {};
  const decisionLogs: FullTextDecisionLog[] = [];
  const stats = {
    attempted: 0,
    succeededOpen: 0,
    partial: 0,
    notAccessible: 0,
    failed: 0,
    cacheHits: 0,
    fallbackRecovered: 0,
    circuitBypassCount: 0,
    skippedWithoutOaSignal: 0,
    skippedByBudget: 0,
  };

  // Particionar por prioridad: Tier 1 (PMCID + OA) -> Tier 2 (PMCID o señal OA) -> Tier 3 (solo PMID/DOI si está habilitado)
  const tier1ConfirmedPmcid: NormalizedStudy[] = [];
  const tier2OaSignalOrPmcid: NormalizedStudy[] = [];
  const tier3UnflaggedIds: NormalizedStudy[] = [];

  for (const study of studies) {
    if (study.evaluation.studyDesign === 'protocol') continue;

    const alreadyLoaded = fullTextByStudyId[study.id];
    if (alreadyLoaded && alreadyLoaded.length > 0) {
      if (study.fullTextProvenance) {
        provenanceByStudyId[study.id] = study.fullTextProvenance;
      }
      continue;
    }

    const hasPmcid = Boolean(study.pmcid && /^PMC\d+$/i.test(study.pmcid.trim()));
    const hasOaFlag =
      study.openAccess.isOpenAccess || study.openAccess.pmcOpenAccess;

    if (hasPmcid && hasOaFlag) {
      tier1ConfirmedPmcid.push(study);
    } else if (hasPmcid || hasOaFlag) {
      tier2OaSignalOrPmcid.push(study);
    } else if (study.pmid || study.doi) {
      tier3UnflaggedIds.push(study);
    }
  }

  const prioritizedWithSignal = [...tier1ConfirmedPmcid, ...tier2OaSignalOrPmcid];
  const candidates = prioritizedWithSignal.slice(0, maxStudiesToFetch);

  const remainingSlots = Math.max(0, maxStudiesToFetch - candidates.length);
  const unflaggedAllowed = Math.min(remainingSlots, maxUnflaggedResolution);
  if (unflaggedAllowed > 0) {
    candidates.push(...tier3UnflaggedIds.slice(0, unflaggedAllowed));
  }
  stats.skippedWithoutOaSignal = Math.max(
    0,
    tier3UnflaggedIds.length - unflaggedAllowed
  );

  if (stats.skippedWithoutOaSignal > 0) {
    const skipLog: FullTextDecisionLog = {
      timestamp: new Date().toISOString(),
      action: 'skipped_no_oa_signal',
      reason: `Omitidos ${stats.skippedWithoutOaSignal} estudios sin señal Open Access ni PMCID.`,
    };
    decisionLogs.push(skipLog);
    emitStructuredRetrievalLog(skipLog, options?.enableDecisionLogging);
  }

  let cursor = 0;
  const worker = async () => {
    while (cursor < candidates.length) {
      const elapsed = Date.now() - startedAt;
      if (elapsed >= maxTotalBudgetMs) {
        break;
      }

      const idx = cursor++;
      const candidate = candidates[idx];
      stats.attempted++;

      const remainingBudget = Math.max(500, maxTotalBudgetMs - elapsed);
      const boundedOpts: ResilientFetchOptions = {
        ...fetchOptions,
        timeoutMs: Math.min(fetchOptions.timeoutMs ?? 4500, remainingBudget),
      };

      const result = await fetchVerifiedEuropePmcFullText(candidate, boundedOpts);
      provenanceByStudyId[candidate.id] = result.provenance;
      if (result.decisionLogs) {
        decisionLogs.push(...result.decisionLogs);
      }

      if (result.provenance.cacheHit) stats.cacheHits++;
      if (
        result.provenance.resolvedViaFallback &&
        (result.provenance.status === 'full_text_open' ||
          result.provenance.status === 'full_text_partial')
      ) {
        stats.fallbackRecovered++;
      }
      if (result.provenance.attemptsLog?.some((a) => a.outcome === 'circuit_open')) {
        stats.circuitBypassCount++;
      }

      if (result.provenance.status === 'full_text_open') {
        fullTextByStudyId[candidate.id] = result.sections;
        stats.succeededOpen++;
      } else if (result.provenance.status === 'full_text_partial') {
        fullTextByStudyId[candidate.id] = result.sections;
        stats.partial++;
      } else if (result.provenance.status === 'not_accessible') {
        stats.notAccessible++;
      } else {
        stats.failed++;
      }
    }
  };

  const workers = Array.from(
    { length: Math.min(concurrency, Math.max(candidates.length, 1)) },
    () => worker()
  );
  await Promise.all(workers);

  if (cursor < candidates.length) {
    const skipped = candidates.slice(cursor);
    stats.skippedByBudget = skipped.length;
    for (const skippedStudy of skipped) {
      const budgetLog: FullTextDecisionLog = {
        timestamp: new Date().toISOString(),
        studyId: skippedStudy.id,
        pmcid: skippedStudy.pmcid,
        action: 'skipped_budget_exceeded',
        reason: `Presupuesto máximo por pregunta (${maxTotalBudgetMs} ms) agotado; se prioriza la síntesis con los estudios ya recuperados.`,
      };
      decisionLogs.push(budgetLog);
      emitStructuredRetrievalLog(budgetLog, options?.enableDecisionLogging);
    }
  }

  const updatedStudies = studies.map((study) => {
    const provenance = provenanceByStudyId[study.id] ?? study.fullTextProvenance;
    const loadedSections = fullTextByStudyId[study.id];
    const isFullOpen =
      provenance?.status === 'full_text_open' ||
      (!provenance &&
        study.consultationScope === 'full_text_open' &&
        Boolean(loadedSections && loadedSections.length > 0));

    return {
      ...study,
      ...(provenance?.pmcid && !study.pmcid ? { pmcid: provenance.pmcid } : {}),
      ...(provenance ? { fullTextProvenance: provenance } : {}),
      consultationScope: isFullOpen
        ? ('full_text_open' as const)
        : study.hasAbstract
          ? ('abstract_only' as const)
          : ('metadata_only' as const),
    };
  });

  return {
    fullTextByStudyId,
    provenanceByStudyId,
    updatedStudies,
    decisionLogs,
    durationMs: Date.now() - startedAt,
    circuitBreakerState: getEuropePmcCircuitStatus().state,
    stats,
  };
}
