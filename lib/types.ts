export type ScientificSource = 'pubmed' | 'europe_pmc' | 'openalex';

export type StudyTypeFilter =
  | 'systematic_review'
  | 'clinical_trial'
  | 'guideline';

export interface SearchFilters {
  studyTypes: StudyTypeFilter[];
  yearFrom?: number;
  yearTo?: number;
  openAccessOnly: boolean;
}

export type ClinicalConceptRole =
  | 'population'
  | 'intervention'
  | 'comparator'
  | 'outcome'
  | 'general';

export interface ClinicalConcept {
  originalTerm: string;
  englishTerm: string;
  meshTerm?: string;
  synonyms: string[];
  role: ClinicalConceptRole;
}

export type TranslationStatus =
  | 'gemini_success'
  | 'gemini_repaired'
  | 'lexicon_fallback_clean'
  | 'lexicon_fallback_partial';

export interface LinguisticValidationResult {
  isValidEnglishQuery: boolean;
  hasSpanishLeakage: boolean;
  flaggedSpanishTokens: string[];
  preservedAcronymsOrProperNames: string[];
  warnings: string[];
}

export interface SearchRepairStep {
  step: number;
  stage: 'linguistic_precheck' | 'source_zero_hits' | 'low_top5_relevance';
  reason: string;
  action: string;
  englishQuery: string;
  pubmedQuery?: string;
  europePmcQuery?: string;
  openAlexQuery?: string;
  hitsBefore?: number;
  hitsAfter?: number;
}

export interface SearchRepairAudit {
  translationStatus: TranslationStatus;
  translationFailureReason?: string;
  translatorModel?: string;
  linguisticValidation: LinguisticValidationResult;
  repaired: boolean;
  steps: SearchRepairStep[];
  finalConfidence: 'high' | 'moderate' | 'limited';
  limitationNotice?: string;
}

export interface ClinicalSearchStrategy {
  originalQuestion: string;
  correctedOriginal?: string;
  englishQuery?: string;
  queryBuilderMode?: 'gemini_clinical_translator' | 'lexicon_fallback';
  translationFailureReason?: string;
  relaxedFallbackApplied?: boolean;
  pubmedRelaxedQuery?: string;
  europePmcRelaxedQuery?: string;
  openAlexQuery?: string;
  repairAudit?: SearchRepairAudit;
  detectedLanguage: 'es' | 'en' | 'mixed';
  concepts: ClinicalConcept[];
  meshTerms: string[];
  englishKeywords: string[];
  pubmedQuery: string;
  europePmcQuery: string;
  appliedFilters: SearchFilters;
  disclaimer: string;
}

export interface SourceAuditEntry {
  source: ScientificSource;
  sourceLabel: string;
  status: 'success' | 'error';
  queryExecuted: string;
  translatedQuery?: string;
  usedRelaxedFallback?: boolean;
  strictQueryZeroHits?: string;
  totalFound: number;
  fetchedCount: number;
  durationMs: number;
  errorMessage?: string;
}

export interface DeduplicationAudit {
  rawTotal: number;
  deduplicatedTotal: number;
  duplicatesRemoved: number;
  matchedByDoi: number;
  matchedByPmid: number;
  matchedByPmcid?: number;
  matchedByTitleYear?: number;
}

export interface SearchAudit {
  executedAt: string;
  sources: SourceAuditEntry[];
  deduplication: DeduplicationAudit;
}

export type ConsultationScope =
  | 'metadata_only'
  | 'abstract_only'
  | 'full_text_open';

export type AvailabilityStatus =
  | 'metadata_only'
  | 'abstract_available'
  | 'open_access_full_text';

export type AvailabilityLabel =
  | 'Solo metadatos'
  | 'Abstract disponible'
  | 'Texto completo Open Access';

export type StudyDesignCategory =
  | 'systematic_review'
  | 'randomized_controlled_trial'
  | 'clinical_trial'
  | 'clinical_guideline'
  | 'observational'
  | 'case_report'
  | 'protocol'
  | 'preprint'
  | 'unknown';

