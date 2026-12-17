import { XMLParser } from 'fast-xml-parser';
import type { AbstractSection, RawRetrievedRecord } from '@/lib/types';

const EUTILS_BASE = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const TOOL_NAME = 'PhysioResearch';
const CONTACT_EMAIL =
  process.env.NCBI_CONTACT_EMAIL ?? 'contact@physioresearch.local';

interface ESearchResponse {
  esearchresult?: {
    count?: string;
    idlist?: string[];
    querytranslation?: string;
    ERROR?: string;
  };
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  isArray: (name) =>
    [
      'PubmedArticle',
      'Author',
      'AbstractText',
      'PublicationType',
      'MeshHeading',
      'ArticleId',
    ].includes(name),
});

function extractXmlText(node: unknown): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractXmlText).filter(Boolean).join(' ');
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    const parts: string[] = [];
    if ('#text' in obj) {
      parts.push(extractXmlText(obj['#text']));
    }
    for (const [key, value] of Object.entries(obj)) {
      if (key === '#text' || key.startsWith('@_')) continue;
      parts.push(extractXmlText(value));
    }
    return parts.filter(Boolean).join(' ');
  }
  return '';
}

function cleanText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function parsePubMedYear(pubDate: Record<string, unknown> | undefined): number | null {
  if (!pubDate) return null;
  const rawYear = extractXmlText(pubDate.Year ?? pubDate.MedlineDate);
  const match = rawYear.match(/\b(19|20)\d{2}\b/);
  return match ? Number(match[0]) : null;
}

function parsePubMedXml(xmlText: string): RawRetrievedRecord[] {
  const parsed = xmlParser.parse(xmlText) as {
    PubmedArticleSet?: {
      PubmedArticle?: Array<Record<string, unknown>>;
    };
  };

  const articles = parsed.PubmedArticleSet?.PubmedArticle ?? [];
  const records: RawRetrievedRecord[] = [];

  for (const item of articles) {
    const medline = item.MedlineCitation as Record<string, unknown> | undefined;
    const pubmedData = item.PubmedData as Record<string, unknown> | undefined;
    if (!medline) continue;

    const pmid = cleanText(extractXmlText(medline.PMID)) || null;
    const article = medline.Article as Record<string, unknown> | undefined;
    if (!article) continue;

    const title = cleanText(extractXmlText(article.ArticleTitle));
    if (!title) continue;

    // Autores reales
    const authorList = (
      article.AuthorList as Record<string, unknown> | undefined
    )?.Author as Array<Record<string, unknown>> | undefined;

    const authors: string[] = [];
    if (Array.isArray(authorList)) {
      for (const author of authorList) {
        const collective = cleanText(extractXmlText(author.CollectiveName));
        if (collective) {
          authors.push(collective);
          continue;
        }
        const lastName = cleanText(extractXmlText(author.LastName));
        const foreName = cleanText(
          extractXmlText(author.ForeName ?? author.Initials)
        );
        const fullName = [foreName, lastName].filter(Boolean).join(' ').trim();
        if (fullName) authors.push(fullName);
      }
    }

    // Revista y año
    const journalObj = article.Journal as Record<string, unknown> | undefined;
    const journal =
      cleanText(
        extractXmlText(journalObj?.ISOAbbreviation ?? journalObj?.Title)
      ) || null;
    const journalIssue = journalObj?.JournalIssue as
      | Record<string, unknown>
      | undefined;
    const year = parsePubMedYear(
      journalIssue?.PubDate as Record<string, unknown> | undefined
    );

    // Abstract estructurado o plano
    const abstractObj = article.Abstract as Record<string, unknown> | undefined;
    const abstractNodes = abstractObj?.AbstractText as
      | Array<Record<string, unknown> | string>
      | undefined;

    const abstractSections: AbstractSection[] = [];
    if (Array.isArray(abstractNodes)) {
      for (const node of abstractNodes) {
        const text = cleanText(extractXmlText(node));
        if (!text) continue;
        const label =
          typeof node === 'object' && node !== null && '@_Label' in node
            ? String(node['@_Label']).trim()
            : undefined;
        abstractSections.push({
          ...(label ? { label } : {}),
          text,
        });
      }
    }

    const abstract =
      abstractSections.length > 0
        ? abstractSections
            .map((sec) => (sec.label ? `${sec.label}: ${sec.text}` : sec.text))
            .join('\n\n')
        : null;

    // Publication Types
    const pubTypeNodes = (
      article.PublicationTypeList as Record<string, unknown> | undefined
    )?.PublicationType as Array<unknown> | undefined;
    const publicationTypes = Array.isArray(pubTypeNodes)
      ? pubTypeNodes.map((pt) => cleanText(extractXmlText(pt))).filter(Boolean)
      : [];

    // MeSH Headings
    const meshNodes = (
      medline.MeshHeadingList as Record<string, unknown> | undefined
    )?.MeshHeading as Array<Record<string, unknown>> | undefined;
    const meshTerms = Array.isArray(meshNodes)
      ? meshNodes
          .map((m) => cleanText(extractXmlText(m.DescriptorName)))
          .filter(Boolean)
      : [];

    // Identificadores externos (DOI, PMCID)
    const articleIdNodes = (
      pubmedData?.ArticleIdList as Record<string, unknown> | undefined
    )?.ArticleId as Array<Record<string, unknown>> | undefined;

    let doi: string | null = null;
    let pmcid: string | null = null;

    if (Array.isArray(articleIdNodes)) {
      for (const idNode of articleIdNodes) {
        const idType = String(idNode['@_IdType'] ?? '').toLowerCase();
        const idVal = cleanText(extractXmlText(idNode));
        if (!idVal) continue;
        if (idType === 'doi' && !doi) doi = idVal.toLowerCase();
        if (idType === 'pmc' && !pmcid) pmcid = idVal.toUpperCase();
      }
    }

    const sourceUrl = pmid
      ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`
      : doi
        ? `https://doi.org/${doi}`
        : 'https://pubmed.ncbi.nlm.nih.gov/';

    records.push({
      source: 'pubmed',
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
      abstractSections,
      // PubMed no certifica licencia Open Access por sí solo; PMC indica depósito
      // en PubMed Central y Europe PMC confirma Open Access real.
      isOpenAccess: false,
      pmcOpenAccess: Boolean(pmcid),
      openAccessUrl: pmcid
        ? `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/`
        : null,
      license: null,
    });
  }

  return records;
}

