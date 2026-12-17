import { XMLParser } from 'fast-xml-parser';
import type {
  FullTextProvenance,
  FullTextRetrievalStatus,
  FullTextSection,
  FullTextSectionCategory,
  NormalizedStudy,
} from '@/lib/types';

const EUROPE_PMC_REST = 'https://www.ebi.ac.uk/europepmc/webservices/rest';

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
  const parsed = jatsParser.parse(xml) as {
    article?: {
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
  };

  const articleMeta = parsed.article?.front?.['article-meta'];
  const idNodes = articleMeta?.['article-id'] ?? [];

  let pmcid: string | null = null;
  let pmid: string | null = null;
  let doi: string | null = null;

  for (const node of idNodes) {
    const idType = String(node['@_pub-id-type'] ?? '').toLowerCase();
    const rawVal = cleanText(extractText(node));
    if (!rawVal) continue;

    if ((idType === 'pmc' || idType === 'pmcid') && !pmcid) {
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

  const rootSections = parsed.article?.body?.sec ?? [];
  collectSectionsAndTables(rootSections, sections, tableCounter);

  const directBodyTables = parsed.article?.body?.['table-wrap'] ?? [];
  for (const tw of directBodyTables) {
    const tableSection = formatTableWrap(tw, tableCounter.count);
    if (tableSection) {
      sections.push(tableSection);
      tableCounter.count++;
    }
  }

  const floatTables = parsed.article?.['floats-group']?.['table-wrap'] ?? [];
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

export async function resolveLegalOpenAccessPmcid(
  study: Pick<NormalizedStudy, 'pmcid' | 'pmid' | 'doi' | 'openAccess'>,
  timeoutMs = 8000
): Promise<{
  pmcid: string | null;
  source: 'europe_pmc' | 'pmc_resolved' | 'none';
  isConfirmedOpenAccess: boolean;
  reason?: string;
}> {
  if (study.pmcid && /^PMC\d+$/i.test(study.pmcid.trim())) {
    const cleanPmcid = study.pmcid.trim().toUpperCase();
    // Si la fuente es PubMed (solo pmcOpenAccess sin isOpenAccess confirmado) o si ya está confirmado:
    if (study.openAccess.isOpenAccess) {
      return {
        pmcid: cleanPmcid,
        source: 'europe_pmc',
        isConfirmedOpenAccess: true,
      };
    }

    // Comprobar en Europe PMC si ese PMCID tiene isOpenAccess === 'Y'
    try {
      const checkUrl = `${EUROPE_PMC_REST}/search?query=${encodeURIComponent(`PMCID:${cleanPmcid}`)}&format=json&pageSize=1`;
      const res = await fetch(checkUrl, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (res.ok) {
        const data = (await res.json()) as {
          resultList?: { result?: Array<{ isOpenAccess?: string; pmcid?: string }> };
        };
        const hit = data.resultList?.result?.[0];
        if (hit?.isOpenAccess === 'Y') {
          return {
            pmcid: cleanPmcid,
            source: 'pmc_resolved',
            isConfirmedOpenAccess: true,
          };
        }
        return {
          pmcid: cleanPmcid,
          source: 'none',
          isConfirmedOpenAccess: false,
          reason: `El depósito ${cleanPmcid} no figura con licencia Open Access (isOpenAccess=Y) en Europe PMC para descarga XML.`,
        };
      }
    } catch {
      // Si falla la comprobación pero venía con pmcOpenAccess, permitir intento controlado de /fullTextXML que validará HTTP status
    }

    if (study.openAccess.pmcOpenAccess) {
      return {
        pmcid: cleanPmcid,
        source: 'europe_pmc',
        isConfirmedOpenAccess: true,
      };
    }
  }

  // Intentar resolución legal por PMID o DOI en Europe PMC REST
  let query: string | null = null;
  if (study.pmid) {
    query = `EXT_ID:${study.pmid.trim()} AND SRC:MED`;
  } else if (study.doi) {
    const cleanDoi = study.doi
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
    query = `DOI:"${cleanDoi}"`;
  }

  if (!query) {
    return {
      pmcid: null,
      source: 'none',
      isConfirmedOpenAccess: false,
      reason: 'El estudio no dispone de PMCID, PMID ni DOI para verificar acceso abierto legal.',
    };
  }

  try {
    const url = `${EUROPE_PMC_REST}/search?query=${encodeURIComponent(query)}&format=json&pageSize=1`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });

    if (!res.ok) {
      return {
        pmcid: null,
        source: 'none',
        isConfirmedOpenAccess: false,
        reason: `Error HTTP ${res.status} al verificar disponibilidad OA en Europe PMC.`,
      };
    }

    const data = (await res.json()) as {
      resultList?: {
        result?: Array<{ pmcid?: string; isOpenAccess?: string; inPMC?: string }>;
      };
    };
    const hit = data.resultList?.result?.[0];

    if (hit?.pmcid && hit.isOpenAccess === 'Y') {
      return {
        pmcid: hit.pmcid.toUpperCase(),
        source: 'pmc_resolved',
        isConfirmedOpenAccess: true,
      };
    }

    return {
      pmcid: hit?.pmcid?.toUpperCase() ?? null,
      source: 'none',
      isConfirmedOpenAccess: false,
      reason: hit?.pmcid
        ? `Europe PMC no confirma isOpenAccess=Y para ${hit.pmcid.toUpperCase()}.`
        : 'Sin PMCID Open Access disponible en Europe PMC.',
    };
  } catch (err) {
    return {
      pmcid: null,
      source: 'none',
      isConfirmedOpenAccess: false,
      reason:
        err instanceof Error
          ? `Error de red al verificar Open Access en Europe PMC: ${err.message}`
          : 'No se pudo verificar disponibilidad OA en Europe PMC.',
    };
  }
}

export async function fetchVerifiedEuropePmcFullText(
  study: Pick<NormalizedStudy, 'id' | 'title' | 'pmid' | 'pmcid' | 'doi' | 'openAccess'>,
  timeoutMs = 15000
): Promise<{
  sections: FullTextSection[];
  provenance: FullTextProvenance;
}> {
  const retrievedAt = new Date().toISOString();
  const resolution = await resolveLegalOpenAccessPmcid(study, Math.min(timeoutMs, 8000));

  if (!resolution.isConfirmedOpenAccess || !resolution.pmcid) {
    return {
      sections: [],
      provenance: {
        status: 'not_accessible',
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
        failureReason: resolution.reason ?? 'Texto completo Open Access no accesible.',
      },
    };
  }

  const cleanPmcid = resolution.pmcid.toUpperCase();
  const url = `${EUROPE_PMC_REST}/${encodeURIComponent(cleanPmcid)}/fullTextXML`;

  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/xml, text/xml' },
      cache: 'no-store',
    });

    if (!res.ok) {
      return {
        sections: [],
        provenance: {
          status: res.status === 404 ? 'not_accessible' : 'retrieval_failed',
          source: resolution.source,
          url,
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
          failureReason: `Europe PMC no devolvió texto completo XML para ${cleanPmcid} (HTTP ${res.status}).`,
        },
      };
    }

    const xml = await res.text();
    const parsed = parseJatsFullTextXml(xml);
    const identity = verifyJatsDocumentIdentity(study, parsed, cleanPmcid);

    if (!identity.identityVerified) {
      return {
        sections: [],
        provenance: {
          status: 'retrieval_failed',
          source: resolution.source,
          url,
          pmcid: cleanPmcid,
          verifiedIds: {
            pmcid: parsed.pmcid ?? cleanPmcid,
            pmid: parsed.pmid,
            doi: parsed.doi,
            titleSimilarity: identity.titleSimilarity,
            identityVerified: false,
          },
          sectionCount: 0,
          tableCount: 0,
          retrievedAt,
          failureReason: identity.failureReason,
        },
      };
    }

    if (parsed.sections.length === 0) {
      return {
        sections: [],
        provenance: {
          status: 'retrieval_failed',
          source: resolution.source,
          url,
          pmcid: cleanPmcid,
          verifiedIds: {
            pmcid: parsed.pmcid ?? cleanPmcid,
            pmid: parsed.pmid,
            doi: parsed.doi,
            titleSimilarity: identity.titleSimilarity,
            identityVerified: true,
          },
          sectionCount: 0,
          tableCount: 0,
          retrievedAt,
          failureReason: `El XML recuperado para ${cleanPmcid} no contiene secciones textuales analizables.`,
        },
      };
    }

    const tableCount = parsed.sections.filter((s) => s.kind === 'table').length;
    const status = evaluateExtractedCompleteness(parsed.sections);

    return {
      sections: parsed.sections,
      provenance: {
        status,
        source: resolution.source,
        url,
        pmcid: parsed.pmcid ?? cleanPmcid,
        verifiedIds: {
          pmcid: parsed.pmcid ?? cleanPmcid,
          pmid: parsed.pmid,
          doi: parsed.doi,
          titleSimilarity: Number(identity.titleSimilarity.toFixed(2)),
          identityVerified: true,
        },
        sectionCount: parsed.sections.length,
        tableCount,
        retrievedAt,
        ...(status === 'full_text_partial'
          ? {
              failureReason:
                'Texto completo recuperado parcialmente (faltan secciones de Métodos o Resultados completos en el XML).',
            }
          : {}),
      },
    };
  } catch (err) {
    return {
      sections: [],
      provenance: {
        status: 'retrieval_failed',
        source: resolution.source,
        url,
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
        failureReason:
          err instanceof Error
            ? `Fallo al descargar/parsear XML de ${cleanPmcid}: ${err.message}`
            : `Fallo desconocido al recuperar XML de ${cleanPmcid}.`,
      },
    };
  }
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
  stats: {
    attempted: number;
    succeededOpen: number;
    partial: number;
    notAccessible: number;
    failed: number;
  };
}

