import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { requireBetaApiAccess } from '@/lib/beta/auth';
import {
  recordSynthesisTelemetrySafe,
  sanitizeErrorForTelemetry,
} from '@/lib/beta/telemetry';
import { enrichTopStudiesWithOpenAccessFullText } from '@/lib/retrieval/full-text';
import {
  attachFullTextToServerSearchAsync,
  attachSynthesisToServerSearchAsync,
  inspectServerSearchSessionAccessAsync,
} from '@/lib/search/session-store';
import { checkRateLimitAsync, getClientIp } from '@/lib/security/rate-limit';
import { getOptionalAuthenticatedUserId } from '@/lib/supabase/server';
import {
  generateClinicalSynthesis,
  InsufficientEvidenceError,
  SynthesisConfigError,
} from '@/lib/synthesis';

const SynthesizeRequestSchema = z
  .object({
    searchId: z
      .string()
      .uuid('Se requiere un identificador válido de búsqueda del servidor.'),
    studyIds: z.array(z.string().min(1)).max(30).optional(),
  })
  .strict();

export async function POST(request: Request) {
  const startedAt = Date.now();
  const correlationId = randomUUID();
  const betaGuard = await requireBetaApiAccess();
  if (!betaGuard.ok) return betaGuard.response;

  const authenticatedUserId =
    betaGuard.context.userId ?? (await getOptionalAuthenticatedUserId());

  if (
    process.env.REQUIRE_AUTH_FOR_SYNTHESIS === 'true' &&
    !authenticatedUserId
  ) {
    return Response.json(
      {
        error:
          'Debes iniciar sesión para generar síntesis clínicas con Gemini.',
        code: 'AUTH_REQUIRED_FOR_SYNTHESIS',
      },
      { status: 401 }
    );
  }

  const clientIp = getClientIp(request);
  const rateKey = authenticatedUserId
    ? `synthesize:user:${authenticatedUserId}`
    : `synthesize:ip:${clientIp}`;
  const rateLimit = authenticatedUserId ? 15 : 6;
  const rate = await checkRateLimitAsync(rateKey, rateLimit, 60_000);

  if (!rate.allowed) {
    return Response.json(
      {
        error:
          'Has alcanzado el límite temporal de solicitudes de síntesis. Espera unos segundos.',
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
      { error: 'Cuerpo JSON inválido en la solicitud.' },
      { status: 400 }
    );
  }

  const parsed = SynthesizeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          'Parámetros inválidos: la síntesis solo acepta un searchId emitido por el servidor.',
      },
      { status: 400 }
    );
  }

  const access = await inspectServerSearchSessionAccessAsync(
    parsed.data.searchId,
    authenticatedUserId
  );
  if (access.status === 'forbidden') {
    await recordSynthesisTelemetrySafe({
      access: betaGuard.context,
      correlationId,
      searchId: parsed.data.searchId,
      status: 'error',
      httpStatus: 403,
      durationMs: Date.now() - startedAt,
      errorCode: 'SEARCH_SESSION_FORBIDDEN',
      errorMessage: 'Intento de sintetizar una búsqueda perteneciente a otro usuario.',
    });
    return Response.json(
      {
        error: 'No tienes permiso para sintetizar una búsqueda perteneciente a otro usuario.',
        code: 'SEARCH_SESSION_FORBIDDEN',
      },
      { status: 403 }
    );
  }
  if (access.status === 'not_found') {
    await recordSynthesisTelemetrySafe({
      access: betaGuard.context,
      correlationId,
      searchId: parsed.data.searchId,
      status: 'error',
      httpStatus: 404,
      durationMs: Date.now() - startedAt,
      errorCode: 'SEARCH_SESSION_NOT_FOUND',
      errorMessage: 'Sesión de búsqueda no encontrada o expirada.',
    });
    return Response.json(
      {
        error:
          'La búsqueda indicada no existe o ha expirado en el servidor. Vuelve a ejecutar la búsqueda.',
        code: 'SEARCH_SESSION_NOT_FOUND',
      },
      { status: 404 }
    );
  }
  const serverRecord = access.record;

  const serverStudies = serverRecord.searchResult.studies;
  let selectedStudies = serverStudies;

  if (parsed.data.studyIds && parsed.data.studyIds.length > 0) {
    const requestedSet = new Set(parsed.data.studyIds);
    const matched = serverStudies.filter((s) => requestedSet.has(s.id));
    if (matched.length !== requestedSet.size) {
      await recordSynthesisTelemetrySafe({
        access: betaGuard.context,
        correlationId,
        searchId: parsed.data.searchId,
        status: 'error',
        httpStatus: 400,
        durationMs: Date.now() - startedAt,
        errorCode: 'INVALID_STUDY_IDS',
        errorMessage: 'Identificadores de estudio ajenos a la búsqueda del servidor.',
      });
      return Response.json(
        {
          error:
            'Se detectaron identificadores de estudio ajenos a la búsqueda original del servidor.',
          code: 'INVALID_STUDY_IDS',
        },
        { status: 400 }
      );
    }
    selectedStudies = matched;
  }

  let fullTextAudit: {
    attempted: number;
    succeededOpen: number;
    partial: number;
    notAccessible: number;
    failed: number;
    provenanceByStudyId: Record<string, unknown>;
  } | null = null;

  try {
    const apiKey =
      process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? process.env.GEMINI_API_KEY;
    let studiesForSynthesis = selectedStudies;
    let fullTextForSynthesis = serverRecord.fullTextByStudyId;

    if (apiKey && apiKey.trim()) {
      const enrichment = await enrichTopStudiesWithOpenAccessFullText(
        selectedStudies,
        serverRecord.fullTextByStudyId,
        {
          maxStudiesToFetch: 5,
          concurrency: 3,
          timeoutMs: 4500,
          maxRetries: 1,
          maxTotalBudgetMs: 10000,
        }
      );

      studiesForSynthesis = enrichment.updatedStudies;
      fullTextForSynthesis = enrichment.fullTextByStudyId;
      fullTextAudit = {
        ...enrichment.stats,
        provenanceByStudyId: enrichment.provenanceByStudyId,
      };

      // Persistir procedencia, estados de fallo/inaccesibilidad y secciones descargadas en el servidor
      for (const updated of enrichment.updatedStudies) {
        const prov = enrichment.provenanceByStudyId[updated.id];
        if (!prov) continue;
        await attachFullTextToServerSearchAsync(
          parsed.data.searchId,
          updated.id,
          enrichment.fullTextByStudyId[updated.id] ?? [],
          prov,
          authenticatedUserId
        );
      }
    }

    const synthesis = await generateClinicalSynthesis(
      serverRecord.searchResult.strategy.originalQuestion,
      studiesForSynthesis,
      fullTextForSynthesis
    );
    await attachSynthesisToServerSearchAsync(
      parsed.data.searchId,
      synthesis,
      authenticatedUserId
    );

    await recordSynthesisTelemetrySafe({
      access: betaGuard.context,
      correlationId,
      searchId: parsed.data.searchId,
      status: 'success',
      httpStatus: 200,
      durationMs: Date.now() - startedAt,
      studiesSelectedCount: selectedStudies.length,
      fullTextAudit,
      synthesis,
    });

    return Response.json(
      {
        ...synthesis,
        ...(fullTextAudit ? { fullTextAudit } : {}),
      },
      {
        headers: { 'x-correlation-id': correlationId },
      }
    );
  } catch (err) {
    if (err instanceof SynthesisConfigError) {
      await recordSynthesisTelemetrySafe({
        access: betaGuard.context,
        correlationId,
        searchId: parsed.data.searchId,
        status: 'error',
        httpStatus: 503,
        durationMs: Date.now() - startedAt,
        errorCode: 'MISSING_GEMINI_API_KEY',
        errorMessage: err,
        studiesSelectedCount: selectedStudies.length,
        fullTextAudit,
      });
      return Response.json(
        {
          error: 'El servicio de síntesis clínica no está disponible en este momento.',
          code: 'SYNTHESIS_UNAVAILABLE',
        },
        {
          status: 503,
          headers: { 'x-correlation-id': correlationId },
        }
      );
    }
    if (err instanceof InsufficientEvidenceError) {
      await recordSynthesisTelemetrySafe({
        access: betaGuard.context,
        correlationId,
        searchId: parsed.data.searchId,
        status: 'error',
        httpStatus: 422,
        durationMs: Date.now() - startedAt,
        errorCode: 'INSUFFICIENT_EVIDENCE',
        errorMessage: err,
        studiesSelectedCount: selectedStudies.length,
        fullTextAudit,
      });
      return Response.json(
        {
          error: err.message,
          code: 'INSUFFICIENT_EVIDENCE',
        },
        { status: 422 }
      );
    }

    const sanitizedError = sanitizeErrorForTelemetry(err);
    if (process.env.NODE_ENV !== 'test' && sanitizedError) {
      console.warn(
        `[PhysioResearch][Synthesize] Error interno (${correlationId}): ${sanitizedError}`
      );
    }

    await recordSynthesisTelemetrySafe({
      access: betaGuard.context,
      correlationId,
      searchId: parsed.data.searchId,
      status: 'error',
      httpStatus: 502,
      durationMs: Date.now() - startedAt,
      errorCode: 'SYNTHESIS_FAILED',
      errorMessage: err,
      studiesSelectedCount: selectedStudies.length,
      fullTextAudit,
    });

    return Response.json(
      {
        error:
          'No se pudo generar la síntesis clínica en este momento. Inténtalo de nuevo más tarde.',
        code: 'SYNTHESIS_FAILED',
      },
      {
        status: 502,
        headers: { 'x-correlation-id': correlationId },
      }
    );
  }
}
