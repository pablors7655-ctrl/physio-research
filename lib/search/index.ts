import {
  observeOpenAlexOnlyFilter,
  type OpenAlexFilterObservation,
  type OpenAlexPassStage,
} from '@/lib/beta/telemetry';
import { normalizeStudies } from '@/lib/retrieval';
import { deduplicateRecords } from '@/lib/search/deduplicate';
import { searchEuropePmc } from '@/lib/search/europe-pmc';
import { prepareClinicalSearchStrategy } from '@/lib/search/gemini-translator';
import { searchOpenAlex } from '@/lib/search/openalex';
import { searchPubMed } from '@/lib/search/pubmed';
import {
  assessRetrievalQuality,
  buildControlledRepairStrategy,
  buildQueriesFromConcepts,
} from '@/lib/search/query-repair';
import {
  filterIrrelevantOpenAlexOnlyStudies,
  rankRetrievedStudies,
} from '@/lib/search/ranking';
import type {
  ClinicalSearchStrategy,
  NormalizedStudy,
  RawRetrievedRecord,
  SearchFilters,
  SearchResponsePayload,
  SourceAuditEntry,
} from '@/lib/types';

export { buildClinicalSearchStrategy } from '@/lib/search/strategy';
export { deduplicateRecords } from '@/lib/search/deduplicate';
export { prepareClinicalSearchStrategy } from '@/lib/search/gemini-translator';
export {
  evaluateOpenAlexOnlyRelevance,
  filterIrrelevantOpenAlexOnlyStudies,
  matchesBroadCompatiblePopulation,
  rankRetrievedStudies,
} from '@/lib/search/ranking';
export {
  assessRetrievalQuality,
  buildControlledRepairStrategy,
  repairTranslatedConcepts,
  validateEnglishSearchTerms,
} from '@/lib/search/query-repair';

const SOURCE_LABELS = {
  pubmed: 'PubMed (NCBI E-utilities)',
  europe_pmc: 'Europe PMC',
  openalex: 'OpenAlex',
} as const;

interface ParallelFetchResult {
  rawRecords: RawRetrievedRecord[];
  sourceAudits: SourceAuditEntry[];
}

async function fetchSourcesInParallel(
  pubmedQuery: string,
  europePmcQuery: string,
  openAlexQuery: string,
  filters: SearchFilters,
  maxPerSource: number,
  options?: {
    usedRepairFallback?: boolean;
    strictPubmedQuery?: string;
    strictEuropeQuery?: string;
    signal?: AbortSignal;
  }
): Promise<ParallelFetchResult> {
  const pubmedStart = Date.now();
  const europeStart = Date.now();
  const openAlexStart = Date.now();

  const [pubmedSettled, europeSettled, openAlexSettled] =
    await Promise.allSettled([
      searchPubMed(pubmedQuery, maxPerSource).then((res) => ({
        res,
        durationMs: Date.now() - pubmedStart,
      })),
      searchEuropePmc(europePmcQuery, Math.min(maxPerSource, 10)).then(
        (res) => ({
          res,
          durationMs: Date.now() - europeStart,
        })
      ),
      searchOpenAlex(openAlexQuery, filters, Math.min(maxPerSource, 10), {
        signal: options?.signal,
      }).then((res) => ({
        res,
        durationMs: Date.now() - openAlexStart,
      })),
    ]);

  const rawRecords: RawRetrievedRecord[] = [];
  const sourceAudits: SourceAuditEntry[] = [];

  if (pubmedSettled.status === 'fulfilled') {
    const { res, durationMs } = pubmedSettled.value;
    rawRecords.push(...res.records);
    sourceAudits.push({
      source: 'pubmed',
      sourceLabel: SOURCE_LABELS.pubmed,
      status: 'success',
      queryExecuted: pubmedQuery,
      translatedQuery: res.translatedQuery,
      ...(options?.usedRepairFallback
        ? {
            usedRelaxedFallback: true,
            strictQueryZeroHits: options.strictPubmedQuery,
          }
        : {}),
      totalFound: res.totalFound,
      fetchedCount: res.records.length,
      durationMs,
    });
  } else {
    sourceAudits.push({
      source: 'pubmed',
      sourceLabel: SOURCE_LABELS.pubmed,
      status: 'error',
      queryExecuted: pubmedQuery,
      totalFound: 0,
      fetchedCount: 0,
      durationMs: Date.now() - pubmedStart,
      errorMessage:
        pubmedSettled.reason instanceof Error
          ? pubmedSettled.reason.message
          : 'Error al consultar PubMed E-utilities',
    });
  }

  if (europeSettled.status === 'fulfilled') {
    const { res, durationMs } = europeSettled.value;
    rawRecords.push(...res.records);
    sourceAudits.push({
      source: 'europe_pmc',
      sourceLabel: SOURCE_LABELS.europe_pmc,
      status: 'success',
      queryExecuted: europePmcQuery,
      ...(options?.usedRepairFallback
        ? {
            usedRelaxedFallback: true,
            strictQueryZeroHits: options.strictEuropeQuery,
          }
        : {}),
      totalFound: res.totalFound,
      fetchedCount: res.records.length,
      durationMs,
    });
  } else {
    sourceAudits.push({
      source: 'europe_pmc',
      sourceLabel: SOURCE_LABELS.europe_pmc,
      status: 'error',
      queryExecuted: europePmcQuery,
      totalFound: 0,
      fetchedCount: 0,
      durationMs: Date.now() - europeStart,
      errorMessage:
        europeSettled.reason instanceof Error
          ? europeSettled.reason.message
          : 'Error al consultar Europe PMC',
    });
  }

  if (openAlexSettled.status === 'fulfilled') {
    const { res, durationMs } = openAlexSettled.value;
    rawRecords.push(...res.records);
    sourceAudits.push({
      source: 'openalex',
      sourceLabel: SOURCE_LABELS.openalex,
      status: 'success',
      queryExecuted: openAlexQuery,
      totalFound: res.totalFound,
      fetchedCount: res.records.length,
      durationMs,
    });
  } else {
    sourceAudits.push({
      source: 'openalex',
      sourceLabel: SOURCE_LABELS.openalex,
      status: 'error',
      queryExecuted: openAlexQuery,
      totalFound: 0,
      fetchedCount: 0,
      durationMs: Date.now() - openAlexStart,
      errorMessage:
        openAlexSettled.reason instanceof Error
          ? openAlexSettled.reason.message
          : 'Error al consultar OpenAlex',
    });
  }

  return { rawRecords, sourceAudits };
}

