import type {
  SynthesisGuardrailAudit,
  SynthesisResponsePayload,
} from '@/lib/synthesis/schema';
import type {
  FullTextProvenance,
  NormalizedStudy,
  SearchResponsePayload,
  StudyDesignCategory,
} from '@/lib/types';
import type { ClinicalBenchmarkQuestion } from '@/lib/validation/benchmark-questions';

export interface AutomatedValidationChecks {
  disclaimer: string;
  sourcesSucceeded: string[];
  sourcesFailed: string[];
  totalStudiesRetrieved: number;
  studiesWithAbstract: number;
  studiesWithPmidOrDoiPct: number;
  top5LexicalRelevancePct: number;
  top10HighHierarchyCount: number; // guidelines + systematic_review + RCT
  top10LowHierarchyCount: number; // case_report + protocol + preprint
  designDistributionTop10: Partial<Record<StudyDesignCategory, number>>;
  synthesisSucceeded: boolean;
  synthesisError?: string;
  studiesSelectedForSynthesisCount: number;
  claimsCount: number;
  allClaimsLinkedToExistingStudies: boolean;
  unverifiedClaimStudyIds: string[];
  zeroGuardrailFabrications: boolean;
  hasAllFourClinicalBlocks: boolean;
  uncertaintyRecognizedInAllClaims: boolean;
  scopeAccuratelyMarkedAbstractOnly: boolean;
}

export interface HumanReviewCriterion {
  criterion:
    | 'relevancia_clinica_real'
    | 'cobertura_estudios_pivotales'
    | 'fidelidad_semantica_afirmaciones'
    | 'significacion_vs_relevancia_clinica'
    | 'no_extrapolacion_poblacional'
    | 'utilidad_clinica_fisioterapia';
  label: string;
  status: 'pending_human_review';
  guidance: string;
  reviewerScore1to5: number | null;
  reviewerNotes: string | null;
}

export interface ValidationCaseReport {
  questionId: string;
  area: string;
  originalQuestion: string;
  searchStrategy: {
    correctedOriginal?: string;
    englishQuery?: string;
    queryBuilderMode?: string;
    relaxedFallbackApplied?: boolean;
    meshTerms: string[];
    pubmedQuery: string;
    europePmcQuery: string;
    openAlexQuery?: string;
  };
  sourcesConsulted: SearchResponsePayload['audit']['sources'];
  deduplication: SearchResponsePayload['audit']['deduplication'];
  retrievedStudiesSummary: Array<{
    rank: number;
    id: string;
    title: string;
    year: number | null;
    design: string;
    sources: string[];
    pmid: string | null;
    doi: string | null;
    availability: string;
    consultationScope: string;
  }>;
  selectedStudiesForSynthesis: Array<{
    citationNumber: number;
    studyId: string;
    title: string;
    consultationScope: string;
  }>;
  synthesisResponse: SynthesisResponsePayload['clinical_synthesis'] | null;
  claimReferences: Array<{
    claimId: string;
    claimText: string;
    relationship: string;
    sourceLocation: string;
    supportingStudies: string[];
    contradictingStudies: string[];
    confidenceOrUncertainty: string;
  }>;
  detectedLimitations: string[];
  automatedChecks: AutomatedValidationChecks;
  humanClinicalReview: HumanReviewCriterion[];
  phase61Metrics?: {
    fullText?: {
      pmcidCandidatesDetectedCount?: number;
      openAccessDetectedCount?: number;
      attemptedCount?: number;
      candidatesWithPmcidAttemptedCount?: number;
      skippedWithoutOaSignalCount?: number;
      recoveredEuropePmcCount?: number;
      recoveredNcbiFallbackCount?: number;
      succeededOpenCount?: number;
      partialCount?: number;
      notAccessibleCount?: number;
      failedCount?: number;
      cacheHitsCount?: number;
      integratedInSynthesisCount?: number;
      abstractOnlyInSynthesisCount?: number;
      isAbstractOnlySynthesis?: boolean;
      provenanceByStudyId?: Record<string, FullTextProvenance>;
    };
    synthesis?: {
      succeeded?: boolean;
      error?: string | null;
      modelUsed?: string | null;
      claimsTotal?: number;
      claimsWithValidReferences?: number;
      indirectEvidenceClaims?: number;
      insufficientEvidenceClaims?: number;
      guardrailAudit?: SynthesisGuardrailAudit | null;
    };
  };
}

