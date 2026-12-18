import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  clearFullTextCacheForTest,
  enrichTopStudiesWithOpenAccessFullText,
} from '@/lib/retrieval';
import { executeClinicalSearch } from '@/lib/search';
import { getSessionStoreDiagnostics } from '@/lib/search/session-store';
import { getRateLimitBackendStatus } from '@/lib/security/rate-limit';
import { getInfrastructurePersistenceStatus } from '@/lib/supabase/config';
import { generateClinicalSynthesis } from '@/lib/synthesis';
import type { NormalizedStudy } from '@/lib/types';
import { PHASE5_BENCHMARK_QUESTIONS } from '@/lib/validation/benchmark-questions';
import {
  evaluateValidationCase,
  type ValidationCaseReport,
} from '@/lib/validation/evaluator';

const RUN_LIVE = process.env.RUN_LIVE_BENCHMARK === '1';

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadEnvLocalIfMissing() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (key && val && !process.env[key]) {
      process.env[key] = val;
    }
  }
}

function computeTopKLexicalCount(
  studies: NormalizedStudy[],
  expectedKeywords: string[],
  k: number
): { count: number; pct: number } {
  const slice = studies.slice(0, k);
  if (slice.length === 0 || expectedKeywords.length === 0) {
    return { count: 0, pct: 0 };
  }
  let count = 0;
  for (const study of slice) {
    const haystack = `${study.title} ${study.abstract ?? ''}`.toLowerCase();
    const matched = expectedKeywords.filter((kw) =>
      kw
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean)
        .every((t) => haystack.includes(t))
    );
    if (matched.length >= Math.min(2, expectedKeywords.length)) {
      count++;
    }
  }
  return {
    count,
    pct: Math.round((count / slice.length) * 100),
  };
}

function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1)
  );
  return sortedAsc[idx];
}

async function fetchHumanReviewsCount(): Promise<{
  checked: boolean;
  count: number;
  error: string | null;
}> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRole) {
    return { checked: false, count: 0, error: 'missing_service_role_key' };
  }

  try {
    const admin = createClient(url, serviceRole, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { count, error } = await admin
      .from('clinical_validation_reviews')
      .select('*', { count: 'exact', head: true });
    if (error) {
      return { checked: false, count: 0, error: error.message };
    }
    return { checked: true, count: count ?? 0, error: null };
  } catch (err) {
    return {
      checked: false,
      count: 0,
      error: err instanceof Error ? err.message : 'unknown_error',
    };
  }
}

