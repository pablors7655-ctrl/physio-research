import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildDefaultRubricDimensions,
  buildRevisionChangeSummary,
  computeValidationProgress,
  formatHumanReviewsAsJson,
  formatHumanReviewsAsMarkdown,
  HUMAN_RUBRIC_DIMENSIONS,
  normalizeWorkflowReviewState,
  SaveHumanReviewPayloadSchema,
  VALIDATION_ERROR_TYPES,
  type PersistedHumanReview,
} from '@/lib/validation/human-review';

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
    id: 'rev-uuid-1',
    caseId: 'Q01',
    benchmarkVersion: 'phase6',
    originalQuestion: '¿Es efectivo el control motor en dolor lumbar crónico?',
    reviewStatus: 'reviewed',
    rubricDimensions: buildDefaultRubricDimensions().map((d) => ({
      ...d,
      rating: 'adecuada',
      comment: 'Evaluación clínica verificada.',
    })),
    errorTags: [],
    reviewerNotes: 'Síntesis consistente.',
    correctionRecommendation: 'Ampliar texto completo en estudios sin abstract numérico.',
    reviewerId: 'user-a-12345678',
    reviewerEmail: 'physio-a@example.com',
    revisionHistory: [],
    createdAt: '2026-12-17T19:00:00.000Z',
    updatedAt: '2026-12-17T19:15:00.000Z',
    ...overrides,
  };
}