export interface PubMedSearchResult {
  records: RawRetrievedRecord[];
  totalFound: number;
  translatedQuery?: string;
}

export async function searchPubMed(
  query: string,
  maxResults = 15
): Promise<PubMedSearchResult> {
  const params = new URLSearchParams({
    db: 'pubmed',
    term: query,
    retmax: String(maxResults),
    retmode: 'json',
    sort: 'relevance',
    tool: TOOL_NAME,
    email: CONTACT_EMAIL,
  });

  if (process.env.NCBI_API_KEY) {
    params.set('api_key', process.env.NCBI_API_KEY);
  }

  const esearchRes = await fetch(
    `${EUTILS_BASE}/esearch.fcgi?${params.toString()}`,
    {
      signal: AbortSignal.timeout(12000),
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    }
  );

  if (!esearchRes.ok) {
    throw new Error(`PubMed esearch respondió con HTTP ${esearchRes.status}`);
  }

  const esearchData = (await esearchRes.json()) as ESearchResponse;
  const result = esearchData.esearchresult;
  if (!result) {
    throw new Error('Respuesta inesperada de PubMed esearch');
  }
  if (result.ERROR) {
    throw new Error(`PubMed esearch error: ${result.ERROR}`);
  }

  const idList = result.idlist ?? [];
  const totalFound = Number(result.count ?? 0) || 0;
  const translatedQuery = result.querytranslation;

  if (idList.length === 0) {
    return {
      records: [],
      totalFound,
      translatedQuery,
    };
  }

  const fetchParams = new URLSearchParams({
    db: 'pubmed',
    id: idList.join(','),
    retmode: 'xml',
    tool: TOOL_NAME,
    email: CONTACT_EMAIL,
  });

  if (process.env.NCBI_API_KEY) {
    fetchParams.set('api_key', process.env.NCBI_API_KEY);
  }

  const efetchRes = await fetch(
    `${EUTILS_BASE}/efetch.fcgi?${fetchParams.toString()}`,
    {
      signal: AbortSignal.timeout(15000),
      headers: { Accept: 'application/xml' },
      cache: 'no-store',
    }
  );

  if (!efetchRes.ok) {
    throw new Error(`PubMed efetch respondió con HTTP ${efetchRes.status}`);
  }

  const xmlText = await efetchRes.text();
  const records = parsePubMedXml(xmlText);

  return {
    records,
    totalFound,
    translatedQuery,
  };
}
