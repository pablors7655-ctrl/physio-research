import { z } from 'zod';
import { requireBetaApiAccess } from '@/lib/beta/auth';
import { fetchVerifiedEuropePmcFullText } from '@/lib/retrieval/full-text';
import {
  attachFullTextToServerSearchAsync,
  inspectServerSearchSessionAccessAsync,
} from '@/lib/search/session-store';
import { checkRateLimitAsync, getClientIp } from '@/lib/security/rate-limit';
import { getOptionalAuthenticatedUserId } from '@/lib/supabase/server';

const FullTextRequestSchema = z.object({
  searchId: z
    .string()
    .uuid('Se requiere un identificador válido de búsqueda del servidor.'),
  studyId: z.string().trim().min(1, 'Se requiere el identificador del estudio.'),
});

export async function POST(request: Request) {
  const betaGuard = await requireBetaApiAccess();
  if (!betaGuard.ok) return betaGuard.response;

  const authenticatedUserId =
    betaGuard.context.userId ?? (await getOptionalAuthenticatedUserId());
  const clientIp = getClientIp(request);
  const rateKey = authenticatedUserId
    ? `fulltext:user:${authenticatedUserId}`
    : `fulltext:${clientIp}`;
  const rate = await checkRateLimitAsync(rateKey, 20, 60_000);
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
  const access = await inspectServerSearchSessionAccessAsync(
    searchId,
    authenticatedUserId
  );
  if (access.status === 'forbidden') {
    return Response.json(
      {
        error: 'No tienes permiso para acceder a esta búsqueda de otro usuario.',
        code: 'SEARCH_SESSION_FORBIDDEN',
      },
      { status: 403 }
    );
  }
  if (access.status === 'not_found') {
    return Response.json(
      {
        error:
          'La sesión de búsqueda ha expirado o no existe en el servidor. Ejecuta la búsqueda de nuevo.',
        code: 'SEARCH_SESSION_NOT_FOUND',
      },
      { status: 404 }
    );
  }
  const serverRecord = access.record;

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

  if (
    !study.pmcid &&
    !study.pmid &&
    !study.doi &&
    !study.openAccess.isOpenAccess &&
    !study.openAccess.pmcOpenAccess
  ) {
    return Response.json(
      {
        error:
          'Este estudio no dispone de identificadores (PMCID/PMID/DOI) para verificar texto completo Open Access en Europe PMC.',
      },
      { status: 422 }
    );
  }

  const result = await fetchVerifiedEuropePmcFullText(study);
  const updatedStudy = await attachFullTextToServerSearchAsync(
    searchId,
    studyId,
    result.sections,
    result.provenance,
    authenticatedUserId
  );

  if (result.provenance.status === 'not_accessible') {
    return Response.json(
      {
        error:
          result.provenance.failureReason ??
          'Este estudio no dispone de texto completo Open Access legalmente accesible en Europe PMC.',
        provenance: result.provenance,
      },
      { status: 422 }
    );
  }

  if (result.provenance.status === 'retrieval_failed') {
    return Response.json(
      {
        error:
          result.provenance.failureReason ??
          'Fallo al descargar o verificar la identidad del texto completo en Europe PMC.',
        provenance: result.provenance,
      },
      { status: 502 }
    );
  }

  return Response.json({
    studyId,
    pmcid: result.provenance.pmcid,
    consultationScope: updatedStudy?.consultationScope ?? study.consultationScope,
    provenance: result.provenance,
    sections: result.sections,
  });
}
