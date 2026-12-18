import { randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { requireBetaApiAccess } from '@/lib/beta/auth';
import { buildSanitizedServerErrorResponse } from '@/lib/beta/telemetry';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import {
  buildRevisionChangeSummary,
  SaveHumanReviewPayloadSchema,
  type HumanReviewStatus,
  type PersistedHumanReview,
  type RevisionHistoryEntry,
  type RubricDimensionReview,
  type ValidationErrorTag,
} from '@/lib/validation/human-review';

interface RawReviewRow {
  id: string;
  case_id: string;
  benchmark_version: string;
  original_question: string;
  review_status: HumanReviewStatus;
  rubric_dimensions: RubricDimensionReview[];
  error_tags: ValidationErrorTag[];
  reviewer_notes: string;
  correction_recommendation?: string | null;
  reviewer_id: string;
  reviewer_email: string | null;
  revision_history: RevisionHistoryEntry[];
  created_at: string;
  updated_at: string;
}

function mapReviewRow(row: RawReviewRow): PersistedHumanReview {
  return {
    id: row.id,
    caseId: row.case_id,
    benchmarkVersion: row.benchmark_version,
    originalQuestion: row.original_question,
    reviewStatus: row.review_status,
    rubricDimensions: Array.isArray(row.rubric_dimensions)
      ? row.rubric_dimensions
      : [],
    errorTags: Array.isArray(row.error_tags)
      ? row.error_tags.map((t) => ({
          ...t,
          severity: t.severity ?? 'moderate',
        }))
      : [],
    reviewerNotes: row.reviewer_notes ?? '',
    correctionRecommendation: row.correction_recommendation ?? '',
    reviewerId: row.reviewer_id,
    reviewerEmail: row.reviewer_email ?? null,
    revisionHistory: Array.isArray(row.revision_history)
      ? row.revision_history
      : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function GET(request: NextRequest) {
  const correlationId = randomUUID();
  const betaGuard = await requireBetaApiAccess({ requireValidationAccess: true });
  if (!betaGuard.ok) return betaGuard.response;

  if (!isSupabaseConfigured()) {
    return Response.json(
      {
        error:
          'Supabase no está configurado. Define NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY.',
        code: 'SUPABASE_NOT_CONFIGURED',
      },
      { status: 503 }
    );
  }

  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  let user: { id: string; email?: string | null } | null = null;
  try {
    supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.getUser();
    if (!error && data.user) {
      user = data.user;
    }
  } catch {
    return Response.json(
      { error: 'No autenticado.' },
      { status: 401 }
    );
  }

  if (!user) {
    return Response.json(
      { error: 'Debes iniciar sesión para consultar las revisiones clínicas.' },
      { status: 401 }
    );
  }

  const benchmarkVersion = request.nextUrl.searchParams
    .get('benchmarkVersion')
    ?.trim();

  let query = supabase
    .from('clinical_validation_reviews')
    .select(
      'id, case_id, benchmark_version, original_question, review_status, rubric_dimensions, error_tags, reviewer_notes, correction_recommendation, reviewer_id, reviewer_email, revision_history, created_at, updated_at'
    )
    .eq('reviewer_id', user.id);

  if (benchmarkVersion) {
    query = query.eq('benchmark_version', benchmarkVersion);
  }

  const { data, error } = await query.order('case_id', { ascending: true });
  if (error) {
    return buildSanitizedServerErrorResponse({
      scope: 'ValidationReviews.GET',
      correlationId,
      error,
      publicMessage:
        'No se pudieron cargar las revisiones clínicas en este momento.',
      code: 'VALIDATION_REVIEWS_LOAD_FAILED',
    });
  }

  return Response.json({
    reviews: ((data ?? []) as RawReviewRow[]).map(mapReviewRow),
  });
}

export async function POST(request: Request) {
  const correlationId = randomUUID();
  const betaGuard = await requireBetaApiAccess({ requireValidationAccess: true });
  if (!betaGuard.ok) return betaGuard.response;

  if (!isSupabaseConfigured()) {
    return Response.json(
      {
        error:
          'Supabase no está configurado. Define NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY.',
        code: 'SUPABASE_NOT_CONFIGURED',
      },
      { status: 503 }
    );
  }

  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  let user: { id: string; email?: string | null } | null = null;
  try {
    supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.getUser();
    if (!error && data.user) {
      user = data.user;
    }
  } catch {
    return Response.json(
      { error: 'No autenticado.' },
      { status: 401 }
    );
  }

  if (!user) {
    return Response.json(
      { error: 'Debes iniciar sesión para guardar una revisión clínica humana.' },
      { status: 401 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: 'Cuerpo JSON inválido al guardar la revisión clínica.' },
      { status: 400 }
    );
  }

  const parsed = SaveHumanReviewPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          'Los datos de revisión clínica no cumplen el esquema exigido.',
      },
      { status: 400 }
    );
  }

  const payload = parsed.data;

  // Recuperar revisión previa del mismo revisor para mantener auditoría de cambios
  const { data: existingRow, error: lookupError } = await supabase
    .from('clinical_validation_reviews')
    .select('id, review_status, revision_history')
    .eq('case_id', payload.caseId)
    .eq('benchmark_version', payload.benchmarkVersion)
    .eq('reviewer_id', user.id)
    .maybeSingle();

  if (lookupError) {
    return buildSanitizedServerErrorResponse({
      scope: 'ValidationReviews.POST.lookup',
      correlationId,
      error: lookupError,
      publicMessage:
        'No se pudo verificar la revisión clínica en este momento.',
      code: 'VALIDATION_REVIEW_LOOKUP_FAILED',
    });
  }

  const previousStatus =
    (existingRow?.review_status as HumanReviewStatus | undefined) ?? null;
  const previousHistory = Array.isArray(existingRow?.revision_history)
    ? (existingRow.revision_history as RevisionHistoryEntry[])
    : [];

  const historyEntry: RevisionHistoryEntry = {
    timestamp: new Date().toISOString(),
    reviewerId: user.id,
    reviewerEmail: user.email ?? null,
    previousStatus,
    newStatus: payload.reviewStatus,
    summary: buildRevisionChangeSummary(previousStatus, payload),
  };

  const nextHistory = [...previousHistory, historyEntry].slice(-40);

  const { data: savedRow, error: upsertError } = await supabase
    .from('clinical_validation_reviews')
    .upsert(
      {
        case_id: payload.caseId,
        benchmark_version: payload.benchmarkVersion,
        original_question: payload.originalQuestion,
        review_status: payload.reviewStatus,
        rubric_dimensions: payload.rubricDimensions,
        error_tags: payload.errorTags,
        reviewer_notes: payload.reviewerNotes,
        correction_recommendation: payload.correctionRecommendation,
        reviewer_id: user.id,
        reviewer_email: user.email ?? null,
        revision_history: nextHistory,
      },
      {
        onConflict: 'case_id,benchmark_version,reviewer_id',
      }
    )
    .select(
      'id, case_id, benchmark_version, original_question, review_status, rubric_dimensions, error_tags, reviewer_notes, correction_recommendation, reviewer_id, reviewer_email, revision_history, created_at, updated_at'
    )
    .single();

  if (upsertError || !savedRow) {
    return buildSanitizedServerErrorResponse({
      scope: 'ValidationReviews.POST.upsert',
      correlationId,
      error: upsertError ?? 'error desconocido',
      publicMessage:
        'No se pudo guardar la revisión clínica en este momento.',
      code: 'VALIDATION_REVIEW_SAVE_FAILED',
    });
  }

  return Response.json(
    {
      review: mapReviewRow(savedRow as RawReviewRow),
    },
    { status: existingRow ? 200 : 201 }
  );
}