function finalizeStudies(
  rawRecords: RawRetrievedRecord[],
  filters: SearchFilters,
  strategy: ClinicalSearchStrategy,
  observer?: {
    passStage: OpenAlexPassStage;
    onObserved: (observation: OpenAlexFilterObservation) => void;
  }
) {
  const { records: mergedRecords, audit: deduplicationAudit } =
    deduplicateRecords(rawRecords);
  let studies = normalizeStudies(mergedRecords);

  if (filters.openAccessOnly) {
    studies = studies.filter(
      (s) => s.openAccess.isOpenAccess || s.openAccess.pmcOpenAccess
    );
  }

  if (observer) {
    observer.onObserved(
      observeOpenAlexOnlyFilter(studies, strategy, observer.passStage)
    );
  }

  studies = filterIrrelevantOpenAlexOnlyStudies(studies, strategy);
  studies = rankRetrievedStudies(studies, strategy);
  return { studies, deduplicationAudit };
}

function countHighQualityStudies(studies: NormalizedStudy[]): number {
  return studies.slice(0, 10).filter((s) =>
    s.evaluation.studyDesign === 'clinical_guideline' ||
    s.evaluation.studyDesign === 'systematic_review' ||
    s.evaluation.studyDesign === 'randomized_controlled_trial'
  ).length;
}

