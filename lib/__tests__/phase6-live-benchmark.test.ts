import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { enrichTopStudiesWithOpenAccessFullText } from '@/lib/retrieval/full-text';
import { executeClinicalSearch } from '@/lib/search';
import { getRateLimitBackendStatus } from '@/lib/security/rate-limit';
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
    const val = trimmed.slice(eqIdx + 1).trim();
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

describe.skipIf(!RUN_LIVE)('Fase 6 — Benchmark comparativo real de 20 preguntas clínicas', () => {
  it(
    'ejecuta búsqueda + Query Repair + Texto completo OA + Síntesis sobre las 20 preguntas originales y guarda phase6-validation-report.json',
    async () => {
      loadEnvLocalIfMissing();

      const cases: Array<
        ValidationCaseReport & {
          phase6Metrics: Record<string, unknown>;
        }
      > = [];

      for (const q of PHASE5_BENCHMARK_QUESTIONS) {
        const questionStart = Date.now();
        const searchStart = Date.now();
        const searchPayload = await executeClinicalSearch(q.question, {
          studyTypes: [],
          openAccessOnly: false,
        });
        const searchLatencyMs = Date.now() - searchStart;

        const ftStart = Date.now();
        const enrichment = await enrichTopStudiesWithOpenAccessFullText(
          searchPayload.studies,
          {},
          {
            maxStudiesToFetch: 5,
            concurrency: 3,
            timeoutMs: 10000,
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
              err instanceof Error ? err.message : 'Error desconocido en síntesis';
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

        // Conservar campos extendidos de Fase 6 en searchStrategy y claimReferences
        baseReport.searchStrategy = {
          ...baseReport.searchStrategy,
          ...(searchPayload.strategy.translationFailureReason
            ? { translationFailureReason: searchPayload.strategy.translationFailureReason }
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
            ...(c.evidence_excerpt ? { evidenceExcerpt: c.evidence_excerpt } : {}),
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

        const openAccessDetectedCount = enrichment.updatedStudies.filter(
          (s) => s.openAccess.isOpenAccess || s.openAccess.pmcOpenAccess
        ).length;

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
          phase6Metrics: {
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
                  },
                ])
              ),
              uniqueStudiesCount: enrichment.updatedStudies.length,
              top5RelevantCount: top5Stats.count,
              top5LexicalRelevancePct: top5Stats.pct,
              top10RelevantCount: top10Stats.count,
              top10LexicalRelevancePct: top10Stats.pct,
              duplicatesRemoved: searchPayload.audit.deduplication.duplicatesRemoved,
              duplicateBreakdown: searchPayload.audit.deduplication,
              queryBuilderMode: searchPayload.strategy.queryBuilderMode ?? null,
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
              flaggedSpanishTokens:
                searchPayload.strategy.repairAudit?.linguisticValidation
                  .flaggedSpanishTokens ?? [],
            },
            fullText: {
              studiesWithAbstractCount: enrichment.updatedStudies.filter(
                (s) => s.hasAbstract
              ).length,
              openAccessDetectedCount,
              attemptedCount: enrichment.stats.attempted,
              succeededOpenCount: enrichment.stats.succeededOpen,
              partialCount: enrichment.stats.partial,
              notAccessibleCount: enrichment.stats.notAccessible,
              failedCount: enrichment.stats.failed,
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
                  c.supporting_study_ids.length + c.contradicting_study_ids.length > 0 &&
                  baseReport.automatedChecks.allClaimsLinkedToExistingStudies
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

        await sleep(500);
      }

      const avgUnique = Math.round(
        cases.reduce((acc, c) => acc + c.automatedChecks.totalStudiesRetrieved, 0) /
          Math.max(1, cases.length)
      );
      const avgTop5Pct = Math.round(
        cases.reduce((acc, c) => acc + c.automatedChecks.top5LexicalRelevancePct, 0) /
          Math.max(1, cases.length)
      );
      const avgTop10Pct = Math.round(
        cases.reduce(
          (acc, c) =>
            acc +
            ((c.phase6Metrics.retrieval as { top10LexicalRelevancePct: number })
              .top10LexicalRelevancePct ?? 0),
          0
        ) / Math.max(1, cases.length)
      );
      const synthSucceededCount = cases.filter(
        (c) => c.automatedChecks.synthesisSucceeded
      ).length;
      const totalOaAttempted = cases.reduce(
        (acc, c) =>
          acc + ((c.phase6Metrics.fullText as { attemptedCount: number }).attemptedCount ?? 0),
        0
      );
      const totalOaSucceeded = cases.reduce(
        (acc, c) =>
          acc + ((c.phase6Metrics.fullText as { succeededOpenCount: number }).succeededOpenCount ?? 0),
        0
      );
      const totalOaPartial = cases.reduce(
        (acc, c) =>
          acc + ((c.phase6Metrics.fullText as { partialCount: number }).partialCount ?? 0),
        0
      );
      const totalOaIntegratedInSynthesis = cases.reduce(
        (acc, c) =>
          acc +
          ((c.phase6Metrics.fullText as { integratedInSynthesisCount: number })
            .integratedInSynthesisCount ?? 0),
        0
      );
      const questionsWithFullTextSynthesis = cases.filter(
        (c) =>
          ((c.phase6Metrics.fullText as { integratedInSynthesisCount: number })
            .integratedInSynthesisCount ?? 0) > 0
      ).length;

      const q05Case = cases.find((c) => c.questionId === 'Q05') ?? null;

      const reportPayload = {
        benchmarkVersion: 'phase6',
        executedAt: new Date().toISOString(),
        disclaimer:
          'Métricas automáticas del pipeline Fase 6; no sustituyen la revisión clínica humana.',
        infrastructure: {
          rateLimitBackend: getRateLimitBackendStatus(),
          supabaseServiceRoleConfigured: Boolean(
            process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
          ),
          ephemeralSessionStoreMode: process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
            ? 'supabase_shared_and_local_cache'
            : 'authenticated_rls_plus_memory_fallback',
          authenticatedE2eStatus: 'blocked_by_email_confirmation_and_missing_service_role_key',
        },
        summary: {
          questionsEvaluated: cases.length,
          synthesisCompletedCount: synthSucceededCount,
          avgUniqueStudies: avgUnique,
          avgTop5LexicalRelevancePct: avgTop5Pct,
          avgTop10LexicalRelevancePct: avgTop10Pct,
          fullTextAttemptedCount: totalOaAttempted,
          fullTextSucceededOpenCount: totalOaSucceeded,
          fullTextPartialCount: totalOaPartial,
          fullTextIntegratedInSynthesisCount: totalOaIntegratedInSynthesis,
          questionsWithFullTextSynthesis,
          abstractOnlyQuestionsCount:
            synthSucceededCount - questionsWithFullTextSynthesis,
          translationFailuresCount: cases.filter(
            (c) => (c.phase6Metrics.retrieval as { translationFailed: boolean }).translationFailed
          ).length,
          repairedQueriesCount: cases.filter(
            (c) => (c.phase6Metrics.retrieval as { queryRepaired: boolean }).queryRepaired
          ).length,
          unverifiedStatisticalClaimsTotal: cases.reduce(
            (acc, c) =>
              acc +
              (((c.phase6Metrics.synthesis as {
                guardrailAudit?: { unverifiedStatisticalClaims?: number } | null;
              }).guardrailAudit?.unverifiedStatisticalClaims) ?? 0),
            0
          ),
          downgradedForLowOverlapTotal: cases.reduce(
            (acc, c) =>
              acc +
              (((c.phase6Metrics.synthesis as {
                guardrailAudit?: { downgradedForLowOverlap?: number } | null;
              }).guardrailAudit?.downgradedForLowOverlap) ?? 0),
            0
          ),
        },
        q05Traceability: q05Case
          ? {
              originalQuestion: q05Case.originalQuestion,
              searchStrategy: q05Case.searchStrategy,
              retrievalMetrics: q05Case.phase6Metrics.retrieval,
              fullTextMetrics: q05Case.phase6Metrics.fullText,
              top5Studies: q05Case.retrievedStudiesSummary.slice(0, 5),
            }
          : null,
        phase6Cases: cases,
      };

      const outDir = path.resolve(process.cwd(), 'validation');
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(
        path.join(outDir, 'phase6-validation-report.json'),
        JSON.stringify(reportPayload, null, 2),
        'utf8'
      );

      expect(cases).toHaveLength(20);
      expect(synthSucceededCount).toBeGreaterThanOrEqual(18);
    },
    900_000
  );
});
