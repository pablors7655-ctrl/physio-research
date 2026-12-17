import { z } from 'zod';
import { fetchEuropePmcOpenAccessFullText } from '@/lib/retrieval/full-text';
import {
  attachFullTextToServerSearchAsync,
  getServerSearchSessionAsync,
} from '@/lib/search/session-store';
import { checkRateLimitAsync, getClientIp } from '@/lib/security/rate-limit';

const FullTextRequestSchema = z.object({
  searchId: z
    .string()
    .uuid('Se requiere un identificador válido de búsqueda del servidor.'),
  studyId: z.string().trim().min(1, 'Se requiere el identificador del estudio.'),
});

export async function POST(request: Request) {
  const clientIp = getClientIp(request);
  const rate = await checkRateLimitAsync(`fulltext:${clientIp}`, 20, 60_000);
  if (!rate.allowed) {
    return Response.json(
      {
        error:
          'Límite temporal alcanzado para consultas de texto completo. Inténtalo de nuevo en unos segundos.',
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

  const parsed = FullTextRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          'Parámetros inválidos para consultar texto completo.',
      },
      { status: 400 }
    );
  }

  const { searchId, studyId } = parsed.data;
  const serverRecord = await getServerSearchSessionAsync(searchId);
  if (!serverRecord) {
    return Response.json(
      {
        error:
          'La sesión de búsqueda ha expirado o no existe en el servidor. Ejecuta la búsqueda de nuevo.',
        code: 'SEARCH_SESSION_NOT_FOUND',
      },
      { status: 404 }
    );
  }

  const study = serverRecord.searchResult.studies.find((s) => s.id === studyId);
  if (!study) {
    return Response.json(
      {
        error:
          'El estudio solicitado no pertenece a esta búsqueda del servidor.',
      },
      { status: 404 }
    );
  }

  if (!study.pmcid || (!study.openAccess.isOpenAccess && !study.openAccess.pmcOpenAccess)) {
    return Response.json(
      {
        error:
          'Este estudio no dispone de PMCID Open Access verificado para descarga XML en Europe PMC.',
      },
      { status: 422 }
    );
  }

  try {
    const sections = await fetchEuropePmcOpenAccessFullText(study.pmcid);
    const updatedStudy = await attachFullTextToServerSearchAsync(
      searchId,
      studyId,
      sections
    );

    return Response.json({
      studyId,
      pmcid: study.pmcid.toUpperCase(),
      consultationScope: updatedStudy?.consultationScope ?? 'full_text_open',
      sections,
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'No se pudo obtener el texto completo abierto desde Europe PMC.';
    return Response.json({ error: message }, { status: 502 });
  }
}
