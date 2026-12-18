import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildDefaultRubricDimensions,
  computeValidationProgress,
  formatHumanReviewsAsJson,
  formatHumanReviewsAsMarkdown,
  HUMAN_RUBRIC_DIMENSIONS,
  RUBRIC_RATING_SCALE,
  SaveHumanReviewPayloadSchema,
  VALIDATION_ERROR_SEVERITIES,
  type PersistedHumanReview,
} from '@/lib/validation/human-review';
import type { ValidationCaseReport } from '@/lib/validation/evaluator';

afterEach(() => {
  vi.doUnmock('@/lib/supabase/config');
  vi.doUnmock('@/lib/supabase/server');
  vi.resetModules();
  vi.restoreAllMocks();
});

function makePersistedReview(
  overrides: Partial<PersistedHumanReview> = {}
): PersistedHumanReview {
  return {
    id: 'rev-phase7-1',
    caseId: 'Q01',
    benchmarkVersion: 'phase6_1',
    originalQuestion:
      '¿Qué efectividad tiene el ejercicio de control motor frente al ejercicio general en el dolor lumbar crónico?',
    reviewStatus: 'reviewed',
    rubricDimensions: buildDefaultRubricDimensions().map((d) => ({
      ...d,
      rating: 'adecuada',
      comment: 'Verificado contra texto completo y abstracts.',
    })),
    errorTags: [
      {
        errorType: 'error_estadistico',
        severity: 'high',
        detail: 'Valor p < 0.05 narrativo sin correspondencia literal exacta.',
        recommendation: 'Mantener texto neutralizado y explicar magnitud clínica.',
        studyId: 'pmid:23284879',
      },
    ],
    reviewerNotes: 'Observación general de auditoría.',
    correctionRecommendation: 'Revisar redacción del bloque estadístico.',
    reviewerId: '8f1c9a20-4b7d-4e92-9f1a-001122334455',
    reviewerEmail: 'fisio.privado@hospital-ejemplo.org',
    revisionHistory: [
      {
        timestamp: '2026-12-18T11:30:00.000Z',
        reviewerId: '8f1c9a20-4b7d-4e92-9f1a-001122334455',
        reviewerEmail: 'fisio.privado@hospital-ejemplo.org',
        previousStatus: 'in_progress',
        newStatus: 'reviewed',
        summary: 'Estado: in_progress → reviewed · Dimensiones evaluadas: 6/6',
      },
    ],
    createdAt: '2026-12-18T11:00:00.000Z',
    updatedAt: '2026-12-18T11:30:00.000Z',
    ...overrides,
  };
}

