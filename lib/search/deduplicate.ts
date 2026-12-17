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

function mergeTwoRecords(
  existing: MergedRawRecord,
  incoming: RawRetrievedRecord
): MergedRawRecord {
  const incomingDoi = normalizeDoi(incoming.doi);
  const incomingPmid = normalizePmid(incoming.pmid);
  const incomingPmcid = incoming.pmcid?.trim().toUpperCase() || null;

  const sources = Array.from(new Set([...existing.sources, incoming.source]));
  const publicationTypes = Array.from(
    new Set([...existing.publicationTypes, ...incoming.publicationTypes])
  );
  const meshTerms = Array.from(
    new Set([...existing.meshTerms, ...incoming.meshTerms])
  );

  // Preferir el abstract más completo (o con secciones estructuradas)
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
 * Unifica registros de PubMed y Europe PMC eliminando duplicados determinísticamente
 * mediante DOI y PMID, preservando la procedencia de ambas fuentes sin inventar datos.
 */
export function deduplicateRecords(records: RawRetrievedRecord[]): {
  records: MergedRawRecord[];
  audit: DeduplicationAudit;
} {
  const mergedList: MergedRawRecord[] = [];
  const doiIndex = new Map<string, number>();
  const pmidIndex = new Map<string, number>();

  let matchedByDoi = 0;
  let matchedByPmid = 0;
  let duplicatesRemoved = 0;

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    const doi = normalizeDoi(rec.doi);
    const pmid = normalizePmid(rec.pmid);
    const pmcid = rec.pmcid?.trim().toUpperCase() || null;

    let matchIdx: number | undefined;
    if (doi && doiIndex.has(doi)) {
      matchIdx = doiIndex.get(doi);
      matchedByDoi++;
    } else if (pmid && pmidIndex.has(pmid)) {
      matchIdx = pmidIndex.get(pmid);
      matchedByPmid++;
    }

    if (matchIdx !== undefined) {
      const updated = mergeTwoRecords(mergedList[matchIdx], rec);
      mergedList[matchIdx] = updated;
      if (updated.doi) doiIndex.set(updated.doi, matchIdx);
      if (updated.pmid) pmidIndex.set(updated.pmid, matchIdx);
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
  }

  return {
    records: mergedList,
    audit: {
      rawTotal: records.length,
      deduplicatedTotal: mergedList.length,
      duplicatesRemoved,
      matchedByDoi,
      matchedByPmid,
    },
  };
}
