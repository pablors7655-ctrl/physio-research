import type { AbstractSection, RawRetrievedRecord } from '@/lib/types';

const EUROPE_PMC_BASE =
  'https://www.ebi.ac.uk/europepmc/webservices/rest/search';

interface EuropePmcAuthor {
  fullName?: string;
  firstName?: string;
  lastName?: string;
  collectiveName?: string;
}

interface EuropePmcFullTextUrl {
  availability?: string;
  availabilityCode?: string;
  documentStyle?: string;
  site?: string;
  url?: string;
}

interface EuropePmcMeshHeading {
  descriptorName?: string;
}

interface EuropePmcResultItem {
  id?: string;
  source?: string;
  pmid?: string;
  pmcid?: string;
  doi?: string;
  title?: string;
  authorList?: {
    author?: EuropePmcAuthor[];
  };
  journalInfo?: {
    journal?: {
      title?: string;
      medlineAbbreviation?: string;
    };
  };
  journalTitle?: string;
  pubYear?: string;
  pubTypeList?: {
    pubType?: string[];
  };
  meshHeadingList?: {
    meshHeading?: EuropePmcMeshHeading[];
  };
  abstractText?: string;
  isOpenAccess?: string;
  inPMC?: string;
  inEPMC?: string;
  license?: string;
  fullTextUrlList?: {
    fullTextUrl?: EuropePmcFullTextUrl[];
  };
}

interface EuropePmcSearchResponse {
  hitCount?: number;
  resultList?: {
    result?: EuropePmcResultItem[];
  };
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h[1-6]|div|sec)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseEuropePmcAbstract(raw?: string): {
  abstract: string | null;
  sections: AbstractSection[];
} {
  if (!raw || !raw.trim()) {
    return { abstract: null, sections: [] };
  }

  // Extraer secciones <h4>LABEL</h4><p>...</p> cuando Europe PMC devuelve HTML estructurado
  const sectionMatches = Array.from(
    raw.matchAll(/<h4[^>]*>(.*?)<\/h4>\s*<p[^>]*>([\s\S]*?)<\/p>/gi)
  );

  if (sectionMatches.length > 0) {
    const sections: AbstractSection[] = [];
    for (const match of sectionMatches) {
      const label = stripHtmlTags(match[1] ?? '').replace(/:$/, '');
      const text = stripHtmlTags(match[2] ?? '');
      if (text) {
        sections.push({
          ...(label ? { label } : {}),
          text,
        });
      }
    }
    if (sections.length > 0) {
      return {
        abstract: sections
          .map((s) => (s.label ? `${s.label}: ${s.text}` : s.text))
          .join('\n\n'),
        sections,
      };
    }
  }

  const plain = stripHtmlTags(raw);
  if (!plain) return { abstract: null, sections: [] };

  return {
    abstract: plain,
    sections: [{ text: plain }],
  };
}

function pickOpenAccessUrl(item: EuropePmcResultItem): string | null {
  const urls = item.fullTextUrlList?.fullTextUrl ?? [];
  const oaCandidates = urls.filter(
    (u) =>
      u.url &&
      (u.availabilityCode === 'OA' ||
        u.availability?.toLowerCase().includes('open access') ||
        u.availability?.toLowerCase() === 'free')
  );

  const htmlOrPdf =
    oaCandidates.find((u) => u.documentStyle === 'html') ??
    oaCandidates.find((u) => u.documentStyle === 'pdf') ??
    oaCandidates[0];

  if (htmlOrPdf?.url) return htmlOrPdf.url;

  if (item.pmcid && item.isOpenAccess === 'Y') {
    return `https://europepmc.org/article/PMC/${item.pmcid}`;
  }

  return null;
}

export interface EuropePmcSearchResult {
  records: RawRetrievedRecord[];
  totalFound: number;
}

export async function searchEuropePmc(
  query: string,
  maxResults = 10
): Promise<EuropePmcSearchResult> {
  const params = new URLSearchParams({
    query,
    format: 'json',
    resultType: 'core',
    pageSize: String(maxResults),
  });

  const res = await fetch(`${EUROPE_PMC_BASE}?${params.toString()}`, {
    signal: AbortSignal.timeout(25000),
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(`Europe PMC respondió con HTTP ${res.status}`);
  }

  const data = (await res.json()) as EuropePmcSearchResponse;
  const totalFound = Number(data.hitCount ?? 0) || 0;
  const items = data.resultList?.result ?? [];

  const records: RawRetrievedRecord[] = [];

  for (const item of items) {
    const title = item.title ? stripHtmlTags(item.title) : '';
    if (!title) continue;

    const authors: string[] = [];
    for (const author of item.authorList?.author ?? []) {
      const name =
        author.fullName?.trim() ||
        author.collectiveName?.trim() ||
        [author.firstName, author.lastName].filter(Boolean).join(' ').trim();
      if (name) authors.push(name);
    }

    const journal =
      item.journalInfo?.journal?.medlineAbbreviation?.trim() ||
      item.journalInfo?.journal?.title?.trim() ||
      item.journalTitle?.trim() ||
      null;

    const parsedYear = item.pubYear ? Number(item.pubYear) : NaN;
    const year =
      Number.isInteger(parsedYear) && parsedYear >= 1800 && parsedYear <= 2100
        ? parsedYear
        : null;

    const pmid = item.pmid?.trim() || null;
    const pmcid = item.pmcid?.trim().toUpperCase() || null;
    const doi = item.doi?.trim().toLowerCase() || null;

    const publicationTypes = (item.pubTypeList?.pubType ?? [])
      .map((t) => t.trim())
      .filter(Boolean);

    const meshTerms = (item.meshHeadingList?.meshHeading ?? [])
      .map((m) => m.descriptorName?.trim() ?? '')
      .filter(Boolean);

    const { abstract, sections } = parseEuropePmcAbstract(item.abstractText);

    const isOpenAccess = item.isOpenAccess === 'Y';
    const pmcOpenAccess = item.inPMC === 'Y' && isOpenAccess;
    const openAccessUrl = isOpenAccess ? pickOpenAccessUrl(item) : null;

    const sourceUrl =
      item.source && item.id
        ? `https://europepmc.org/article/${item.source}/${item.id}`
        : pmid
          ? `https://europepmc.org/article/MED/${pmid}`
          : pmcid
            ? `https://europepmc.org/article/PMC/${pmcid}`
            : doi
              ? `https://doi.org/${doi}`
              : 'https://europepmc.org/';

    records.push({
      source: 'europe_pmc',
      title,
      authors,
      journal,
      year,
      pmid,
      pmcid,
      doi,
      sourceUrl,
      publicationTypes,
      meshTerms,
      abstract,
      abstractSections: sections,
      isOpenAccess,
      pmcOpenAccess,
      openAccessUrl,
      license: item.license?.trim() || null,
    });
  }

  return {
    records,
    totalFound,
  };
}