export type CriticalAppraisalJudgment =
  | 'not_assessed'
  | 'low'
  | 'some_concerns'
  | 'high'
  | 'moderate'
  | 'serious'
  | 'critical'
  | 'unclear';

export type CriticalAppraisalHumanReviewStatus =
  | 'pending_human_review'
  | 'in_review'
  | 'human_verified';

export type CriticalAppraisalEvidenceSource =
  | 'none'
  | 'metadata_only'
  | 'abstract_only'
  | 'full_text_open';

export interface CriticalAppraisalDomainSlot {
  id: string;
  name: string;
  judgment: CriticalAppraisalJudgment;
  rationale: string | null;
  evidenceSource?: CriticalAppraisalEvidenceSource;
  sourceCue?: string | null;
  sourceSection?: string | null;
  uncertaintyNote?: string | null;
  humanReviewStatus?: CriticalAppraisalHumanReviewStatus;
}

export interface CriticalAppraisalFrameworkSlot {
  framework: 'RoB 2' | 'ROBINS-I' | 'AMSTAR 2' | 'GRADE';
  targetDesignDescription: string;
  status: 'not_assessed' | 'requires_full_text' | 'human_reviewed';
  applicableToDesign: boolean;
  overallRating:
    | null
    | 'low'
    | 'some_concerns'
    | 'high'
    | 'moderate'
    | 'serious'
    | 'critical'
    | 'very_low';
  domains: CriticalAppraisalDomainSlot[];
  note: string;
  humanReviewStatus?: CriticalAppraisalHumanReviewStatus;
  evidenceSource?: CriticalAppraisalEvidenceSource;
  uncertaintyNote?: string;
}

export interface StudyEvaluation {
  studyDesign: StudyDesignCategory;
  studyDesignLabel: string;
  classificationBasis:
    | 'official_publication_type'
    | 'title_abstract_cue'
    | 'insufficient_data';
  matchedPublicationTypes: string[];
  criticalAppraisal: {
    rob2: CriticalAppraisalFrameworkSlot;
    robinsI: CriticalAppraisalFrameworkSlot;
    amstar2: CriticalAppraisalFrameworkSlot;
    grade: CriticalAppraisalFrameworkSlot;
  };
}

export interface AbstractSection {
  label?: string;
  text: string;
}

export type FullTextSectionCategory =
  | 'methods'
  | 'participants'
  | 'intervention'
  | 'results'
  | 'tables'
  | 'limitations'
  | 'discussion'
  | 'conclusions'
  | 'introduction'
  | 'other';

export interface FullTextSection {
  heading: string;
  text: string;
  category?: FullTextSectionCategory;
  kind?: 'section' | 'table';
  tableLabel?: string;
}

export type FullTextRetrievalStatus =
  | 'full_text_open'
  | 'full_text_partial'
  | 'not_accessible'
  | 'retrieval_failed';

export interface FullTextFetchAttemptLog {
  provider:
    | 'europe_pmc_search'
    | 'europe_pmc_xml'
    | 'ncbi_pmc_efetch'
    | 'cache';
  url?: string;
  attempt: number;
  statusCode?: number;
  timedOut?: boolean;
  durationMs: number;
  outcome:
    | 'success'
    | 'cache_hit'
    | 'not_found'
    | 'not_open_access'
    | 'rate_limited'
    | 'server_error'
    | 'timeout'
    | 'network_error'
    | 'identity_mismatch'
    | 'empty_xml'
    | 'circuit_open'
    | 'budget_exceeded';
  detail?: string;
}