describe('Fase 6.1 Módulo C — Validación Clínica Humana Operativa', () => {
  it('define 6 dimensiones de rúbrica y todas las categorías clínicas de error esperadas', () => {
    expect(HUMAN_RUBRIC_DIMENSIONS).toHaveLength(6);
    expect(HUMAN_RUBRIC_DIMENSIONS.map((d) => d.key)).toEqual([
      'pertinencia_clinica',
      'exactitud_factual',
      'fidelidad_estadistica',
      'calidad_metodologica',
      'trazabilidad',
      'aplicabilidad_clinica',
    ]);

    const keys = VALIDATION_ERROR_TYPES.map((e) => e.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'cita_inexistente',
        'estudio_mal_identificado',
        'interpretacion_incorrecta',
        'error_estadistico',
        'extrapolacion',
        'confusion_asociacion_causalidad',
        'recomendacion_sin_respaldo',
        'evidencia_indirecta_como_directa',
        'omision_limitaciones',
        'aplicabilidad_clinica_incorrecta',
        'confusion_estadistica_relevancia',
        'confusion_abstract_texto_completo',
      ])
    );
  });

  it('valida datos en servidor: rechaza dimensiones duplicadas, caseId inválido y estado reviewed sin las 6 dimensiones puntuadas', () => {
    const defaults = buildDefaultRubricDimensions();

    // 1. Menos de 6 dimensiones
    expect(
      SaveHumanReviewPayloadSchema.safeParse({
        caseId: 'Q05',
        benchmarkVersion: 'phase6',
        originalQuestion: '¿Es superior el ejercicio a la cirugía?',
        reviewStatus: 'needs_corrections',
        rubricDimensions: defaults.slice(0, 3),
        errorTags: [],
        reviewerNotes: '',
      }).success
    ).toBe(false);

    // 2. Dimensiones duplicadas aunque length === 6
    expect(
      SaveHumanReviewPayloadSchema.safeParse({
        caseId: 'Q05',
        benchmarkVersion: 'phase6',
        originalQuestion: '¿Es superior el ejercicio a la cirugía?',
        reviewStatus: 'in_progress',
        rubricDimensions: Array.from({ length: 6 }, () => ({
          dimension: 'pertinencia_clinica',
          rating: 'adecuada',
          comment: '',
        })),
        errorTags: [],
      }).success
    ).toBe(false);

    // 3. Marcar como reviewed sin puntuar las 6 dimensiones -> rechazado
    expect(
      SaveHumanReviewPayloadSchema.safeParse({
        caseId: 'Q05',
        benchmarkVersion: 'phase6',
        originalQuestion: '¿Es superior el ejercicio a la cirugía?',
        reviewStatus: 'reviewed',
        rubricDimensions: defaults, // all rating: null
        errorTags: [],
      }).success
    ).toBe(false);

    // 4. Guardar como in_progress con puntuación parcial -> permitido
    expect(
      SaveHumanReviewPayloadSchema.safeParse({
        caseId: 'Q05',
        benchmarkVersion: 'phase6',
        originalQuestion: '¿Es superior el ejercicio a la cirugía?',
        reviewStatus: 'in_progress',
        rubricDimensions: defaults.map((d, idx) =>
          idx === 0 ? { ...d, rating: 'adecuada' } : d
        ),
        errorTags: [
          {
            errorType: 'error_estadistico',
            severity: 'critical',
            detail: 'Valor MCID = 15 VAS introducido sin constar en estudios citados.',
            recommendation: 'Neutralizar cifra no verificada.',
          },
        ],
        correctionRecommendation: 'Corregir relevancia clínica.',
      }).success
    ).toBe(true);

    // 5. CaseId fuera de formato Q01..Q20 -> rechazado
    expect(
      SaveHumanReviewPayloadSchema.safeParse({
        caseId: 'INVALID',
        originalQuestion: 'Pregunta válida clínica',
        reviewStatus: 'pending_human_review',
        rubricDimensions: defaults,
      }).success
    ).toBe(false);

    const summary = buildRevisionChangeSummary('in_progress', {
      caseId: 'Q05',
      benchmarkVersion: 'phase6',
      originalQuestion: '¿Es superior el ejercicio a la cirugía?',
      reviewStatus: 'reviewed',
      rubricDimensions: defaults.map((d) => ({ ...d, rating: 'adecuada', comment: '' })),
      errorTags: [
        {
          errorType: 'error_estadistico',
          severity: 'critical',
          detail: 'MCID sin respaldo.',
        },
      ],
      reviewerNotes: 'OK',
      correctionRecommendation: 'Ajustar MCID.',
    });
    expect(summary).toContain('in_progress → reviewed');
    expect(summary).toContain('1 críticos');
  });

  it('calcula progreso exclusivamente desde revisiones guardadas, distinguiendo pending/in_progress/reviewed y errores críticos', () => {
    const caseIds = Array.from({ length: 20 }, (_, i) => `Q${String(i + 1).padStart(2, '0')}`);

    const persisted: PersistedHumanReview[] = [
      makePersistedReview({ caseId: 'Q01', reviewStatus: 'reviewed' }),
      makePersistedReview({
        caseId: 'Q02',
        reviewStatus: 'needs_corrections',
        errorTags: [
          {
            errorType: 'error_estadistico',
            severity: 'critical',
            detail: 'Valor p invertido.',
          },
        ],
      }),
      makePersistedReview({ caseId: 'Q03', reviewStatus: 'in_progress' }),
      makePersistedReview({ caseId: 'Q04', reviewStatus: 'pending_human_review' }),
      // Simulación de borrador local sin guardar (sin id/updatedAt persistidos) -> NO debe contarse
      {
        ...makePersistedReview({ caseId: 'Q05', reviewStatus: 'reviewed' }),
        id: '',
        updatedAt: '',
      },
    ];

    const progress = computeValidationProgress(caseIds, persisted);
    expect(progress.totalCases).toBe(20);
    expect(progress.reviewed).toBe(2); // solo Q01 y Q02 guardados
    expect(progress.inProgress).toBe(1); // Q03
    expect(progress.pendingReview).toBe(17); // Q04 + Q05 no guardada + Q06..Q20
    expect(progress.casesWithCriticalErrors).toBe(1); // Q02
    expect(progress.progressPercent).toBe(10); // 2/20 = 10%
    expect(normalizeWorkflowReviewState('approved')).toBe('reviewed');
  });

  it('exporta JSON y Markdown de revisiones guardadas incluyendo severidad y recomendaciones sin exponer email personal', () => {
    const caseIds = ['Q01', 'Q02'];
    const reviews: PersistedHumanReview[] = [
      makePersistedReview({
        caseId: 'Q02',
        reviewerEmail: 'secreto.personal@clinic.com',
        errorTags: [
          {
            errorType: 'evidencia_indirecta_como_directa',
            severity: 'high',
            detail: 'Estudio en población sana extrapolado a dolor crónico.',
            recommendation: 'Reclasificar como evidencia indirecta.',
            claimId: 'C2',
          },
        ],
      }),
    ];
    const progress = computeValidationProgress(caseIds, reviews);

    const jsonStr = formatHumanReviewsAsJson(reviews, progress);
    const parsed = JSON.parse(jsonStr) as {
      reviewsCount: number;
      reviews: Array<{ caseId: string; reviewerRef: string; errors: Array<{ severity: string; recommendation: string }> }>;
    };
    expect(parsed.reviewsCount).toBe(1);
    expect(parsed.reviews[0].caseId).toBe('Q02');
    expect(parsed.reviews[0].reviewerRef).toBe('revisor-user-a-1');
    expect(parsed.reviews[0].errors[0].severity).toBe('high');
    expect(parsed.reviews[0].errors[0].recommendation).toContain('evidencia indirecta');
    expect(jsonStr).not.toContain('secreto.personal@clinic.com');

    const md = formatHumanReviewsAsMarkdown(reviews, progress);
    expect(md).toContain('# Informe de Validación Clínica Humana — PhysioResearch');
    expect(md).toContain('Q02');
    expect(md).toContain('[Alta]');
    expect(md).toContain('Recomendación general de corrección');
    expect(md).not.toContain('secreto.personal@clinic.com');
  });

  it('carga los 20 casos cuando está autenticado y bloquea accesos no autenticados (401)', async () => {
    vi.doMock('@/lib/supabase/config', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseConfig: () => ({ url: 'https://example.supabase.co', anonKey: 'anon' }),
    }));

    let currentUser: { id: string; email?: string | null } | null = null;
    vi.doMock('@/lib/supabase/server', () => ({
      createSupabaseServerClient: async () => ({
        auth: {
          getUser: async () => ({ data: { user: currentUser }, error: null }),
        },
      }),
    }));

    const { GET: getCases } = await import('@/app/api/validation/cases/route');
    const unauthRes = await getCases();
    expect(unauthRes.status).toBe(401);

    currentUser = { id: 'reviewer-1', email: 'rev@physio.local' };
    const authRes = await getCases();
    expect(authRes.status).toBe(200);
    const body = (await authRes.json()) as { cases: Array<{ questionId: string }> };
    expect(body.cases).toHaveLength(20);
  });

  it('persiste, edita, recupera con aislamiento por reviewer_id, rechaza inválidos y maneja errores DB en /api/validation/reviews', async () => {
    const dbRows: Array<Record<string, unknown>> = [];
    let currentUser = { id: 'user-a', email: 'a@physio.local' };
    let simulateReadError = false;
    let simulateWriteError = false;

    vi.doMock('@/lib/supabase/config', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseConfig: () => ({ url: 'https://example.supabase.co', anonKey: 'anon' }),
    }));

    vi.doMock('@/lib/supabase/server', () => ({
      createSupabaseServerClient: async () => ({
        auth: {
          getUser: async () => ({ data: { user: currentUser }, error: null }),
        },
        from: () => {
          const filters: Record<string, unknown> = {};
          const builder = {
            select: () => builder,
            eq: (col: string, val: unknown) => {
              filters[col] = val;
              return builder;
            },
            order: () => {
              if (simulateReadError) {
                return Promise.resolve({
                  data: null,
                  error: { message: 'connection failed' },
                });
              }
              const matched = dbRows.filter(
                (r) =>
                  (!filters.reviewer_id || r.reviewer_id === filters.reviewer_id) &&
                  (!filters.benchmark_version ||
                    r.benchmark_version === filters.benchmark_version)
              );
              return Promise.resolve({ data: matched, error: null });
            },
            maybeSingle: () => {
              if (simulateWriteError) {
                return Promise.resolve({
                  data: null,
                  error: { message: 'read check error' },
                });
              }
              const found =
                dbRows.find(
                  (r) =>
                    r.case_id === filters.case_id &&
                    r.benchmark_version === filters.benchmark_version &&
                    r.reviewer_id === filters.reviewer_id
                ) ?? null;
              return Promise.resolve({ data: found, error: null });
            },
            upsert: (row: Record<string, unknown>) => ({
              select: () => ({
                single: () => {
                  if (simulateWriteError) {
                    return Promise.resolve({
                      data: null,
                      error: { message: 'write permission denied' },
                    });
                  }
                  const idx = dbRows.findIndex(
                    (r) =>
                      r.case_id === row.case_id &&
                      r.benchmark_version === row.benchmark_version &&
                      r.reviewer_id === row.reviewer_id
                  );
                  const nowIso = '2026-12-17T20:15:00.000Z';
                  const stored = {
                    id: idx >= 0 ? dbRows[idx].id : `rev-${dbRows.length + 1}`,
                    created_at: idx >= 0 ? dbRows[idx].created_at : nowIso,
                    updated_at: nowIso,
                    ...row,
                  };
                  if (idx >= 0) dbRows[idx] = stored;
                  else dbRows.push(stored);
                  return Promise.resolve({ data: stored, error: null });
                },
              }),
            }),
          };
          return builder;
        },
      }),
    }));

    const { GET: getReviews, POST: postReview } = await import(
      '@/app/api/validation/reviews/route'
    );

    const rated = buildDefaultRubricDimensions().map((d) => ({
      ...d,
      rating: 'adecuada' as const,
      comment: 'Correcto.',
    }));

    // 1. Crear revisión por user-a (201)
    const createRes = await postReview(
      new Request('http://localhost/api/validation/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          caseId: 'Q05',
          benchmarkVersion: 'phase6',
          originalQuestion: '¿Es superior el ejercicio terapéutico?',
          reviewStatus: 'reviewed',
          rubricDimensions: rated,
          errorTags: [
            {
              errorType: 'error_estadistico',
              severity: 'critical',
              detail: 'MCID sin respaldo.',
              recommendation: 'Eliminar umbral inventado.',
            },
          ],
          reviewerNotes: 'Primera revisión.',
          correctionRecommendation: 'Revisar estadísticas.',
        }),
      })
    );
    expect(createRes.status).toBe(201);

    // 2. Editar revisión por user-a (200 y mantiene revisionHistory)
    const editRes = await postReview(
      new Request('http://localhost/api/validation/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          caseId: 'Q05',
          benchmarkVersion: 'phase6',
          originalQuestion: '¿Es superior el ejercicio terapéutico?',
          reviewStatus: 'approved',
          rubricDimensions: rated,
          errorTags: [],
          reviewerNotes: 'Corregido tras revisión.',
          correctionRecommendation: '',
        }),
      })
    );
    expect(editRes.status).toBe(200);
    const editJson = (await editRes.json()) as { review: PersistedHumanReview };
    expect(editJson.review.revisionHistory).toHaveLength(2);
    expect(editJson.review.reviewStatus).toBe('approved');

    // 3. Recuperar revisión guardada de user-a
    const getARes = await getReviews(
      new NextRequest('http://localhost/api/validation/reviews?benchmarkVersion=phase6')
    );
    expect(getARes.status).toBe(200);
    const getAJson = (await getARes.json()) as { reviews: PersistedHumanReview[] };
    expect(getAJson.reviews).toHaveLength(1);
    expect(getAJson.reviews[0].caseId).toBe('Q05');

    // 4. Aislamiento entre revisores: user-b NO puede ver las revisiones de user-a
    currentUser = { id: 'user-b', email: 'b@physio.local' };
    const getBRes = await getReviews(
      new NextRequest('http://localhost/api/validation/reviews?benchmarkVersion=phase6')
    );
    expect(getBRes.status).toBe(200);
    const getBJson = (await getBRes.json()) as { reviews: PersistedHumanReview[] };
    expect(getBJson.reviews).toHaveLength(0);

    // 5. Rechazar payload inválido con 400
    const badRes = await postReview(
      new Request('http://localhost/api/validation/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          caseId: 'Q05',
          originalQuestion: 'Pregunta',
          reviewStatus: 'reviewed',
          rubricDimensions: buildDefaultRubricDimensions(), // null ratings
        }),
      })
    );
    expect(badRes.status).toBe(400);

    // 6. Manejo limpio de errores de lectura/escritura en Supabase (500)
    simulateReadError = true;
    const errReadRes = await getReviews(
      new NextRequest('http://localhost/api/validation/reviews')
    );
    expect(errReadRes.status).toBe(500);
    simulateReadError = false;

    simulateWriteError = true;
    const errWriteRes = await postReview(
      new Request('http://localhost/api/validation/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          caseId: 'Q05',
          originalQuestion: 'Pregunta válida',
          reviewStatus: 'reviewed',
          rubricDimensions: rated,
        }),
      })
    );
    expect(errWriteRes.status).toBe(500);
  });
});