export async function executeClinicalSearch(
  question: string,
  filters: SearchFilters,
  maxPerSource = 15,
  options?: {
    signal?: AbortSignal;
    onOpenAlexFilterObserved?: (observation: OpenAlexFilterObservation) => void;
  }
): Promise<SearchResponsePayload> {
  const strategy = await prepareClinicalSearchStrategy(question, filters);
  const executedAt = new Date().toISOString();

  const openAlexQuery =
    strategy.openAlexQuery?.trim() ||
    buildQueriesFromConcepts(strategy.concepts, filters, strategy.originalQuestion)
      .openAlexQuery ||
    strategy.originalQuestion;
  strategy.openAlexQuery = openAlexQuery;

  // Paso 8: Búsqueda inicial en paralelo
  const initialFetch = await fetchSourcesInParallel(
    strategy.pubmedQuery,
    strategy.europePmcQuery,
    openAlexQuery,
    filters,
    maxPerSource,
    { signal: options?.signal }
  );

  let rawRecords = [...initialFetch.rawRecords];
  let sourceAudits = [...initialFetch.sourceAudits];

  let { studies, deduplicationAudit } = finalizeStudies(
    rawRecords,
    filters,
    strategy,
    options?.onOpenAlexFilterObserved
      ? {
          passStage: 'initial',
          onObserved: options.onOpenAlexFilterObserved,
        }
      : undefined
  );

  // Paso 9: Evaluación de suficiencia y pertinencia post-recuperación
  const initialAssessment = assessRetrievalQuality(
    studies,
    strategy,
    sourceAudits
  );

  if (!strategy.repairAudit) {
    strategy.repairAudit = {
      translationStatus:
        strategy.queryBuilderMode === 'gemini_clinical_translator'
          ? 'gemini_success'
          : 'lexicon_fallback_clean',
      linguisticValidation: {
        isValidEnglishQuery: true,
        hasSpanishLeakage: false,
        flaggedSpanishTokens: [],
        preservedAcronymsOrProperNames: [],
        warnings: [],
      },
      repaired: false,
      steps: [],
      finalConfidence: 'moderate',
    };
  }

  // Paso 10–12: Reparación progresiva y controlada conservando especificidad PICO
  if (initialAssessment.needsRepair && strategy.concepts.length > 0) {
    const stepNum = strategy.repairAudit.steps.length + 1;
    const repair = buildControlledRepairStrategy(
      strategy,
      filters,
      initialAssessment.reason ?? 'Recuperación inicial insuficiente o con baja pertinencia.',
      stepNum
    );

    const isDifferentQuery =
      repair.pubmedQuery !== strategy.pubmedQuery ||
      repair.europePmcQuery !== strategy.europePmcQuery;

    if (isDifferentQuery) {
      const strictPubmedQuery = strategy.pubmedQuery;
      const strictEuropeQuery = strategy.europePmcQuery;

      const repairedFetch = await fetchSourcesInParallel(
        repair.pubmedQuery,
        repair.europePmcQuery,
        repair.openAlexQuery || openAlexQuery,
        filters,
        maxPerSource,
        {
          usedRepairFallback: true,
          strictPubmedQuery,
          strictEuropeQuery,
          signal: options?.signal,
        }
      );

      const repairedFinalized = finalizeStudies(
        repairedFetch.rawRecords,
        filters,
        strategy,
        options?.onOpenAlexFilterObserved
          ? {
              passStage: 'repair',
              onObserved: options.onOpenAlexFilterObserved,
            }
          : undefined
      );
      const repairedAssessment = assessRetrievalQuality(
        repairedFinalized.studies,
        strategy,
        repairedFetch.sourceAudits
      );

      repair.step.hitsBefore = studies.length;
      repair.step.hitsAfter = repairedFinalized.studies.length;

      const improvedRelevance =
        repairedAssessment.top5RelevantRatio > initialAssessment.top5RelevantRatio ||
        (repairedAssessment.top5RelevantRatio === initialAssessment.top5RelevantRatio &&
          (repairedFinalized.studies.length > studies.length ||
            countHighQualityStudies(repairedFinalized.studies) >=
              countHighQualityStudies(studies)));

      if (improvedRelevance || studies.length === 0) {
        // Si la búsqueda inicial tenía resultados relevantes puntuales y queremos no perderlos
        // salvo cuando la inicial era ruido (>5000 hits con <40% relevancia)
        const shouldMergeInitial =
          studies.length > 0 && initialAssessment.top5RelevantRatio >= 0.4;

        if (shouldMergeInitial) {
          rawRecords = [...initialFetch.rawRecords, ...repairedFetch.rawRecords];
          const merged = finalizeStudies(
            rawRecords,
            filters,
            strategy,
            options?.onOpenAlexFilterObserved
              ? {
                  passStage: 'merged',
                  onObserved: options.onOpenAlexFilterObserved,
                }
              : undefined
          );
          studies = merged.studies;
          deduplicationAudit = merged.deduplicationAudit;
        } else {
          studies = repairedFinalized.studies;
          deduplicationAudit = repairedFinalized.deduplicationAudit;
        }

        sourceAudits = repairedFetch.sourceAudits;
        strategy.relaxedFallbackApplied = true;
        strategy.pubmedRelaxedQuery = repair.pubmedQuery;
        strategy.europePmcRelaxedQuery = repair.europePmcQuery;
        strategy.repairAudit.repaired = true;
        strategy.repairAudit.steps.push(repair.step);
      } else {
        // Registrar intento de reparación aunque se conservaran los resultados iniciales
        strategy.repairAudit.steps.push({
          ...repair.step,
          action: `${repair.step.action} (Se conservaron los resultados iniciales al no mejorar la pertinencia Top-5).`,
        });
      }
    }
  }

  const finalAssessment = assessRetrievalQuality(studies, strategy, sourceAudits);
  if (
    finalAssessment.overBroadRisk ||
    !strategy.repairAudit.linguisticValidation.isValidEnglishQuery
  ) {
    strategy.repairAudit.finalConfidence = 'limited';
    if (!strategy.repairAudit.limitationNotice) {
      strategy.repairAudit.limitationNotice =
        'La recuperación automática presenta baja especificidad léxica o términos sin equivalencia exacta; revisa los estudios manualmente antes de extraer conclusiones.';
    }
  } else if (finalAssessment.top5RelevantRatio >= 0.8) {
    strategy.repairAudit.finalConfidence = 'high';
  } else {
    strategy.repairAudit.finalConfidence = 'moderate';
  }

  const failedSources = sourceAudits.filter((s) => s.status === 'error');
  if (failedSources.length > 0 && studies.length === 0) {
    strategy.repairAudit.finalConfidence = 'limited';
    strategy.repairAudit.limitationNotice = `Error técnico en fuentes científicas (${failedSources.map((s) => s.sourceLabel).join(', ')}). La ausencia de resultados recuperados se debe a un fallo de red/API y no demuestra ausencia de evidencia científica.`;
  } else if (failedSources.length > 0 && !strategy.repairAudit.limitationNotice) {
    strategy.repairAudit.limitationNotice = `Fuente con error técnico (${failedSources.map((s) => s.sourceLabel).join(', ')}); su falta de registros no equivale a ausencia de evidencia científica y las demás bases siguen activas.`;
  }

  return {
    strategy,
    audit: {
      executedAt,
      sources: sourceAudits,
      deduplication: deduplicationAudit,
    },
    studies,
  };
}
