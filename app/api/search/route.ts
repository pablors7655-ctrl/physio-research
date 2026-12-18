import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { requireBetaApiAccess } from '@/lib/beta/auth';
import {
  recordSearchTelemetrySafe,
  type OpenAlexFilterObservation,
} from '@/lib/beta/telemetry';
import { executeClinicalSearch } from '@/lib/search';
import { saveServerSearchSessionAsync } from '@/lib/search/session-store';
import { checkRateLimitAsync, getClientIp } from '@/lib/security/rate-limit';
import { getOptionalAuthenticatedUserId } from '@/lib/supabase/server';

const SearchRequestSchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, 'Introduce una pregunta clínica de al menos 3 caracteres.')
    .max(500, 'La consulta no puede superar los 500 caracteres.'),
  filters: z
    .object({
      studyTypes: z
        .array(z.enum(['systematic_review', 'clinical_trial', 'guideline']))
        .default([]),
      yearFrom: z.number().int().min(1900).max(2100).optional(),
      yearTo: z.number().int().min(1900).max(2100).optional(),
      openAccessOnly: z.boolean().default(false),
    })
    .default({
      studyTypes: [],
      openAccessOnly: false,
    }),
});

export async function POST(request: Request) {
  const startedAt = Date.now();
  const correlationId = randomUUID();
  const betaGuard = await requireBetaApiAccess();
  if (!betaGuard.ok) return betaGuard.response;

  const authenticatedUserId =
    betaGuard.context.userId ?? (await getOptionalAuthenticatedUserId());
  const clientIp = getClientIp(request);
  const rateKey = authenticatedUserId
    ? `search:user:${authenticatedUserId}`
    : `search:${clientIp}`;
  const rate = await checkRateLimitAsync(rateKey, 20, 60_000);
  if (!rate.allowed) {
    return Response.json(
      {
        error:
          'Has superado el límite temporal de búsquedas. Espera unos segundos antes de volver a intentarlo.',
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

  const parsed = SearchRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          'Parámetros de búsqueda inválidos.',
      },
      { status: 400 }
    );
  }

  const { question, filters } = parsed.data;
  if (
    filters.yearFrom !== undefined &&
    filters.yearTo !== undefined &&
    filters.yearFrom > filters.yearTo
  ) {
    return Response.json(
      {
        error:
          'El año inicial no puede ser posterior al año final en el rango seleccionado.',
      },
      { status: 400 }
    );
  }

  const openAlexObservations: OpenAlexFilterObservation[] = [];

  try {
    const payload = await executeClinicalSearch(question, filters, 15, {
      onOpenAlexFilterObserved: (obs) => {
        openAlexObservations.push(obs);
      },
    });

    const allSourcesFailed = payload.audit.sources.every(
      (s) => s.status === 'error'
    );

    if (allSourcesFailed) {
      await recordSearchTelemetrySafe({
        access: betaGuard.context,
        correlationId,
        searchId: null,
        question,
        filters,
        status: 'error',
        httpStatus: 502,
        durationMs: Date.now() - startedAt,
        errorCode: 'ALL_SOURCES_FAILED',
        errorMessage:
          'No se pudo conectar con PubMed, Europe PMC ni OpenAlex en este momento.',
        payload,
        openAlexObservations,
      });

      return Response.json(
        {
          error:
            'No se pudo conectar con PubMed, Europe PMC ni OpenAlex en este momento.',
          payload,
        },
        {
          status: 502,
          headers: { 'x-correlation-id': correlationId },
        }
      );
    }

    const searchId = await saveServerSearchSessionAsync(
      payload,
      {},
      null,
      authenticatedUserId,
      correlationId
    );

    const hasPartialSourceError = payload.audit.sources.some(
      (s) => s.status === 'error'
    );

    await recordSearchTelemetrySafe({
      access: betaGuard.context,
      correlationId,
      searchId,
      question,
      filters,
      status: hasPartialSourceError ? 'partial_error' : 'success',
      httpStatus: 200,
      durationMs: Date.now() - startedAt,
      payload,
      openAlexObservations,
    });

    return Response.json(
      {
        ...payload,
        searchId,
      },
      {
        headers: { 'x-correlation-id': correlationId },
      }
    );
  } catch (err) {
    await recordSearchTelemetrySafe({
      access: betaGuard.context,
      correlationId,
      searchId: null,
      question,
      filters,
      status: 'error',
      httpStatus: 500,
      durationMs: Date.now() - startedAt,
      errorCode: 'SEARCH_UNEXPECTED_ERROR',
      errorMessage: err,
      openAlexObservations,
    });
    throw err;
  }
}
