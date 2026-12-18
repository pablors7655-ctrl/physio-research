import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireBetaApiAccess } from '@/lib/beta/auth';
import { sanitizeErrorForTelemetry } from '@/lib/beta/telemetry';
import { inspectServerSearchSessionAccessAsync } from '@/lib/search/session-store';
import { checkRateLimitAsync } from '@/lib/security/rate-limit';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from '@/lib/supabase/server';

const FeedbackPayloadSchema = z
  .object({
    searchId: z
      .string()
      .uuid('Se requiere un searchId válido en formato UUID.'),
    targetType: z
      .enum(['search', 'synthesis', 'study', 'general'])
      .default('search'),
    studyId: z.string().trim().min(1).max(120).optional(),
    pmid: z
      .string()
      .trim()
      .max(32)
      .regex(/^[A-Za-z0-9_-]+$/, 'PMID inválido.')
      .optional(),
    doi: z.string().trim().min(3).max(160).optional(),
    rating: z
      .enum(['helpful', 'partially_helpful', 'not_helpful', 'issue_reported'])
      .optional(),
    score: z.number().int().min(1).max(5).optional(),
    category: z
      .enum([
        'relevance',
        'synthesis_quality',
        'missing_evidence',
        'full_text',
        'ui_ux',
        'bug',
        'other',
      ])
      .optional(),
    comment: z.string().trim().max(2000).default(''),
  })
  .refine(
    (data) =>
      Boolean(
        data.rating !== undefined ||
          data.score !== undefined ||
          data.comment.trim().length > 0
      ),
    {
      message:
        'Debes indicar al menos una valoración, puntuación o comentario.',
    }
  );

function sanitizeFeedbackComment(raw: string): string {
  return raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
}

export async function GET(request: NextRequest) {
  const betaGuard = await requireBetaApiAccess({ requireAuth: true });
  if (!betaGuard.ok) return betaGuard.response;

  if (!isSupabaseConfigured()) {
    return Response.json(
      {
        error: 'Supabase no está configurado en este entorno.',
        code: 'SUPABASE_NOT_CONFIGURED',
      },
      { status: 503 }
    );
  }

  const userId = betaGuard.context.userId;
  if (!userId) {
    return Response.json(
      { error: 'Debes iniciar sesión para consultar tu feedback.' },
      { status: 401 }
    );
  }

  const searchIdParam = request.nextUrl.searchParams.get('searchId')?.trim();
  if (searchIdParam && !z.string().uuid().safeParse(searchIdParam).success) {
    return Response.json(
      { error: 'El parámetro searchId debe ser un UUID válido.' },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  let query = supabase
    .from('beta_feedback')
    .select(
      'id, search_id, target_type, study_id, pmid, doi, rating, score, category, comment, created_at, updated_at'
    )
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(50);

  if (searchIdParam) {
    query = query.eq('search_id', searchIdParam);
  }

  const { data, error } = await query;
  if (error) {
    return Response.json(
      { error: `No se pudo cargar tu feedback: ${error.message}` },
      { status: 500 }
    );
  }

  return Response.json({
    feedback: (data ?? []).map((row) => ({
      id: row.id,
      searchId: row.search_id,
      targetType: row.target_type,
      studyId: row.study_id,
      pmid: row.pmid,
      doi: row.doi,
      rating: row.rating,
      score: row.score,
      category: row.category,
      comment: row.comment,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    })),
  });
}

export async function POST(request: Request) {
  const betaGuard = await requireBetaApiAccess({ requireAuth: true });
  if (!betaGuard.ok) return betaGuard.response;

  if (!isSupabaseConfigured()) {
    return Response.json(
      {
        error: 'Supabase no está configurado en este entorno.',
        code: 'SUPABASE_NOT_CONFIGURED',
      },
      { status: 503 }
    );
  }

  const userId = betaGuard.context.userId;
  if (!userId) {
    return Response.json(
      { error: 'Debes iniciar sesión para enviar feedback.' },
      { status: 401 }
    );
  }

  const rate = await checkRateLimitAsync(`beta:feedback:${userId}`, 20, 60_000);
  if (!rate.allowed) {
    return Response.json(
      {
        error:
          'Has enviado demasiados envíos de feedback seguidos. Espera unos segundos.',
      },
      {
        status: 429,
        headers: { 'Retry-After': String(rate.retryAfterSeconds) },
      }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: 'Cuerpo JSON inválido al enviar feedback.' },
      { status: 400 }
    );
  }

  const parsed = FeedbackPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          'Los datos del feedback no son válidos.',
      },
      { status: 400 }
    );
  }

  const payload = parsed.data;
  const sessionAccess = await inspectServerSearchSessionAccessAsync(
    payload.searchId,
    userId
  );

  if (sessionAccess.status === 'forbidden') {
    return Response.json(
      {
        error:
          'No tienes permiso para asociar feedback a una búsqueda de otro usuario.',
        code: 'SEARCH_SESSION_FORBIDDEN',
      },
      { status: 403 }
    );
  }

  // Si la sesión efímera ya expiró (>2h), verificar si el search_id pertenece a otro usuario en telemetría
  if (sessionAccess.status === 'not_found') {
    const admin = createSupabaseAdminClient();
    if (admin) {
      const { data: telemetryOwner } = await admin
        .from('beta_telemetry_events')
        .select('user_id')
        .eq('search_id', payload.searchId)
        .limit(1)
        .maybeSingle();

      if (
        telemetryOwner &&
        telemetryOwner.user_id &&
        telemetryOwner.user_id !== userId
      ) {
        return Response.json(
          {
            error:
              'No tienes permiso para asociar feedback a una búsqueda de otro usuario.',
            code: 'SEARCH_SESSION_FORBIDDEN',
          },
          { status: 403 }
        );
      }
    }
  }

  const actorRole =
    betaGuard.context.role === 'owner' ? 'owner' : 'participant';
  const internalUserId = betaGuard.context.internalUserId ?? 'usr_unknown';

  const supabase = await createSupabaseServerClient();
  const { data: inserted, error } = await supabase
    .from('beta_feedback')
    .insert({
      user_id: userId,
      internal_user_id: internalUserId,
      actor_role: actorRole,
      search_id: payload.searchId,
      target_type: payload.targetType,
      study_id: payload.studyId ?? null,
      pmid: payload.pmid ?? null,
      doi: payload.doi ?? null,
      rating: payload.rating ?? null,
      score: payload.score ?? null,
      category: payload.category ?? null,
      comment: sanitizeFeedbackComment(payload.comment),
    })
    .select(
      'id, search_id, target_type, study_id, pmid, doi, rating, score, category, comment, created_at, updated_at'
    )
    .single();

  if (error || !inserted) {
    return Response.json(
      {
        error: `No se pudo guardar el feedback: ${sanitizeErrorForTelemetry(error?.message) ?? 'error desconocido'}`,
      },
      { status: 500 }
    );
  }

  return Response.json(
    {
      feedback: {
        id: inserted.id,
        searchId: inserted.search_id,
        targetType: inserted.target_type,
        studyId: inserted.study_id,
        pmid: inserted.pmid,
        doi: inserted.doi,
        rating: inserted.rating,
        score: inserted.score,
        category: inserted.category,
        comment: inserted.comment,
        createdAt: inserted.created_at,
        updatedAt: inserted.updated_at,
      },
    },
    { status: 201 }
  );
}