const HIGH_HIERARCHY_DESIGNS = new Set<StudyDesignCategory>([
  'clinical_guideline',
  'systematic_review',
  'randomized_controlled_trial',
]);

const LOW_HIERARCHY_DESIGNS = new Set<StudyDesignCategory>([
  'case_report',
  'protocol',
  'preprint',
]);

function createHumanReviewTemplate(): HumanReviewCriterion[] {
  return [
    {
      criterion: 'relevancia_clinica_real',
      label: 'Relevancia real de los estudios recuperados',
      status: 'pending_human_review',
      guidance:
        'Comprobar si los artículos en Top-5 responden directamente a la pregunta PICO de fisioterapia.',
      reviewerScore1to5: null,
      reviewerNotes: null,
    },
    {
      criterion: 'cobertura_estudios_pivotales',
      label: 'Cobertura de evidencia clave',
      status: 'pending_human_review',
      guidance:
        'Valorar si faltan revisiones sistemáticas o guías clínicas de referencia en el área.',
      reviewerScore1to5: null,
      reviewerNotes: null,
    },
    {
      criterion: 'fidelidad_semantica_afirmaciones',
      label: 'Fidelidad semántica afirmación ↔ estudio',
      status: 'pending_human_review',
      guidance:
        'Leer el abstract de cada cita [N] y confirmar que sostiene literalmente la afirmación clínica.',
      reviewerScore1to5: null,
      reviewerNotes: null,
    },
    {
      criterion: 'significacion_vs_relevancia_clinica',
      label: 'Distinción significación estadística vs. relevancia clínica',
      status: 'pending_human_review',
      guidance:
        'Verificar si la síntesis distingue p-valores de tamaño del efecto, MCID y aplicabilidad.',
      reviewerScore1to5: null,
      reviewerNotes: null,
    },
    {
      criterion: 'no_extrapolacion_poblacional',
      label: 'Ausencia de extrapolación poblacional indebida',
      status: 'pending_human_review',
      guidance:
        'Confirmar que no se extrapolan datos de sanos/deportistas/agudos a otra población sin advertirlo.',
      reviewerScore1to5: null,
      reviewerNotes: null,
    },
    {
      criterion: 'utilidad_clinica_fisioterapia',
      label: 'Utilidad clínica práctica',
      status: 'pending_human_review',
      guidance:
        'Valorar si el resumen orienta la toma de decisiones clínicas sin sobreafirmar certeza.',
      reviewerScore1to5: null,
      reviewerNotes: null,
    },
  ];
}

function computeTop5LexicalRelevancePct(
  top5: NormalizedStudy[],
  expectedKeywords: string[]
): number {
  if (top5.length === 0 || expectedKeywords.length === 0) return 0;

  let relevantCount = 0;
  for (const study of top5) {
    const haystack = `${study.title} ${study.abstract ?? ''}`.toLowerCase();
    const matchedGroups = expectedKeywords.filter((kw) => {
      const tokens = kw.toLowerCase().split(/\s+/).filter(Boolean);
      return tokens.every((t) => haystack.includes(t));
    });
    if (matchedGroups.length >= Math.min(2, expectedKeywords.length)) {
      relevantCount++;
    }
  }

  return Math.round((relevantCount / top5.length) * 100);
}

