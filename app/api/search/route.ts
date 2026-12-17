import { z } from 'zod';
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
  const authenticatedUserId = await getOptionalAuthenticatedUserId();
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

  const payload = await executeClinicalSearch(question, filters);

  const allSourcesFailed = payload.audit.sources.every(
    (s) => s.status === 'error'
  );

  if (allSourcesFailed) {
    return Response.json(
      {
        error:
          'No se pudo conectar con PubMed, Europe PMC ni OpenAlex en este momento.',
        payload,
      },
      { status: 502 }
    );
  }

  const searchId = await saveServerSearchSessionAsync(
    payload,
    {},
    null,
    authenticatedUserId
  );
  return Response.json({
    ...payload,
    searchId,
  });
}
