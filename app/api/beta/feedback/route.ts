import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { buildInternalUserId, requireBetaApiAccess } from '@/lib/beta/auth';
import {
  reportInvalidTelemetrySaltOnce,
  validateTelemetrySalt,
} from '@/lib/beta/salt';
import {
  isFeedbackCommentStorageEnabled,
  sanitizeErrorForTelemetry,
  sanitizeFeedbackCommentForTelemetry,
} from '@/lib/beta/telemetry';
import { inspectServerSearchSessionAccessAsync } from '@/lib/search/session-store';
import { checkRateLimitAsync } from '@/lib/security/rate-limit';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from '@/lib/supabase/server';

const VALID_DOI_REGEX = /^10\.\d{4,9}\/[^\s<>"{}|\\^`@]+$/;
const VALID_PMID_REGEX = /^\d{1,12}$/;
const VALID_STUDY_ID_REGEX =
  /^(?:pmid:\d{1,12}|doi:10\.\d{4,9}\/[^\s<>"{}|\\^`@]+|pmcid:PMC\d{1,12}|record:\d{1,10})$/;

const FeedbackPayloadSchema = z
  .object({
    searchId: z
      .string()
      .uuid('Se requiere un searchId válido en formato UUID.'),
    targetType: z
      .enum(['search', 'synthesis', 'study', 'general'])
      .default('search'),
    studyId: z
      .string()
      .trim()
      .min(1)
      .max(180)
      .regex(
        VALID_STUDY_ID_REGEX,
        'Identificador de estudio (studyId) con formato inválido.'
      )
      .optional(),
    pmid: z
      .string()
      .trim()
      .max(12)
      .regex(VALID_PMID_REGEX, 'PMID inválido: debe contener solo dígitos.')
      .optional(),
    doi: z
      .string()
      .trim()
      .min(7)
      .max(160)
      .regex(
        VALID_DOI_REGEX,
        'DOI inválido: debe seguir el formato estándar (p. ej. 10.1000/abc).'
      )
      .optional(),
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
      {
        error: `No se pudo cargar tu feedback: ${sanitizeErrorForTelemetry(error.message) ?? 'error interno'}`,
      },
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

  const saltValidation = validateTelemetrySalt();
  const internalUserId = buildInternalUserId(userId);
  if (!saltValidation.valid || !internalUserId) {
    if (!saltValidation.valid) {
      reportInvalidTelemetrySaltOnce(saltValidation.reason);
    }
    return Response.json(
      {
        error:
          'No es posible guardar feedback de forma segura porque falta o es inválida la configuración de pseudonimización en el servidor.',
        code: 'TELEMETRY_SALT_UNCONFIGURED',
      },
      { status: 503 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return Response.json(
      {
        error:
          'Falta SUPABASE_SERVICE_ROLE_KEY en el servidor para registrar feedback de forma segura.',
        code: 'MISSING_SERVICE_ROLE_KEY',
      },
      { status: 503 }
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

  if (sessionAccess.status === 'ok') {
    if (
      payload.studyId &&
      !sessionAccess.record.searchResult.studies.some(
        (s) => s.id === payload.studyId
      )
    ) {
      return Response.json(
        {
          error:
            'El identificador de estudio (studyId) indicado no pertenece a los resultados de esta búsqueda.',
          code: 'INVALID_STUDY_ID',
        },
        { status: 400 }
      );
    }
  } else {
    // Sesión efímera expirada o no encontrada: verificar propiedad en telemetría
    const { data: telemetryOwner, error: telemetryLookupError } = await admin
      .from('beta_telemetry_events')
      .select('user_id')
      .eq('search_id', payload.searchId)
      .limit(1)
      .maybeSingle();

    if (telemetryLookupError || !telemetryOwner || !telemetryOwner.user_id) {
      return Response.json(
        {
          error: 'No existe ninguna búsqueda registrada con ese searchId.',
          code: 'SEARCH_SESSION_NOT_FOUND',
        },
        { status: 404 }
      );
    }

    if (telemetryOwner.user_id !== userId) {
      return Response.json(
        {
          error:
            'No tienes permiso para asociar feedback a una búsqueda de otro usuario.',
          code: 'SEARCH_SESSION_FORBIDDEN',
        },
        { status: 403 }
      );
    }

    if (payload.studyId) {
      return Response.json(
        {
          error:
            'No es posible verificar la pertenencia del studyId porque la sesión de búsqueda ha expirado; envía el feedback sin studyId o vuelve a ejecutar la búsqueda.',
          code: 'STUDY_MEMBERSHIP_UNVERIFIABLE',
        },
        { status: 400 }
      );
    }
  }

  const actorRole =
    betaGuard.context.role === 'owner' ? 'owner' : 'participant';
  const storeComments = isFeedbackCommentStorageEnabled();
  const persistedComment = storeComments
    ? sanitizeFeedbackCommentForTelemetry(payload.comment)
    : '';

  const { data: inserted, error } = await admin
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
      comment: persistedComment,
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
        commentStored: storeComments,
        createdAt: inserted.created_at,
        updatedAt: inserted.updated_at,
      },
    },
    { status: 201 }
  );
}
