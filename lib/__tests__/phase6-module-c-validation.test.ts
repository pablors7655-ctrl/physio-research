import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import {
  buildDefaultRubricDimensions,
  buildRevisionChangeSummary,
  HUMAN_RUBRIC_DIMENSIONS,
  SaveHumanReviewPayloadSchema,
  VALIDATION_ERROR_TYPES,
} from '@/lib/validation/human-review';

describe('Fase 6 Módulo C — Validación Clínica Humana', () => {
  it('define exactamente 6 dimensiones de rúbrica y 11 categorías de error clínico', () => {
    expect(HUMAN_RUBRIC_DIMENSIONS).toHaveLength(6);
    expect(HUMAN_RUBRIC_DIMENSIONS.map((d) => d.key)).toEqual([
      'pertinencia_clinica',
      'exactitud_factual',
      'fidelidad_estadistica',
      'calidad_metodologica',
      'trazabilidad',
      'aplicabilidad_clinica',
    ]);

    expect(VALIDATION_ERROR_TYPES).toHaveLength(11);
    expect(VALIDATION_ERROR_TYPES.map((e) => e.key)).toContain(
      'confusion_abstract_texto_completo'
    );
    expect(VALIDATION_ERROR_TYPES.map((e) => e.key)).toContain(
      'confusion_estadistica_relevancia'
    );
  });

  it('valida payload con las 6 dimensiones, etiquetas de error y estado sin autocertificación automática', () => {
    const defaults = buildDefaultRubricDimensions();
    expect(defaults).toHaveLength(6);
    expect(defaults.every((d) => d.rating === null)).toBe(true);

    const incomplete = SaveHumanReviewPayloadSchema.safeParse({
      caseId: 'Q05',
      benchmarkVersion: 'phase6',
      originalQuestion: '¿Es superior el ejercicio terapéutico a la descompresión subacromial?',
      reviewStatus: 'needs_corrections',
      rubricDimensions: defaults.slice(0, 3), // faltan dimensiones
      errorTags: [],
      reviewerNotes: '',
    });
    expect(incomplete.success).toBe(false);

    const rated = defaults.map((d, idx) => ({
      ...d,
      rating: idx === 0 ? ('parcialmente_adecuada' as const) : ('adecuada' as const),
      comment: 'Revisado por fisioterapeuta.',
    }));

    const valid = SaveHumanReviewPayloadSchema.safeParse({
      caseId: 'Q05',
      benchmarkVersion: 'phase6',
      originalQuestion: '¿Es superior el ejercicio terapéutico a la descompresión subacromial?',
      reviewStatus: 'needs_corrections',
      rubricDimensions: rated,
      errorTags: [
        {
          errorType: 'omision_limitaciones',
          detail: 'El abstract no reporta intervalos de confianza de seguimiento a 5 años.',
          claimId: 'C1',
        },
      ],
      reviewerNotes: 'Requiere lectura de texto completo FIMPACT.',
    });
    expect(valid.success).toBe(true);

    if (valid.success) {
      const summary = buildRevisionChangeSummary('pending', valid.data);
      expect(summary).toContain('pending → needs_corrections');
      expect(summary).toContain('6/6');
      expect(summary).toContain('Errores etiquetados: 1');
    }
  });

  it('rechaza acceso no autenticado (401) en /api/validation/cases y /api/validation/reviews', async () => {
    vi.resetModules();
    vi.doMock('@/lib/supabase/config', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseConfig: () => ({ url: 'https://example.supabase.co', anonKey: 'anon' }),
    }));
    vi.doMock('@/lib/supabase/server', () => ({
      createSupabaseServerClient: async () => ({
        auth: {
          getUser: async () => ({ data: { user: null }, error: null }),
        },
      }),
    }));

    const { GET: getCases } = await import('@/app/api/validation/cases/route');
    const { GET: getReviews, POST: postReview } = await import(
      '@/app/api/validation/reviews/route'
    );

    const casesRes = await getCases();
    expect(casesRes.status).toBe(401);

    const reviewsGetRes = await getReviews(
      new NextRequest('http://localhost/api/validation/reviews')
    );
    expect(reviewsGetRes.status).toBe(401);

    const reviewsPostRes = await postReview(
      new Request('http://localhost/api/validation/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ caseId: 'Q01' }),
      })
    );
    expect(reviewsPostRes.status).toBe(401);

    vi.doUnmock('@/lib/supabase/config');
    vi.doUnmock('@/lib/supabase/server');
    vi.resetModules();
  });
});