/**
 * Enriquece de forma controlada (concurrencia y timeout acotados) los estudios
 * prioritarios recuperando texto completo Open Access legal cuando existe, sin
 * ocultar ni falsificar fallos de descarga o verificación documental.
 */
export async function enrichTopStudiesWithOpenAccessFullText(
  studies: NormalizedStudy[],
  existingFullText: Record<string, FullTextSection[]> = {},
  options?: {
    maxStudiesToFetch?: number;
    concurrency?: number;
    timeoutMs?: number;
  }
): Promise<FullTextEnrichmentResult> {
  const maxStudiesToFetch = options?.maxStudiesToFetch ?? 5;
  const concurrency = Math.max(1, options?.concurrency ?? 3);
  const timeoutMs = options?.timeoutMs ?? 12000;

  const fullTextByStudyId: Record<string, FullTextSection[]> = {
    ...existingFullText,
  };
  const provenanceByStudyId: Record<string, FullTextProvenance> = {};
  const stats = {
    attempted: 0,
    succeededOpen: 0,
    partial: 0,
    notAccessible: 0,
    failed: 0,
  };

  // Preservar estudios que ya tienen texto completo cargado en servidor
  const candidates: NormalizedStudy[] = [];
  for (const study of studies) {
    if (study.evaluation.studyDesign === 'protocol') continue;

    const alreadyLoaded = fullTextByStudyId[study.id];
    if (alreadyLoaded && alreadyLoaded.length > 0) {
      if (study.fullTextProvenance) {
        provenanceByStudyId[study.id] = study.fullTextProvenance;
      }
      continue;
    }

    const canAttemptResolution =
      study.openAccess.isOpenAccess ||
      study.openAccess.pmcOpenAccess ||
      Boolean(study.pmcid) ||
      Boolean(study.pmid || study.doi);

    if (canAttemptResolution && candidates.length < maxStudiesToFetch) {
      candidates.push(study);
    }
  }

  let cursor = 0;
  const worker = async () => {
    while (cursor < candidates.length) {
      const idx = cursor++;
      const candidate = candidates[idx];
      stats.attempted++;

      const result = await fetchVerifiedEuropePmcFullText(candidate, timeoutMs);
      provenanceByStudyId[candidate.id] = result.provenance;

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
    stats,
  };
}