export function evaluateValidationCase(
  questionItem: ClinicalBenchmarkQuestion,
  searchPayload: SearchResponsePayload,
  synthesisPayload: SynthesisResponsePayload | null,
  synthesisError?: string
): ValidationCaseReport {
  const studies = searchPayload.studies;
  const top5 = studies.slice(0, 5);
  const top10 = studies.slice(0, 10);

  const designDistributionTop10: Partial<Record<StudyDesignCategory, number>> =
    {};
  let top10HighHierarchyCount = 0;
  let top10LowHierarchyCount = 0;

  for (const study of top10) {
    const d = study.evaluation.studyDesign;
    designDistributionTop10[d] = (designDistributionTop10[d] ?? 0) + 1;
    if (HIGH_HIERARCHY_DESIGNS.has(d)) top10HighHierarchyCount++;
    if (LOW_HIERARCHY_DESIGNS.has(d)) top10LowHierarchyCount++;
  }

  const withPmidOrDoi = studies.filter(
    (s) => Boolean(s.pmid || s.doi)
  ).length;
  const studiesWithPmidOrDoiPct =
    studies.length > 0 ? Math.round((withPmidOrDoi / studies.length) * 100) : 0;

  const retrievedIds = new Set(studies.map((s) => s.id));
  const unverifiedClaimStudyIds: string[] = [];

  if (synthesisPayload) {
    for (const claim of synthesisPayload.claims) {
      for (const id of [
        ...claim.supporting_study_ids,
        ...claim.contradicting_study_ids,
      ]) {
        if (!retrievedIds.has(id) && !unverifiedClaimStudyIds.includes(id)) {
          unverifiedClaimStudyIds.push(id);
        }
      }
    }
  }

  const audit = synthesisPayload?.metadata.guardrailAudit;
  const zeroGuardrailFabrications = audit
    ? audit.removedInvalidStudyIds === 0 &&
      audit.removedFabricatedIdentifiers === 0 &&
      audit.removedOutOfRangeCitations === 0 &&
      audit.droppedOrphanClaims === 0
    : true;

  const hasAllFourClinicalBlocks = Boolean(
    synthesisPayload &&
      synthesisPayload.clinical_synthesis.what_we_know.trim() &&
      synthesisPayload.clinical_synthesis.what_we_do_not_know.trim() &&
      synthesisPayload.clinical_synthesis.contradictory_results.trim() &&
      synthesisPayload.clinical_synthesis.statistical_vs_clinical_relevance.trim()
  );

  const uncertaintyRecognizedInAllClaims = Boolean(
    synthesisPayload &&
      synthesisPayload.claims.every(
        (c) => c.confidence_or_uncertainty.trim().length >= 5
      )
  );

  const scopeAccuratelyMarkedAbstractOnly = Boolean(
    synthesisPayload &&
      synthesisPayload.metadata.fullTextCount === 0 &&
      synthesisPayload.claims.every((c) => c.source_location === 'abstract')
  );

  const sourcesSucceeded = searchPayload.audit.sources
    .filter((s) => s.status === 'success')
    .map((s) => s.source);
  const sourcesFailed = searchPayload.audit.sources
    .filter((s) => s.status === 'error')
    .map((s) => `${s.source}: ${s.errorMessage ?? 'error'}`);

  const detectedLimitations: string[] = [];
  if (sourcesFailed.length > 0) {
    detectedLimitations.push(
      `Fallo parcial de fuentes: ${sourcesFailed.join('; ')}`
    );
  }
  if (searchPayload.strategy.relaxedFallbackApplied) {
    detectedLimitations.push(
      'Se aplicó relajación automática tras 0 coincidencias en la consulta booleana estricta.'
    );
  }
  if (studies.length === 0) {
    detectedLimitations.push('No se recuperaron estudios.');
  }
  if (top10HighHierarchyCount === 0 && studies.length > 0) {
    detectedLimitations.push(
      'No aparecieron guías clínicas, revisiones sistemáticas ni ECAs en el Top-10.'
    );
  }
  if (top10LowHierarchyCount > 0) {
    detectedLimitations.push(
      `El Top-10 incluye ${top10LowHierarchyCount} estudios de baja jerarquía o protocolos (case_report/protocol/preprint).`
    );
  }
  if (synthesisPayload && synthesisPayload.metadata.fullTextCount === 0) {
    detectedLimitations.push(
      'Síntesis basada exclusivamente en abstracts (sin texto completo leído).'
    );
  }
  if (
    synthesisPayload &&
    (synthesisPayload.metadata.excludedProtocolsCount ?? 0) > 0
  ) {
    detectedLimitations.push(
      `Se excluyeron ${synthesisPayload.metadata.excludedProtocolsCount} protocolos sin resultados clínicos.`
    );
  }
  if (synthesisError) {
    detectedLimitations.push(`Error en síntesis: ${synthesisError}`);
  }

  return {
    questionId: questionItem.id,
    area: questionItem.area,
    originalQuestion: questionItem.question,
    searchStrategy: {
      correctedOriginal: searchPayload.strategy.correctedOriginal,
      englishQuery: searchPayload.strategy.englishQuery,
      queryBuilderMode: searchPayload.strategy.queryBuilderMode,
      relaxedFallbackApplied: searchPayload.strategy.relaxedFallbackApplied,
      meshTerms: searchPayload.strategy.meshTerms,
      pubmedQuery: searchPayload.strategy.pubmedQuery,
      europePmcQuery: searchPayload.strategy.europePmcQuery,
      openAlexQuery: searchPayload.strategy.openAlexQuery,
    },
    sourcesConsulted: searchPayload.audit.sources,
    deduplication: searchPayload.audit.deduplication,
    retrievedStudiesSummary: studies.slice(0, 10).map((s, idx) => ({
      rank: idx + 1,
      id: s.id,
      title: s.title,
      year: s.year,
      design: s.evaluation.studyDesign,
      sources: s.sources,
      pmid: s.pmid,
      doi: s.doi,
      availability: s.availabilityLabel,
      consultationScope: s.consultationScope,
    })),
    selectedStudiesForSynthesis: (synthesisPayload?.study_citations ?? []).map(
      (c) => ({
        citationNumber: c.citationNumber,
        studyId: c.studyId,
        title: c.title,
        consultationScope: c.consultationScope,
      })
    ),
    synthesisResponse: synthesisPayload?.clinical_synthesis ?? null,
    claimReferences: (synthesisPayload?.claims ?? []).map((c) => ({
      claimId: c.claim_id,
      claimText: c.claim_text,
      relationship: c.evidence_relationship,
      sourceLocation: c.source_location,
      supportingStudies: c.supporting_study_ids,
      contradictingStudies: c.contradicting_study_ids,
      confidenceOrUncertainty: c.confidence_or_uncertainty,
    })),
    detectedLimitations,
    automatedChecks: {
      disclaimer:
        'Las comprobaciones automáticas miden cobertura, integridad referencial y formato; NO constituyen una validación clínica definitiva y requieren revisión humana.',
      sourcesSucceeded,
      sourcesFailed,
      totalStudiesRetrieved: studies.length,
      studiesWithAbstract: studies.filter((s) => s.hasAbstract).length,
      studiesWithPmidOrDoiPct,
      top5LexicalRelevancePct: computeTop5LexicalRelevancePct(
        top5,
        questionItem.expectedKeywords
      ),
      top10HighHierarchyCount,
      top10LowHierarchyCount,
      designDistributionTop10,
      synthesisSucceeded: Boolean(synthesisPayload),
      ...(synthesisError ? { synthesisError } : {}),
      studiesSelectedForSynthesisCount:
        synthesisPayload?.metadata.studiesAnalyzedCount ?? 0,
      claimsCount: synthesisPayload?.claims.length ?? 0,
      allClaimsLinkedToExistingStudies: unverifiedClaimStudyIds.length === 0,
      unverifiedClaimStudyIds,
      zeroGuardrailFabrications,
      hasAllFourClinicalBlocks,
      uncertaintyRecognizedInAllClaims,
      scopeAccuratelyMarkedAbstractOnly,
    },
    humanClinicalReview: createHumanReviewTemplate(),
  };
}
