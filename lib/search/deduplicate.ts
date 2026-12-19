import type {
  DeduplicationAudit,
  RawRetrievedRecord,
  ScientificSource,
} from '@/lib/types';

export interface MergedRawRecord {
  id: string;
  title: string;
  authors: string[];
  journal: string | null;
  year: number | null;
  pmid: string | null;
  pmcid: string | null;
  doi: string | null;
  pubmedUrl: string | null;
  europePmcUrl: string | null;
  doiUrl: string | null;
  openAlexUrl: string | null;
  citedByCount: number | null;
  sources: ScientificSource[];
  publicationTypes: string[];
  meshTerms: string[];
  abstract: string | null;
  abstractSections: RawRetrievedRecord['abstractSections'];
  isOpenAccess: boolean;
  pmcOpenAccess: boolean;
  openAccessUrl: string | null;
  license: string | null;
}

export function normalizeDoi(doi: string | null | undefined): string | null {
  if (!doi) return null;
  const cleaned = doi
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .trim();
  return cleaned || null;
}

export function normalizePmid(pmid: string | null | undefined): string | null {
  if (!pmid) return null;
  const cleaned = pmid.trim().replace(/\D/g, '');
  return cleaned || null;
}

export function normalizePmcid(pmcid: string | null | undefined): string | null {
  if (!pmcid) return null;
  const match = pmcid.trim().toUpperCase().match(/PMC\d+/);
  return match ? match[0] : null;
}

function normalizeTitleForDedup(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractFirstAuthorSurname(authors: string[]): string {
  const first = authors[0]?.trim();
  if (!first) return '';
  const normalized = first
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z\s]/g, ' ')
    .trim();
  const tokens = normalized.split(/\s+/).filter(Boolean);
  return tokens[tokens.length - 1] ?? '';
}

function buildTitleYearBaseKey(
  title: string,
  year: number | null
): string | null {
  if (!year) return null;
  const cleanTitle = normalizeTitleForDedup(title);
  if (cleanTitle.length < 25) return null;
  return `${cleanTitle}|${year}`;
}

function buildTitleYearAuthorKey(
  title: string,
  year: number | null,
  authors: string[]
): string | null {
  const baseKey = buildTitleYearBaseKey(title, year);
  if (!baseKey) return null;
  const surname = extractFirstAuthorSurname(authors);
  if (!surname) return null;
  return `${baseKey}|${surname}`;
}

function buildRecordId(
  pmid: string | null,
  doi: string | null,
  pmcid: string | null,
  fallbackIndex: number
): string {
  if (pmid) return `pmid:${pmid}`;
  if (doi) return `doi:${doi}`;
  if (pmcid) return `pmcid:${pmcid}`;
  return `record:${fallbackIndex}`;
}

function pickHigherCitedBy(
  a: number | null | undefined,
  b: number | null | undefined
): number | null {
  if (typeof a === 'number' && typeof b === 'number') return Math.max(a, b);
  if (typeof a === 'number') return a;
  if (typeof b === 'number') return b;
  return null;
}

