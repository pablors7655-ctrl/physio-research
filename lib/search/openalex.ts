import type {
  AbstractSection,
  RawRetrievedRecord,
  SearchFilters,
} from '@/lib/types';

const OPENALEX_WORKS_URL = 'https://api.openalex.org/works';
const OPENALEX_MAILTO =
  process.env.OPENALEX_CONTACT_EMAIL ??
  process.env.NCBI_CONTACT_EMAIL ??
  'contact@physioresearch.local';

interface OpenAlexAuthorship {
  author?: {
    display_name?: string;
  };
}

interface OpenAlexWork {
  id?: string;
  doi?: string | null;
  ids?: {
    openalex?: string;
    doi?: string;
    pmid?: string;
    pmcid?: string;
  };
  title?: string | null;
  publication_year?: number | null;
  type?: string | null;
  cited_by_count?: number | null;
  open_access?: {
    is_oa?: boolean;
    oa_status?: string | null;
    oa_url?: string | null;
  };
  primary_location?: {
    license?: string | null;
    source?: {
      display_name?: string | null;
    } | null;
  } | null;
  authorships?: OpenAlexAuthorship[];
  abstract_inverted_index?: Record<string, number[]> | null;
}

interface OpenAlexSearchResponse {
  meta?: {
    count?: number;
  };
  results?: OpenAlexWork[];
}

/**
 * Reconstruye determinísticamente el abstract a partir del índice invertido
 * de OpenAlex sin añadir ni interpolar palabras inexistentes.
 */
export function reconstructAbstractFromInvertedIndex(
  invertedIndex: Record<string, number[]> | null | undefined
): string | null {
  if (!invertedIndex || typeof invertedIndex !== 'object') return null;

  let maxPos = -1;
  for (const positions of Object.values(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (Number.isInteger(pos) && pos > maxPos) {
        maxPos = pos;
      }
    }
  }

  if (maxPos < 0 || maxPos > 20000) return null;

  const words = new Array<string>(maxPos + 1).fill('');
  for (const [token, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (Number.isInteger(pos) && pos >= 0 && pos <= maxPos) {
        words[pos] = token;
      }
    }
  }

  const reconstructed = words.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  return reconstructed || null;
}

function extractPmidFromOpenAlex(rawPmid?: string): string | null {
  if (!rawPmid) return null;
  const match = rawPmid.match(/(\d{5,10})\s*$/);
  return match ? match[1] : null;
}

function extractPmcidFromOpenAlex(rawPmcid?: string): string | null {
  if (!rawPmcid) return null;
  const match = rawPmcid.match(/(PMC\d+)/i);
  return match ? match[1].toUpperCase() : null;
}

function extractDoiFromOpenAlex(rawDoi?: string | null): string | null {
  if (!rawDoi) return null;
  const cleaned = rawDoi
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
    .trim();
  return cleaned || null;
}

function mapOpenAlexPublicationTypes(
  workType: string | null | undefined,
  title: string
): string[] {
  const types: string[] = [];
  const lowerType = (workType ?? '').toLowerCase();
  const lowerTitle = title.toLowerCase();

  if (lowerType === 'review' || /\bsystematic review\b|\bmeta-analysis\b/.test(lowerTitle)) {
    types.push('Review');
  }
  if (lowerType === 'article') {
    types.push('Journal Article');
  }
  if (lowerType === 'preprint') {
    types.push('Preprint');
  }
  return types;
}

const OPENALEX_QUERY_CONNECTORS = new Set([
  'a',
  'an',
  'and',
  'or',
  'the',
  'of',
  'in',
  'on',
  'at',
  'to',
  'for',
  'with',
  'from',
  'by',
  'into',
  'than',
  'between',
  'against',
  'versus',
  'vs',
  'compared',
  'comparing',
]);

/**
 * Sanitiza la consulta para incrustarla en `title_and_abstract.search:...`
 * eliminando caracteres reservados de la sintaxis `filter=` de OpenAlex
 * (comas, dos puntos, pipes, paréntesis, corchetes y comillas) y conectores
 * gramaticales (p. ej. "versus", "for", "and") que actuarían como AND literales.
 */