export interface FullTextDecisionLog {
  timestamp: string;
  studyId?: string;
  pmcid?: string | null;
  action:
    | 'cache_hit'
    | 'inflight_dedup'
    | 'europe_pmc_primary'
    | 'europe_pmc_failed_fallback'
    | 'circuit_breaker_opened'
    | 'circuit_breaker_bypass'
    | 'ncbi_fallback'
    | 'skipped_no_oa_signal'
    | 'skipped_budget_exceeded'
    | 'not_accessible'
    | 'failed';
  provider?: 'europe_pmc_search' | 'europe_pmc_xml' | 'ncbi_pmc_efetch' | 'cache';
  durationMs?: number;
  reason: string;
}

export interface FullTextProvenance {
  status: FullTextRetrievalStatus;
  source: 'europe_pmc' | 'pmc_resolved' | 'ncbi_pmc' | 'none';
  url: string | null;
  pmcid: string | null;
  verifiedIds: {
    pmcid?: string | null;
    pmid?: string | null;
    doi?: string | null;
    titleSimilarity?: number;
    identityVerified: boolean;
  };
  sectionCount: number;
  tableCount: number;
  retrievedAt: string;
  resolvedViaFallback?: boolean;
  cacheHit?: boolean;
  attemptsLog?: FullTextFetchAttemptLog[];
  failureReason?: string;
}

export interface ClinicalSheetField {
  value: string;
  specified: boolean;
  extractedFrom: 'metadata' | 'abstract' | 'full_text' | 'none';
  sectionHeading?: string;
  sourceExcerpt?: string;
}

export interface ClinicalStudySheet {
  studyId: string;
  analyzedScope:
    | 'Metadatos'
    | 'Abstract'
    | 'Texto completo parcial'
    | 'Texto completo';
  provenance?: FullTextProvenance;
  objectives: ClinicalSheetField;
  studyDesignDetails: ClinicalSheetField;
  sampleCharacteristics: ClinicalSheetField;
  inclusionCriteria: ClinicalSheetField;
  intervention: ClinicalSheetField;
  comparator: ClinicalSheetField;
  followUpDuration: ClinicalSheetField;
  primaryOutcomes: ClinicalSheetField;
  mainResults: ClinicalSheetField;
  effectSizes: ClinicalSheetField;
  confidenceIntervals: ClinicalSheetField;
  reportedLimitations: ClinicalSheetField;
  adverseEvents: ClinicalSheetField;
  authorsConclusions: ClinicalSheetField;
}

export interface RawRetrievedRecord {
  source: ScientificSource;
  title: string;
  authors: string[];
  journal: string | null;
  year: number | null;
  pmid: string | null;
  pmcid: string | null;
  doi: string | null;
  sourceUrl: string;
  publicationTypes: string[];
  meshTerms: string[];
  abstract: string | null;
  abstractSections: AbstractSection[];
  isOpenAccess: boolean;
  pmcOpenAccess: boolean;
  openAccessUrl: string | null;
  license: string | null;
  openAlexUrl?: string | null;
  citedByCount?: number | null;
}

export interface NormalizedStudy {
  id: string;
  title: string;
  authors: string[];
  journal: string | null;
  year: number | null;
  pmid: string | null;
  pmcid: string | null;
  doi: string | null;
  sourceUrl: string;
  pubmedUrl: string | null;
  europePmcUrl: string | null;
  doiUrl: string | null;
  openAlexUrl?: string | null;
  citedByCount?: number | null;
  sources: ScientificSource[];
  publicationTypes: string[];
  meshTerms: string[];
  abstract: string | null;
  abstractSections: AbstractSection[];
  hasAbstract: boolean;
  openAccess: {
    isOpenAccess: boolean;
    pmcOpenAccess: boolean;
    fullTextUrl: string | null;
    license: string | null;
  };
  availabilityStatus: AvailabilityStatus;
  availabilityLabel: AvailabilityLabel;
  consultationScope: ConsultationScope;
  fullTextProvenance?: FullTextProvenance;
  evaluation: StudyEvaluation;
}

export interface SearchResponsePayload {
  searchId?: string;
  strategy: ClinicalSearchStrategy;
  audit: SearchAudit;
  studies: NormalizedStudy[];
}
