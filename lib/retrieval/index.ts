import { evaluateStudyMetadata } from '@/lib/evaluation';
import type { MergedRawRecord } from '@/lib/search/deduplicate';
import type {
  AvailabilityLabel,
  AvailabilityStatus,
  ConsultationScope,
  NormalizedStudy,
} from '@/lib/types';

function resolveAvailability(
  hasAbstract: boolean,
  isOpenAccess: boolean
): {
  availabilityStatus: AvailabilityStatus;
  availabilityLabel: AvailabilityLabel;
} {
  if (isOpenAccess) {
    return {
      availabilityStatus: 'open_access_full_text',
      availabilityLabel: 'Texto completo Open Access',
    };
  }
  if (hasAbstract) {
    return {
      availabilityStatus: 'abstract_available',
      availabilityLabel: 'Abstract disponible',
    };
  }
  return {
    availabilityStatus: 'metadata_only',
    availabilityLabel: 'Solo metadatos',
  };
}

/**
 * Normaliza un registro deduplicado para su consumo en UI y fases posteriores,
 * diferenciando siempre el alcance real consultado (metadatos vs. abstract)
 * de la disponibilidad potencial de texto completo Open Access.
 */
export function normalizeStudy(record: MergedRawRecord): NormalizedStudy {
  const hasAbstract = Boolean(record.abstract && record.abstract.trim().length > 0);
  const { availabilityStatus, availabilityLabel } = resolveAvailability(
    hasAbstract,
    record.isOpenAccess
  );

  // En Fase 1 se recuperan metadatos y abstracts; el texto completo no se descarga ni parsea aún.
  const consultationScope: ConsultationScope = hasAbstract
    ? 'abstract_only'
    : 'metadata_only';

  const sourceUrl =
    record.pubmedUrl ??
    record.europePmcUrl ??
    record.doiUrl ??
    record.openAlexUrl ??
    'https://pubmed.ncbi.nlm.nih.gov/';

  const evaluation = evaluateStudyMetadata({
    title: record.title,
    abstract: record.abstract,
    publicationTypes: record.publicationTypes,
  });

  return {
    id: record.id,
    title: record.title,
    authors: record.authors,
    journal: record.journal,
    year: record.year,
    pmid: record.pmid,
    pmcid: record.pmcid,
    doi: record.doi,
    sourceUrl,
    pubmedUrl: record.pubmedUrl,
    europePmcUrl: record.europePmcUrl,
    doiUrl: record.doiUrl,
    openAlexUrl: record.openAlexUrl,
    citedByCount: record.citedByCount,
    sources: record.sources,
    publicationTypes: record.publicationTypes,
    meshTerms: record.meshTerms,
    abstract: record.abstract,
    abstractSections: record.abstractSections,
    hasAbstract,
    openAccess: {
      isOpenAccess: record.isOpenAccess,
      pmcOpenAccess: record.pmcOpenAccess,
      fullTextUrl: record.openAccessUrl,
      license: record.license,
    },
    availabilityStatus,
    availabilityLabel,
    consultationScope,
    evaluation,
  };
}

export {
  extractClinicalSheet,
  NOT_SPECIFIED_LABEL,
} from '@/lib/retrieval/clinical-sheet';
export {
  classifyFullTextHeading,
  enrichTopStudiesWithOpenAccessFullText,
  fetchEuropePmcOpenAccessFullText,
  fetchVerifiedEuropePmcFullText,
  parseJatsFullTextXml,
  resolveLegalOpenAccessPmcid,
  selectRelevantFullTextForSynthesis,
  verifyJatsDocumentIdentity,
} from '@/lib/retrieval/full-text';
export {
  clearEuropePmcCircuitBreakerForTest,
  clearFullTextCacheForTest,
  getCachedFullTextByPmcid,
  getEuropePmcCircuitStatus,
  getFullTextCacheStats,
} from '@/lib/retrieval/full-text-cache';

export function normalizeStudies(records: MergedRawRecord[]): NormalizedStudy[] {
  return records.map(normalizeStudy);
}