export function sanitizeOpenAlexFilterQuery(rawQuery: string): string {
  const cleaned = rawQuery
    .replace(/[,:|;()[\]"]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';

  const contentTokens = cleaned
    .split(' ')
    .filter((token) => !OPENALEX_QUERY_CONNECTORS.has(token.toLowerCase()));

  return (contentTokens.length > 0 ? contentTokens.join(' ') : cleaned).trim();
}

export function buildOpenAlexFilterString(
  filters: SearchFilters,
  titleAndAbstractQuery?: string
): string {
  const parts: string[] = [];

  if (filters.studyTypes.includes('systematic_review') && filters.studyTypes.length === 1) {
    parts.push('type:article|review');
  } else {
    parts.push('type:article|review');
  }

  if (filters.yearFrom || filters.yearTo) {
    const fromYear = filters.yearFrom ?? 1900;
    const toYear = filters.yearTo ?? new Date().getFullYear();
    parts.push(`publication_year:${fromYear}-${toYear}`);
  }

  if (filters.openAccessOnly) {
    parts.push('is_oa:true');
  }

  if (titleAndAbstractQuery) {
    const sanitized = sanitizeOpenAlexFilterQuery(titleAndAbstractQuery);
    if (sanitized) {
      parts.push(`title_and_abstract.search:${sanitized}`);
    }
  }

  return parts.join(',');
}

export const OPENALEX_DEFAULT_TIMEOUT_MS = 8000;
export const OPENALEX_MAX_RETRIES = 2; // Hasta 3 intentos totales (1 inicial + 2 reintentos)
export const OPENALEX_RETRY_BASE_DELAY_MS = 300;
export const OPENALEX_MAX_RETRY_DELAY_MS = 2500;
export const OPENALEX_MAX_RETRY_AFTER_MS = 5000;
export const OPENALEX_MAX_TOTAL_BUDGET_MS = 14000;

const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 502, 503, 504]);

export interface OpenAlexSearchOptions {
  /** Timeout por intento en ms (por defecto: 8000 ms). */
  timeoutMs?: number;
  /** Máximo de reintentos ante 429/5xx/red/timeout (por defecto: 2; máximo total = 3 intentos). */
  maxRetries?: number;
  /** Retardo base del backoff exponencial en ms (por defecto: 300 ms). */
  baseDelayMs?: number;
  /** Techo del backoff exponencial en ms (por defecto: 2500 ms). */
  maxDelayMs?: number;
  /** Techo aplicado al header Retry-After en ms (por defecto: 5000 ms). */
  maxRetryAfterMs?: number;
  /** Presupuesto máximo total entre todos los intentos en ms (por defecto: 14000 ms). */
  maxTotalBudgetMs?: number;
  /** Señal externa para cancelar inmediatamente petición y esperas de reintento. */
  signal?: AbortSignal;
}

export class OpenAlexRequestError extends Error {
  statusCode?: number;
  attempts: number;
  isPermanent: boolean;
  timedOut: boolean;
  aborted: boolean;

  constructor(
    message: string,
    meta: {
      statusCode?: number;
      attempts: number;
      isPermanent: boolean;
      timedOut?: boolean;
      aborted?: boolean;
    }
  ) {
    super(message);
    this.name = 'OpenAlexRequestError';
    this.statusCode = meta.statusCode;
    this.attempts = meta.attempts;
    this.isPermanent = meta.isPermanent;
    this.timedOut = Boolean(meta.timedOut);
    this.aborted = Boolean(meta.aborted);
  }
}

export interface OpenAlexSearchResult {
  records: RawRetrievedRecord[];
  totalFound: number;
  attempts?: number;
}

function parseRetryAfterMs(
  headerValue: string | null,
  maxRetryAfterMs: number
): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;

  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(maxRetryAfterMs, Math.round(seconds * 1000));
  }

  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs)) {
    const delta = Math.max(0, parsedDateMs - Date.now());
    return Math.min(maxRetryAfterMs, delta);
  }

  return null;
}

function computeOpenAlexBackoffMs(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  retryAfterHeader: string | null,
  maxRetryAfterMs: number
): number {
  const retryAfterMs = parseRetryAfterMs(retryAfterHeader, maxRetryAfterMs);
  if (retryAfterMs !== null) {
    return retryAfterMs;
  }
  if (baseDelayMs <= 0) return 0;
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.max(0, attempt - 1));
  const jitter = Math.floor(
    Math.random() * Math.max(5, Math.round(baseDelayMs * 0.45))
  );
  return Math.min(maxDelayMs, exp + jitter);
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  if (ms <= 0) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Consulta OpenAlex (`/works`) con tolerancia acotada a fallos transitorios:
 * - Reintentos limitados (`maxRetries = 2`, 3 intentos totales) ante HTTP 429, 500, 502, 503, 504, red y timeouts.
 * - Backoff exponencial con jitter o respeto de `Retry-After` (acotado a `maxRetryAfterMs = 5000 ms`).
 * - Sin reintentos ante errores permanentes (400, 401, 403, 404, 422) ni cancelación externa (`AbortSignal`).
 * - Techo de presupuesto temporal total (`maxTotalBudgetMs = 14000 ms`) para no disparar la latencia global.
 */