describe('Fase 7 Módulo G — Validación clínica humana en /validation', () => {
  it('carga los 20 casos del benchmark Fase 6.1 con bloques narrativos, estudios, claims, alertas de Statistical Grounding, OA y limitaciones', async () => {
    vi.doMock('@/lib/supabase/config', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseConfig: () => ({
        url: 'https://example.supabase.co',
        anonKey: 'anon',
      }),
    }));

    vi.doMock('@/lib/supabase/server', () => ({
      createSupabaseServerClient: async () => ({
        auth: {
          getUser: async () => ({
            data: { user: { id: 'reviewer-g', email: 'revisor@ejemplo.es' } },
            error: null,
          }),
        },
      }),
    }));

    const { GET: getCases } = await import('@/app/api/validation/cases/route');
    const res = await getCases();
    expect(res.status).toBe(200);

    const payload = (await res.json()) as {
      benchmarkVersion: string;
      sourceFile: string | null;
      cases: ValidationCaseReport[];
    };

    expect(payload.benchmarkVersion).toBe('phase6_1');
    expect(payload.sourceFile).toBe('phase6_1-validation-report.json');
    expect(payload.cases).toHaveLength(20);

    for (const c of payload.cases) {
      expect(c.questionId).toMatch(/^Q\d{2}$/);
      expect(c.originalQuestion.trim().length).toBeGreaterThan(10);
      expect(c.synthesisResponse).not.toBeNull();
      expect(c.synthesisResponse?.what_we_know.trim().length).toBeGreaterThan(0);
      expect(c.synthesisResponse?.what_we_do_not_know.trim().length).toBeGreaterThan(0);
      expect(c.synthesisResponse?.contradictory_results.trim().length).toBeGreaterThan(0);
      expect(
        c.synthesisResponse?.statistical_vs_clinical_relevance.trim().length
      ).toBeGreaterThan(0);

      expect(c.retrievedStudiesSummary.length).toBeGreaterThan(0);
      expect(c.selectedStudiesForSynthesis.length).toBeGreaterThan(0);
      expect(c.claimReferences.length).toBeGreaterThan(0);
      expect(Array.isArray(c.detectedLimitations)).toBe(true);

      expect(c.phase61Metrics?.fullText).toBeDefined();
      expect(c.phase61Metrics?.fullText?.attemptedCount).toBeTypeOf('number');
      expect(c.phase61Metrics?.synthesis?.guardrailAudit).toBeDefined();
    }

    // Q01, Q02, Q10 y Q15 exponen alertas de Statistical Grounding de Fase 6.1
    for (const flaggedId of ['Q01', 'Q02', 'Q10', 'Q15']) {
      const flaggedCase = payload.cases.find((c) => c.questionId === flaggedId);
      expect(flaggedCase).toBeDefined();
      expect(
        flaggedCase?.phase61Metrics?.synthesis?.guardrailAudit
          ?.unverifiedNarrativeStatsCount
      ).toBeGreaterThan(0);
      expect(
        flaggedCase?.phase61Metrics?.synthesis?.guardrailAudit
          ?.unverifiedNarrativeStatsFlags?.length
      ).toBeGreaterThan(0);
    }

    // Sin revisiones persistidas en BD, los 20 casos quedan pendientes (0% revisado)
    const initialProgress = computeValidationProgress(
      payload.cases.map((c) => c.questionId),
      []
    );
    expect(initialProgress).toEqual({
      totalCases: 20,
      pendingReview: 20,
      inProgress: 0,
      reviewed: 0,
      casesWithCriticalErrors: 0,
      progressPercent: 0,
    });
  });

  it('mantiene escala 0/1/2, severidades low/moderate/high/critical y exige 6 dimensiones para estado reviewed', () => {
    expect(RUBRIC_RATING_SCALE.map((r) => r.score)).toEqual([2, 1, 0]);
    expect(HUMAN_RUBRIC_DIMENSIONS).toHaveLength(6);
    expect(VALIDATION_ERROR_SEVERITIES.map((s) => s.key)).toEqual([
      'low',
      'moderate',
      'high',
      'critical',
    ]);

    const partialDims = buildDefaultRubricDimensions().map((d, idx) =>
      idx < 2 ? { ...d, rating: 'parcialmente_adecuada' as const, comment: 'Parcial' } : d
    );

    // pending_human_review e in_progress permiten evaluación parcial
    expect(
      SaveHumanReviewPayloadSchema.safeParse({
        caseId: 'Q01',
        benchmarkVersion: 'phase6_1',
        originalQuestion: 'Pregunta clínica de prueba',
        reviewStatus: 'pending_human_review',
        rubricDimensions: buildDefaultRubricDimensions(),
        errorTags: [],
      }).success
    ).toBe(true);

    expect(
      SaveHumanReviewPayloadSchema.safeParse({
        caseId: 'Q01',
        benchmarkVersion: 'phase6_1',
        originalQuestion: 'Pregunta clínica de prueba',
        reviewStatus: 'in_progress',
        rubricDimensions: partialDims,
        errorTags: [
          {
            errorType: 'omision_limitaciones',
            severity: 'low',
            detail: 'Detalle menor detectado.',
          },
        ],
      }).success
    ).toBe(true);

    // reviewed exige las 6 dimensiones puntuadas (rechaza parciales)
    expect(
      SaveHumanReviewPayloadSchema.safeParse({
        caseId: 'Q01',
        benchmarkVersion: 'phase6_1',
        originalQuestion: 'Pregunta clínica de prueba',
        reviewStatus: 'reviewed',
        rubricDimensions: partialDims,
        errorTags: [],
      }).success
    ).toBe(false);

    // reviewed con las 6 dimensiones puntuadas -> válido
    const fullDims = buildDefaultRubricDimensions().map((d, idx) => ({
      ...d,
      rating:
        idx === 0 ? ('inadecuada' as const) : ('adecuada' as const),
      comment: 'Comentario por dimensión.',
    }));
    expect(
      SaveHumanReviewPayloadSchema.safeParse({
        caseId: 'Q01',
        benchmarkVersion: 'phase6_1',
        originalQuestion: 'Pregunta clínica de prueba',
        reviewStatus: 'reviewed',
        rubricDimensions: fullDims,
        errorTags: [],
        reviewerNotes: 'Observación general.',
        correctionRecommendation: 'Recomendación concreta.',
      }).success
    ).toBe(true);
  });

  it('exporta JSON y Markdown solo de revisiones guardadas, pseudonimizado y sin credenciales ni emails', () => {
    const saved = makePersistedReview({
      errorTags: [
        {
          errorType: 'error_estadistico',
          severity: 'critical',
          detail: 'Valor p narrativo no encontrado en el abstract.',
          recommendation: 'Neutralizar cifra.',
          claimId: 'C1',
          studyId: 'pmid:23284879',
        },
      ],
    });
    const unsavedDraft = makePersistedReview({
      id: '',
      updatedAt: '',
      caseId: 'Q02',
      reviewerEmail: 'no-debe-salir@hospital-ejemplo.org',
    });

    const caseIds = Array.from({ length: 20 }, (_, i) =>
      `Q${String(i + 1).padStart(2, '0')}`
    );
    const progress = computeValidationProgress(caseIds, [saved, unsavedDraft]);

    expect(progress.reviewed).toBe(1);
    expect(progress.pendingReview).toBe(19);
    expect(progress.casesWithCriticalErrors).toBe(1);

    const jsonText = formatHumanReviewsAsJson([saved, unsavedDraft], progress);
    const parsed = JSON.parse(jsonText) as {
      reviewsCount: number;
      progress: typeof progress;
      reviews: Array<{
        caseId: string;
        benchmarkVersion: string;
        reviewerRef: string;
        errors: Array<{ severity: string; studyId: string | null }>;
      }>;
    };

    // Correspondencia estricta con lo guardado (excluye el borrador no persistido Q02)
    expect(parsed.reviewsCount).toBe(1);
    expect(parsed.reviews).toHaveLength(1);
    expect(parsed.reviews[0].caseId).toBe('Q01');
    expect(parsed.reviews[0].benchmarkVersion).toBe('phase6_1');
    expect(parsed.reviews[0].reviewerRef).toBe('revisor-8f1c9a20');
    expect(parsed.reviews[0].errors[0].severity).toBe('critical');
    expect(parsed.reviews[0].errors[0].studyId).toBe('pmid:23284879');

    // Sin email, sin UUID completo y sin historial crudo con emails
    expect(jsonText).not.toContain('fisio.privado@hospital-ejemplo.org');
    expect(jsonText).not.toContain('no-debe-salir@hospital-ejemplo.org');
    expect(jsonText).not.toContain('8f1c9a20-4b7d-4e92-9f1a-001122334455');
    expect(jsonText).not.toContain('SERVICE_ROLE');

    const mdText = formatHumanReviewsAsMarkdown([saved, unsavedDraft], progress);
    expect(mdText).toContain('**Benchmark:** phase6_1');
    expect(mdText).toContain('revisor-8f1c9a20');
    expect(mdText).toContain('[Crítica]');
    expect(mdText).toContain('Q01');
    expect(mdText).not.toContain('Q02');
    expect(mdText).not.toContain('fisio.privado@hospital-ejemplo.org');
    expect(mdText).not.toContain('no-debe-salir@hospital-ejemplo.org');
    expect(mdText).not.toContain('8f1c9a20-4b7d-4e92-9f1a-001122334455');
  });
});
