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

export function buildOpenAlexFilterString(filters: SearchFilters): string {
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

  return parts.join(',');
}

export interface OpenAlexSearchResult {
  records: RawRetrievedRecord[];
  totalFound: number;
}

export async function searchOpenAlex(
  query: string,
  filters: SearchFilters,
  maxResults = 10
): Promise<OpenAlexSearchResult> {
  const cleanQuery = query.trim();
  if (!cleanQuery) {
    return { records: [], totalFound: 0 };
  }

  const params = new URLSearchParams({
    search: cleanQuery,
    'per-page': String(maxResults),
    mailto: OPENALEX_MAILTO,
    filter: buildOpenAlexFilterString(filters),
    select:
      'id,doi,ids,title,publication_year,type,cited_by_count,open_access,primary_location,authorships,abstract_inverted_index',
  });

  const res = await fetch(`${OPENALEX_WORKS_URL}?${params.toString()}`, {
    signal: AbortSignal.timeout(12000),
    headers: {
      Accept: 'application/json',
      'User-Agent': `PhysioResearch/1.0 (mailto:${OPENALEX_MAILTO})`,
    },
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(`OpenAlex respondió con HTTP ${res.status}`);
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
  };
}