export async function searchOpenAlex(
  query: string,
  filters: SearchFilters,
  maxResults = 10,
  options?: OpenAlexSearchOptions
): Promise<OpenAlexSearchResult> {
  const cleanQuery = sanitizeOpenAlexFilterQuery(query);
  if (!cleanQuery) {
    return { records: [], totalFound: 0, attempts: 0 };
  }

  const externalSignal = options?.signal;
  if (externalSignal?.aborted) {
    throw new OpenAlexRequestError('Consulta a OpenAlex cancelada por el solicitante.', {
      attempts: 0,
      isPermanent: true,
      aborted: true,
    });
  }

  const timeoutMs = Math.max(200, options?.timeoutMs ?? OPENALEX_DEFAULT_TIMEOUT_MS);
  const maxRetries = Math.max(0, options?.maxRetries ?? OPENALEX_MAX_RETRIES);
  const baseDelayMs = Math.max(0, options?.baseDelayMs ?? OPENALEX_RETRY_BASE_DELAY_MS);
  const maxDelayMs = Math.max(baseDelayMs, options?.maxDelayMs ?? OPENALEX_MAX_RETRY_DELAY_MS);
  const maxRetryAfterMs = Math.max(
    0,
    options?.maxRetryAfterMs ?? OPENALEX_MAX_RETRY_AFTER_MS
  );
  const maxTotalBudgetMs = Math.max(
    timeoutMs,
    options?.maxTotalBudgetMs ?? OPENALEX_MAX_TOTAL_BUDGET_MS
  );

  const params = new URLSearchParams({
    'per-page': String(maxResults),
    mailto: OPENALEX_MAILTO,
    filter: buildOpenAlexFilterString(filters, cleanQuery),
    select:
      'id,doi,ids,title,publication_year,type,cited_by_count,open_access,primary_location,authorships,abstract_inverted_index',
  });

  const url = `${OPENALEX_WORKS_URL}?${params.toString()}`;
  const startedAt = Date.now();
  let lastError: OpenAlexRequestError | null = null;
  let attemptsExecuted = 0;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    if (externalSignal?.aborted) {
      throw new OpenAlexRequestError(
        'Consulta a OpenAlex cancelada antes de reintentar.',
        {
          attempts: attemptsExecuted,
          isPermanent: true,
          aborted: true,
        }
      );
    }

    const elapsedMs = Date.now() - startedAt;
    const remainingBudgetMs = maxTotalBudgetMs - elapsedMs;
    if (attempt > 1 && remainingBudgetMs <= 150) {
      break;
    }

    const attemptTimeoutMs = Math.min(timeoutMs, Math.max(200, remainingBudgetMs));
    const attemptController = new AbortController();
    let timedOutThisAttempt = false;

    const timeoutTimer = setTimeout(() => {
      timedOutThisAttempt = true;
      attemptController.abort(new DOMException('TimeoutError', 'TimeoutError'));
    }, attemptTimeoutMs);

    const onExternalAbort = () => {
      attemptController.abort(externalSignal?.reason);
    };
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    attemptsExecuted = attempt;

    try {
      const res = await fetch(url, {
        signal: attemptController.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': `PhysioResearch/1.0 (mailto:${OPENALEX_MAILTO})`,
        },
        cache: 'no-store',
      });

      clearTimeout(timeoutTimer);
      externalSignal?.removeEventListener('abort', onExternalAbort);

      if (!res.ok) {
        const retryable = RETRYABLE_HTTP_STATUSES.has(res.status);
        const errorMsg = retryable
          ? `OpenAlex respondió con HTTP ${res.status} (transitorio)`
          : `OpenAlex rechazó la solicitud con HTTP ${res.status} (error permanente sin reintentos)`;

        lastError = new OpenAlexRequestError(errorMsg, {
          statusCode: res.status,
          attempts: attempt,
          isPermanent: !retryable,
        });

        if (!retryable || attempt > maxRetries) {
          throw lastError;
        }

        const waitMs = computeOpenAlexBackoffMs(
          attempt,
          baseDelayMs,
          maxDelayMs,
          res.status === 429 ? res.headers.get('Retry-After') : null,
          maxRetryAfterMs
        );
        const remainingAfterResp = maxTotalBudgetMs - (Date.now() - startedAt);
        if (waitMs > remainingAfterResp - 150) {
          throw new OpenAlexRequestError(
            `${errorMsg}; espera solicitada excede el presupuesto de latencia (${maxTotalBudgetMs} ms).`,
            {
              statusCode: res.status,
              attempts: attempt,
              isPermanent: false,
            }
          );
        }

        await sleepAbortable(waitMs, externalSignal);
        continue;
      }

      const data = (await res.json()) as OpenAlexSearchResponse;
      const totalFound = Number(data.meta?.count ?? 0) || 0;
      const works = data.results ?? [];
      const records: RawRetrievedRecord[] = [];

      for (const work of works) {
        const title = work.title?.replace(/\s+/g, ' ').trim();
        if (!title) continue;

        const doi = extractDoiFromOpenAlex(work.doi ?? work.ids?.doi);
        const pmid = extractPmidFromOpenAlex(work.ids?.pmid);
        const pmcid = extractPmcidFromOpenAlex(work.ids?.pmcid);

        const authors = (work.authorships ?? [])
          .map((a) => a.author?.display_name?.trim() ?? '')
          .filter(Boolean);

        const journal = work.primary_location?.source?.display_name?.trim() || null;
        const year =
          typeof work.publication_year === 'number' &&
          work.publication_year >= 1800 &&
          work.publication_year <= 2100
            ? work.publication_year
            : null;

        const abstract = reconstructAbstractFromInvertedIndex(
          work.abstract_inverted_index
        );
        const abstractSections: AbstractSection[] = abstract
          ? [{ text: abstract }]
          : [];

        const isOpenAccess = Boolean(work.open_access?.is_oa);
        const openAccessUrl =
          isOpenAccess && work.open_access?.oa_url
            ? work.open_access.oa_url
            : null;

        const openAlexUrl = work.id ?? work.ids?.openalex ?? null;
        const sourceUrl =
          openAlexUrl ??
          (doi ? `https://doi.org/${doi}` : null) ??
          (pmid ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` : 'https://openalex.org/');

        records.push({
          source: 'openalex',
          title,
          authors,
          journal,
          year,
          pmid,
          pmcid,
          doi,
          sourceUrl,
          openAlexUrl,
          citedByCount:
            typeof work.cited_by_count === 'number' ? work.cited_by_count : null,
          publicationTypes: mapOpenAlexPublicationTypes(work.type, title),
          meshTerms: [],
          abstract,
          abstractSections,
          isOpenAccess,
          pmcOpenAccess: Boolean(pmcid && isOpenAccess),
          openAccessUrl,
          license: work.primary_location?.license?.trim() || null,
        });
      }

      return {
        records,
        totalFound,
        attempts: attempt,
      };
    } catch (err) {
      clearTimeout(timeoutTimer);
      externalSignal?.removeEventListener('abort', onExternalAbort);

      if (err instanceof OpenAlexRequestError) {
        throw err;
      }

      const rawMsg = err instanceof Error ? err.message : String(err);
      const errName = err instanceof Error ? err.name : '';

      if (externalSignal?.aborted) {
        throw new OpenAlexRequestError(
          'Consulta a OpenAlex cancelada por señal externa.',
          {
            attempts: attempt,
            isPermanent: true,
            aborted: true,
          }
        );
      }

      const isTimeout =
        timedOutThisAttempt ||
        errName === 'TimeoutError' ||
        /timeout|timed out/i.test(rawMsg);

      lastError = new OpenAlexRequestError(
        isTimeout
          ? `Timeout en OpenAlex tras ${attemptTimeoutMs} ms (${rawMsg})`
          : `Error de red al consultar OpenAlex: ${rawMsg}`,
        {
          attempts: attempt,
          isPermanent: false,
          timedOut: isTimeout,
        }
      );

      if (attempt > maxRetries) {
        throw lastError;
      }

      const waitMs = computeOpenAlexBackoffMs(
        attempt,
        baseDelayMs,
        maxDelayMs,
        null,
        maxRetryAfterMs
      );
      const remainingAfterErr = maxTotalBudgetMs - (Date.now() - startedAt);
      if (waitMs > remainingAfterErr - 150) {
        throw lastError;
      }

      try {
        await sleepAbortable(waitMs, externalSignal);
      } catch {
        throw new OpenAlexRequestError(
          'Consulta a OpenAlex cancelada durante espera de reintento.',
          {
            attempts: attempt,
            isPermanent: true,
            aborted: true,
          }
        );
      }
    }
  }

  throw (
    lastError ??
    new OpenAlexRequestError('OpenAlex no pudo completarse dentro del límite de reintentos.', {
      attempts: attemptsExecuted,
      isPermanent: false,
    })
  );
}