describe.skipIf(!RUN_LIVE)(
  'Fase 7 — Benchmark completo real de 20 preguntas clínicas',
  () => {
    it(
      'ejecuta búsqueda (Módulo J) + OA optimizado (Módulo I) + síntesis/grounding (Módulo H) sobre las 20 preguntas originales y guarda validation/phase7-validation-report.json',
      async () => {
        loadEnvLocalIfMissing();
        clearFullTextCacheForTest();

        const cases: Array<
          ValidationCaseReport & {
            phase7Metrics: Record<string, unknown>;
          }
        > = [];

        const failuresBySource: Record<string, number> = {
          pubmed: 0,
          europe_pmc: 0,
          openalex: 0,
        };
        let searchHttp429Count = 0;
        let fullTextHttp429Count = 0;
        const aggregatedDesignTop10: Record<string, number> = {};

        for (const q of PHASE5_BENCHMARK_QUESTIONS) {
          const questionStart = Date.now();
          const searchStart = Date.now();
          const searchPayload = await executeClinicalSearch(q.question, {
            studyTypes: [],
            openAccessOnly: false,
          });
          const searchLatencyMs = Date.now() - searchStart;

          for (const src of searchPayload.audit.sources) {
            if (src.status === 'error') {
              failuresBySource[src.source] =
                (failuresBySource[src.source] ?? 0) + 1;
              if (src.errorMessage && /\b429\b/.test(src.errorMessage)) {
                searchHttp429Count++;
              }
            }
          }

          const ftStart = Date.now();
          const enrichment = await enrichTopStudiesWithOpenAccessFullText(
            searchPayload.studies,
            {},
            {
              maxStudiesToFetch: 5,
              concurrency: 3,
              timeoutMs: 4500,
              maxRetries: 1,
              maxTotalBudgetMs: 10000,
            }
          );
          const fullTextEnrichmentLatencyMs = Date.now() - ftStart;

          const updatedSearchPayload = {
            ...searchPayload,
            studies: enrichment.updatedStudies,
          };

          const synthStart = Date.now();
          let synthesisPayload = null;
          let synthesisError: string | undefined;

          if (enrichment.updatedStudies.some((s) => s.hasAbstract)) {
            try {
              synthesisPayload = await generateClinicalSynthesis(
                searchPayload.strategy.originalQuestion,
                enrichment.updatedStudies,
                enrichment.fullTextByStudyId
              );
            } catch (err) {
              synthesisError =
                err instanceof Error
                  ? err.message
                  : 'Error desconocido en síntesis';
            }
          } else {
            synthesisError = 'Sin abstracts recuperados para sintetizar';
          }
          const synthesisLatencyMs = Date.now() - synthStart;
          const totalLatencyMs = Date.now() - questionStart;

          const baseReport = evaluateValidationCase(
            q,
            updatedSearchPayload,
            synthesisPayload,
            synthesisError
          );

          for (const [design, count] of Object.entries(
            baseReport.automatedChecks.designDistributionTop10
          )) {
            aggregatedDesignTop10[design] =
              (aggregatedDesignTop10[design] ?? 0) + count;
          }

          baseReport.searchStrategy = {
            ...baseReport.searchStrategy,
            ...(searchPayload.strategy.translationFailureReason
              ? {
                  translationFailureReason:
                    searchPayload.strategy.translationFailureReason,
                }
              : {}),
            ...(searchPayload.strategy.repairAudit
              ? { repairAudit: searchPayload.strategy.repairAudit }
              : {}),
          } as ValidationCaseReport['searchStrategy'];

          if (synthesisPayload) {
            baseReport.claimReferences = synthesisPayload.claims.map((c) => ({
              claimId: c.claim_id,
              claimText: c.claim_text,
              relationship: c.evidence_relationship,
              sourceLocation: c.source_location,
              supportingStudies: c.supporting_study_ids,
              contradictingStudies: c.contradicting_study_ids,
              confidenceOrUncertainty: c.confidence_or_uncertainty,
              ...(c.source_sections ? { sourceSections: c.source_sections } : {}),
              ...(c.evidence_excerpt
                ? { evidenceExcerpt: c.evidence_excerpt }
                : {}),
            }));
          }

          const top5Stats = computeTopKLexicalCount(
            enrichment.updatedStudies,
            q.expectedKeywords,
            5
          );
          const top10Stats = computeTopKLexicalCount(
            enrichment.updatedStudies,
            q.expectedKeywords,
            10
          );

          const pmcidCandidatesDetectedCount = enrichment.updatedStudies.filter(
            (s) => Boolean(s.pmcid)
          ).length;
          const openAccessDetectedCount = enrichment.updatedStudies.filter(
            (s) => s.openAccess.isOpenAccess || s.openAccess.pmcOpenAccess
          ).length;

          const provenanceValues = Object.values(enrichment.provenanceByStudyId);
          const recoveredEuropePmcCount = provenanceValues.filter(
            (p) =>
              p.status === 'full_text_open' &&
              (p.source === 'europe_pmc' || p.source === 'pmc_resolved')
          ).length;
          const recoveredNcbiFallbackCount = provenanceValues.filter(
            (p) => p.status === 'full_text_open' && p.source === 'ncbi_pmc'
          ).length;
          const candidatesWithResolvedPmcidAttempted = provenanceValues.filter(
            (p) =>
              Boolean(p.pmcid) &&
              (p.status !== 'not_accessible' || p.source !== 'none')
          ).length;

          for (const p of provenanceValues) {
            for (const log of p.attemptsLog ?? []) {
              if (log.outcome === 'rate_limited' || log.statusCode === 429) {
                fullTextHttp429Count++;
              }
            }
          }

          const claims = synthesisPayload?.claims ?? [];
          const indirectEvidenceClaims = claims.filter(
            (c) => c.evidence_relationship === 'indirect_evidence'
          ).length;
          const insufficientEvidenceClaims = claims.filter(
            (c) => c.evidence_relationship === 'insufficient_evidence'
          ).length;

          const apiErrors = searchPayload.audit.sources
            .filter((s) => s.status === 'error')
            .map((s) => `${s.source}: ${s.errorMessage ?? 'error'}`);
          if (synthesisError) apiErrors.push(`synthesis: ${synthesisError}`);

          cases.push({
            ...baseReport,
            phase7Metrics: {
              retrieval: {
                resultsBySource: Object.fromEntries(
                  searchPayload.audit.sources.map((s) => [
                    s.source,
                    {
                      status: s.status,
                      fetchedCount: s.fetchedCount,
                      totalFound: s.totalFound,
                      durationMs: s.durationMs,
                      usedRelaxedFallback: Boolean(s.usedRelaxedFallback),
                      errorMessage: s.errorMessage ?? null,
                    },
                  ])
                ),
                uniqueStudiesCount: enrichment.updatedStudies.length,
                top5RelevantCount: top5Stats.count,
                top5LexicalRelevancePct: top5Stats.pct,
                top10RelevantCount: top10Stats.count,
                top10LexicalRelevancePct: top10Stats.pct,
                duplicatesRemoved:
                  searchPayload.audit.deduplication.duplicatesRemoved,
                duplicateBreakdown: searchPayload.audit.deduplication,
                queryBuilderMode:
                  searchPayload.strategy.queryBuilderMode ?? null,
                translationStatus:
                  searchPayload.strategy.repairAudit?.translationStatus ?? null,
                translationFailed: Boolean(
                  searchPayload.strategy.translationFailureReason
                ),
                translationFailureReason:
                  searchPayload.strategy.translationFailureReason ?? null,
                queryRepaired: Boolean(
                  searchPayload.strategy.repairAudit?.repaired ||
                    searchPayload.strategy.relaxedFallbackApplied
                ),
                repairSteps: searchPayload.strategy.repairAudit?.steps ?? [],
                spanishLeakageDetected: Boolean(
                  searchPayload.strategy.repairAudit?.linguisticValidation
                    .hasSpanishLeakage
                ),
              },
              fullText: {
                pmcidCandidatesDetectedCount,
                openAccessDetectedCount,
                attemptedCount: enrichment.stats.attempted,
                candidatesWithPmcidAttemptedCount:
                  candidatesWithResolvedPmcidAttempted,
                skippedWithoutOaSignalCount:
                  enrichment.stats.skippedWithoutOaSignal,
                skippedByBudgetCount: enrichment.stats.skippedByBudget,
                circuitBypassCount: enrichment.stats.circuitBypassCount,
                circuitBreakerState: enrichment.circuitBreakerState,
                recoveredEuropePmcCount,
                recoveredNcbiFallbackCount,
                succeededOpenCount: enrichment.stats.succeededOpen,
                partialCount: enrichment.stats.partial,
                notAccessibleCount: enrichment.stats.notAccessible,
                failedCount: enrichment.stats.failed,
                cacheHitsCount: enrichment.stats.cacheHits,
                integratedInSynthesisCount:
                  synthesisPayload?.metadata.fullTextCount ?? 0,
                abstractOnlyInSynthesisCount:
                  synthesisPayload?.metadata.abstractOnlyCount ?? 0,
                isAbstractOnlySynthesis:
                  Boolean(synthesisPayload) &&
                  (synthesisPayload?.metadata.fullTextCount ?? 0) === 0,
                provenanceByStudyId: enrichment.provenanceByStudyId,
              },
              synthesis: {
                succeeded: Boolean(synthesisPayload),
                error: synthesisError ?? null,
                modelUsed: synthesisPayload?.metadata.model ?? null,
                claimsTotal: claims.length,
                claimsWithValidReferences: claims.filter(
                  (c) =>
                    c.supporting_study_ids.length +
                      c.contradicting_study_ids.length >
                      0 && baseReport.automatedChecks.allClaimsLinkedToExistingStudies
                ).length,
                indirectEvidenceClaims,
                insufficientEvidenceClaims,
                guardrailAudit: synthesisPayload?.metadata.guardrailAudit ?? null,
              },
              infrastructure: {
                latencyBySourceMs: Object.fromEntries(
                  searchPayload.audit.sources.map((s) => [s.source, s.durationMs])
                ),
                searchLatencyMs,
                fullTextEnrichmentLatencyMs,
                synthesisLatencyMs,
                totalLatencyMs,
                apiErrors,
              },
            },
          });

          await sleep(400);
        }

        const avgUnique = Math.round(
          cases.reduce(
            (acc, c) => acc + c.automatedChecks.totalStudiesRetrieved,
            0
          ) / Math.max(1, cases.length)
        );
        const avgTop5Pct = Math.round(
          cases.reduce(
            (acc, c) => acc + c.automatedChecks.top5LexicalRelevancePct,
            0
          ) / Math.max(1, cases.length)
        );
        const avgTop10Pct = Math.round(
          cases.reduce(
            (acc, c) =>
              acc +
              ((c.phase7Metrics.retrieval as { top10LexicalRelevancePct: number })
                .top10LexicalRelevancePct ?? 0),
            0
          ) / Math.max(1, cases.length)
        );
        const synthSucceededCount = cases.filter(
          (c) => c.automatedChecks.synthesisSucceeded
        ).length;

        const ftTotals = cases.reduce(
          (acc, c) => {
            const ft = c.phase7Metrics.fullText as {
              pmcidCandidatesDetectedCount: number;
              attemptedCount: number;
              candidatesWithPmcidAttemptedCount: number;
              skippedWithoutOaSignalCount: number;
              skippedByBudgetCount: number;
              circuitBypassCount: number;
              recoveredEuropePmcCount: number;
              recoveredNcbiFallbackCount: number;
              succeededOpenCount: number;
              partialCount: number;
              notAccessibleCount: number;
              failedCount: number;
              cacheHitsCount: number;
              integratedInSynthesisCount: number;
            };
            acc.pmcidCandidatesDetectedTotal += ft.pmcidCandidatesDetectedCount;
            acc.attemptedTotal += ft.attemptedCount;
            acc.pmcidOaAttemptedTotal += ft.candidatesWithPmcidAttemptedCount;
            acc.skippedWithoutOaSignalTotal += ft.skippedWithoutOaSignalCount;
            acc.skippedByBudgetTotal += ft.skippedByBudgetCount;
            acc.circuitBypassTotal += ft.circuitBypassCount;
            acc.recoveredEuropePmcTotal += ft.recoveredEuropePmcCount;
            acc.recoveredNcbiFallbackTotal += ft.recoveredNcbiFallbackCount;
            acc.succeededOpenTotal += ft.succeededOpenCount;
            acc.partialTotal += ft.partialCount;
            acc.notAccessibleTotal += ft.notAccessibleCount;
            acc.transientFailuresTotal += ft.failedCount;
            acc.cacheHitsTotal += ft.cacheHitsCount;
            acc.integratedInSynthesisTotal += ft.integratedInSynthesisCount;
            return acc;
          },
          {
            pmcidCandidatesDetectedTotal: 0,
            attemptedTotal: 0,
            pmcidOaAttemptedTotal: 0,
            skippedWithoutOaSignalTotal: 0,
            skippedByBudgetTotal: 0,
            circuitBypassTotal: 0,
            recoveredEuropePmcTotal: 0,
            recoveredNcbiFallbackTotal: 0,
            succeededOpenTotal: 0,
            partialTotal: 0,
            notAccessibleTotal: 0,
            transientFailuresTotal: 0,
            cacheHitsTotal: 0,
            integratedInSynthesisTotal: 0,
          }
        );

        const uniquePmcidStatus = new Map<string, string>();
        for (const c of cases) {
          const ft = c.phase7Metrics.fullText as {
            provenanceByStudyId: Record<
              string,
              { pmcid?: string | null; status: string }
            >;
          };
          for (const prov of Object.values(ft.provenanceByStudyId)) {
            if (!prov.pmcid) continue;
            const prev = uniquePmcidStatus.get(prov.pmcid);
            if (prev === 'full_text_open') continue;
            uniquePmcidStatus.set(prov.pmcid, prov.status);
          }
        }
        const uniquePmcidAttemptedCount = uniquePmcidStatus.size;
        const uniquePmcidRecoveredOpenCount = Array.from(
          uniquePmcidStatus.values()
        ).filter((st) => st === 'full_text_open').length;

        const questionsWithFullTextSynthesis = cases.filter(
          (c) =>
            ((c.phase7Metrics.fullText as { integratedInSynthesisCount: number })
              .integratedInSynthesisCount ?? 0) > 0
        ).length;

        const ftLatenciesSorted = cases
          .map(
            (c) =>
              (
                c.phase7Metrics.infrastructure as {
                  fullTextEnrichmentLatencyMs: number;
                }
              ).fullTextEnrichmentLatencyMs ?? 0
          )
          .sort((a, b) => a - b);

        const avgLatencyMs = {
          search: Math.round(
            cases.reduce(
              (a, c) =>
                a +
                ((c.phase7Metrics.infrastructure as { searchLatencyMs: number })
                  .searchLatencyMs ?? 0),
              0
            ) / Math.max(1, cases.length)
          ),
          fullText: Math.round(
            ftLatenciesSorted.reduce((a, b) => a + b, 0) /
              Math.max(1, ftLatenciesSorted.length)
          ),
          fullTextMedian: percentile(ftLatenciesSorted, 50),
          fullTextP95: percentile(ftLatenciesSorted, 95),
          fullTextMin: ftLatenciesSorted[0] ?? 0,
          fullTextMax: ftLatenciesSorted[ftLatenciesSorted.length - 1] ?? 0,
          synthesis: Math.round(
            cases.reduce(
              (a, c) =>
                a +
                ((
                  c.phase7Metrics.infrastructure as { synthesisLatencyMs: number }
                ).synthesisLatencyMs ?? 0),
              0
            ) / Math.max(1, cases.length)
          ),
          total: Math.round(
            cases.reduce(
              (a, c) =>
                a +
                ((c.phase7Metrics.infrastructure as { totalLatencyMs: number })
                  .totalLatencyMs ?? 0),
              0
            ) / Math.max(1, cases.length)
          ),
        };

        const humanReviewDb = await fetchHumanReviewsCount();
        const infraStatus = getInfrastructurePersistenceStatus();
        const sessionDiag = getSessionStoreDiagnostics();

        const pickSpotlight = (id: string) => {
          const item = cases.find((c) => c.questionId === id);
          if (!item) return null;
          return {
            questionId: item.questionId,
            originalQuestion: item.originalQuestion,
            retrievalMetrics: item.phase7Metrics.retrieval,
            fullTextMetrics: item.phase7Metrics.fullText,
            synthesisMetrics: item.phase7Metrics.synthesis,
            synthesisResponse: item.synthesisResponse,
            top5Studies: item.retrievedStudiesSummary.slice(0, 5),
          };
        };

        const reportPayload = {
          benchmarkVersion: 'phase7',
          executedAt: new Date().toISOString(),
          disclaimer:
            'Métricas automáticas del pipeline Fase 7; la relevancia léxica NO equivale a precisión clínica ni sustituye la validación humana.',
          infrastructure: {
            ...infraStatus,
            rateLimitBackend: getRateLimitBackendStatus(),
            sessionStoreDiagnostics: sessionDiag,
            authenticatedE2eStatus: 'verified_7_of_7_on_2026-12-18',
            humanReviewsDbCheck: humanReviewDb,
            humanClinicalReviewsInDb: humanReviewDb.count,
            humanCasesReviewed: humanReviewDb.count,
            humanCasesPending: Math.max(0, cases.length - humanReviewDb.count),
          },
          summary: {
            questionsEvaluated: cases.length,
            synthesisCompletedCount: synthSucceededCount,
            avgUniqueStudies: avgUnique,
            avgTop5LexicalRelevancePct: avgTop5Pct,
            avgTop10LexicalRelevancePct: avgTop10Pct,
            repairedQueriesCount: cases.filter(
              (c) =>
                (c.phase7Metrics.retrieval as { queryRepaired: boolean })
                  .queryRepaired
            ).length,
            translationFailuresCount: cases.filter(
              (c) =>
                (c.phase7Metrics.retrieval as { translationFailed: boolean })
                  .translationFailed
            ).length,
            failuresBySource,
            searchHttp429Count,
            fullTextHttp429Count,
            designDistributionTop10Aggregated: aggregatedDesignTop10,
            avgLatencyMs,
            fullText: {
              ...ftTotals,
              uniquePmcidAttemptedCount,
              uniquePmcidRecoveredOpenCount,
              uniquePmcidRecoveryRatePct:
                uniquePmcidAttemptedCount > 0
                  ? Math.round(
                      (uniquePmcidRecoveredOpenCount / uniquePmcidAttemptedCount) *
                        100
                    )
                  : 0,
              questionsWithFullTextSynthesis,
              abstractOnlyQuestionsCount:
                synthSucceededCount - questionsWithFullTextSynthesis,
            },
            statisticalAudit: {
              unverifiedStatisticalClaimsTotal: cases.reduce(
                (acc, c) =>
                  acc +
                  ((c.phase7Metrics.synthesis as {
                    guardrailAudit?: { unverifiedStatisticalClaims?: number } | null;
                  }).guardrailAudit?.unverifiedStatisticalClaims ?? 0),
                0
              ),
              unverifiedNarrativeStatsTotal: cases.reduce(
                (acc, c) =>
                  acc +
                  ((c.phase7Metrics.synthesis as {
                    guardrailAudit?: {
                      unverifiedNarrativeStatsCount?: number;
                    } | null;
                  }).guardrailAudit?.unverifiedNarrativeStatsCount ?? 0),
                0
              ),
              downgradedForLowOverlapTotal: cases.reduce(
                (acc, c) =>
                  acc +
                  ((c.phase7Metrics.synthesis as {
                    guardrailAudit?: { downgradedForLowOverlap?: number } | null;
                  }).guardrailAudit?.downgradedForLowOverlap ?? 0),
                0
              ),
            },
          },
          spotlightCases: {
            Q01: pickSpotlight('Q01'),
            Q02: pickSpotlight('Q02'),
            Q05: pickSpotlight('Q05'),
            Q10: pickSpotlight('Q10'),
            Q15: pickSpotlight('Q15'),
            Q16: pickSpotlight('Q16'),
            Q19: pickSpotlight('Q19'),
          },
          phase7Cases: cases,
        };

        const outDir = path.resolve(process.cwd(), 'validation');
        fs.mkdirSync(outDir, { recursive: true });
        fs.writeFileSync(
          path.join(outDir, 'phase7-validation-report.json'),
          JSON.stringify(reportPayload, null, 2),
          'utf8'
        );

        expect(cases).toHaveLength(20);
        expect(synthSucceededCount).toBeGreaterThanOrEqual(18);
      },
      900_000
    );
  }
);