function mergeTwoRecords(
  existing: MergedRawRecord,
  incoming: RawRetrievedRecord
): MergedRawRecord {
  const incomingDoi = normalizeDoi(incoming.doi);
  const incomingPmid = normalizePmid(incoming.pmid);
  const incomingPmcid = normalizePmcid(incoming.pmcid);

  const sources = Array.from(new Set([...existing.sources, incoming.source]));
  const publicationTypes = Array.from(
    new Set([...existing.publicationTypes, ...incoming.publicationTypes])
  );
  const meshTerms = Array.from(
    new Set([...existing.meshTerms, ...incoming.meshTerms])
  );

  const existingAbsLen = existing.abstract?.length ?? 0;
  const incomingAbsLen = incoming.abstract?.length ?? 0;
  const useIncomingAbstract =
    (incoming.abstractSections.length > existing.abstractSections.length &&
      incomingAbsLen >= existingAbsLen * 0.8) ||
    incomingAbsLen > existingAbsLen;

  const pmid = existing.pmid ?? incomingPmid;
  const doi = existing.doi ?? incomingDoi;
  const pmcid = existing.pmcid ?? incomingPmcid;

  return {
    ...existing,
    id: buildRecordId(pmid, doi, pmcid, 0),
    title:
      existing.title.length >= incoming.title.length
        ? existing.title
        : incoming.title,
    authors:
      existing.authors.length >= incoming.authors.length
        ? existing.authors
        : incoming.authors,
    journal: existing.journal ?? incoming.journal,
    year: existing.year ?? incoming.year,
    pmid,
    pmcid,
    doi,
    pubmedUrl:
      existing.pubmedUrl ??
      (incoming.source === 'pubmed'
        ? incoming.sourceUrl
        : pmid
          ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`
          : null),
    europePmcUrl:
      existing.europePmcUrl ??
      (incoming.source === 'europe_pmc' ? incoming.sourceUrl : null),
    doiUrl: existing.doiUrl ?? (doi ? `https://doi.org/${doi}` : null),
    openAlexUrl:
      existing.openAlexUrl ??
      incoming.openAlexUrl ??
      (incoming.source === 'openalex' ? incoming.sourceUrl : null),
    citedByCount: pickHigherCitedBy(existing.citedByCount, incoming.citedByCount),
    sources,
    publicationTypes,
    meshTerms,
    abstract: useIncomingAbstract ? incoming.abstract : existing.abstract,
    abstractSections: useIncomingAbstract
      ? incoming.abstractSections
      : existing.abstractSections,
    isOpenAccess: existing.isOpenAccess || incoming.isOpenAccess,
    pmcOpenAccess: existing.pmcOpenAccess || incoming.pmcOpenAccess,
    openAccessUrl: existing.openAccessUrl ?? incoming.openAccessUrl,
    license: existing.license ?? incoming.license,
  };
}

/**
 * Unifica registros de PubMed, Europe PMC y OpenAlex eliminando duplicados
 * determinísticamente mediante DOI, PMID, PMCID y último recurso controlado
 * de título normalizado + año + primer autor.
 */
export function deduplicateRecords(records: RawRetrievedRecord[]): {
  records: MergedRawRecord[];
  audit: DeduplicationAudit;
} {
  const mergedList: MergedRawRecord[] = [];
  const doiIndex = new Map<string, number>();
  const pmidIndex = new Map<string, number>();
  const pmcidIndex = new Map<string, number>();
  const titleYearIndex = new Map<string, number>();
  const titleYearAllIndex = new Map<string, number>();
  const titleYearAuthorlessIndex = new Map<string, number>();

  let matchedByDoi = 0;
  let matchedByPmid = 0;
  let matchedByPmcid = 0;
  let matchedByTitleYear = 0;
  let duplicatesRemoved = 0;

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    const doi = normalizeDoi(rec.doi);
    const pmid = normalizePmid(rec.pmid);
    const pmcid = normalizePmcid(rec.pmcid);
    const titleKey = buildTitleYearAuthorKey(rec.title, rec.year, rec.authors);
    const titleYearBaseKey = buildTitleYearBaseKey(rec.title, rec.year);

    let matchIdx: number | undefined;
    if (doi && doiIndex.has(doi)) {
      matchIdx = doiIndex.get(doi);
      matchedByDoi++;
    } else if (pmid && pmidIndex.has(pmid)) {
      matchIdx = pmidIndex.get(pmid);
      matchedByPmid++;
    } else if (pmcid && pmcidIndex.has(pmcid)) {
      matchIdx = pmcidIndex.get(pmcid);
      matchedByPmcid++;
    } else if (titleKey && titleYearIndex.has(titleKey)) {
      matchIdx = titleYearIndex.get(titleKey);
      matchedByTitleYear++;
    } else if (
      titleYearBaseKey &&
      (rec.authors.length === 0
        ? titleYearAllIndex.has(titleYearBaseKey)
        : titleYearAuthorlessIndex.has(titleYearBaseKey))
    ) {
      matchIdx =
        rec.authors.length === 0
          ? titleYearAllIndex.get(titleYearBaseKey)
          : titleYearAuthorlessIndex.get(titleYearBaseKey);
      matchedByTitleYear++;
    }

    if (matchIdx !== undefined) {
      const updated = mergeTwoRecords(mergedList[matchIdx], rec);
      mergedList[matchIdx] = updated;
      if (updated.doi) doiIndex.set(updated.doi, matchIdx);
      if (updated.pmid) pmidIndex.set(updated.pmid, matchIdx);
      if (updated.pmcid) pmcidIndex.set(updated.pmcid, matchIdx);
      const updatedTitleKey = buildTitleYearAuthorKey(
        updated.title,
        updated.year,
        updated.authors
      );
      if (updatedTitleKey) titleYearIndex.set(updatedTitleKey, matchIdx);
      const updatedBaseKey = buildTitleYearBaseKey(updated.title, updated.year);
      if (updatedBaseKey) {
        if (!titleYearAllIndex.has(updatedBaseKey)) {
          titleYearAllIndex.set(updatedBaseKey, matchIdx);
        }
        if (updated.authors.length === 0) {
          titleYearAuthorlessIndex.set(updatedBaseKey, matchIdx);
        } else if (titleYearAuthorlessIndex.get(updatedBaseKey) === matchIdx) {
          titleYearAuthorlessIndex.delete(updatedBaseKey);
        }
      }
      duplicatesRemoved++;
      continue;
    }

    const newIndex = mergedList.length;
    const entry: MergedRawRecord = {
      id: buildRecordId(pmid, doi, pmcid, i),
      title: rec.title,
      authors: rec.authors,
      journal: rec.journal,
      year: rec.year,
      pmid,
      pmcid,
      doi,
      pubmedUrl:
        rec.source === 'pubmed'
          ? rec.sourceUrl
          : pmid
            ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`
            : null,
      europePmcUrl: rec.source === 'europe_pmc' ? rec.sourceUrl : null,
      doiUrl: doi ? `https://doi.org/${doi}` : null,
      openAlexUrl:
        rec.openAlexUrl ?? (rec.source === 'openalex' ? rec.sourceUrl : null),
      citedByCount: rec.citedByCount ?? null,
      sources: [rec.source],
      publicationTypes: Array.from(new Set(rec.publicationTypes)),
      meshTerms: Array.from(new Set(rec.meshTerms)),
      abstract: rec.abstract,
      abstractSections: rec.abstractSections,
      isOpenAccess: rec.isOpenAccess,
      pmcOpenAccess: rec.pmcOpenAccess,
      openAccessUrl: rec.openAccessUrl,
      license: rec.license,
    };

    mergedList.push(entry);
    if (doi) doiIndex.set(doi, newIndex);
    if (pmid) pmidIndex.set(pmid, newIndex);
    if (pmcid) pmcidIndex.set(pmcid, newIndex);
    if (titleKey) titleYearIndex.set(titleKey, newIndex);
    if (titleYearBaseKey) {
      if (!titleYearAllIndex.has(titleYearBaseKey)) {
        titleYearAllIndex.set(titleYearBaseKey, newIndex);
      }
      if (
        entry.authors.length === 0 &&
        !titleYearAuthorlessIndex.has(titleYearBaseKey)
      ) {
        titleYearAuthorlessIndex.set(titleYearBaseKey, newIndex);
      }
    }
  }

  return {
    records: mergedList,
    audit: {
      rawTotal: records.length,
      deduplicatedTotal: mergedList.length,
      duplicatesRemoved,
      matchedByDoi,
      matchedByPmid,
      matchedByPmcid,
      matchedByTitleYear,
    },
  };
}
