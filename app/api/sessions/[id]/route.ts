import { randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireBetaApiAccess } from '@/lib/beta/auth';
import { buildSanitizedServerErrorResponse } from '@/lib/beta/telemetry';
import {
  buildSessionTitle,
  rehydrateSessionDetail,
  SaveSessionPayloadSchema,
  type RawSessionClaimRow,
  type RawSessionRow,
  type RawSessionStudyRow,
} from '@/lib/persistence/sessions';
import {
  inspectServerSearchSessionAccessAsync,
  saveServerSearchSessionAsync,
} from '@/lib/search/session-store';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import type { StudyCitationRef } from '@/lib/synthesis/schema';

const SessionIdSchema = z.string().uuid('Identificador de sesión inválido.');

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const correlationId = randomUUID();
  const betaGuard = await requireBetaApiAccess({ requireAuth: true });
  if (!betaGuard.ok) return betaGuard.response;

  if (!isSupabaseConfigured()) {
    return Response.json(
      { error: 'Supabase no está configurado.' },
      { status: 503 }
    );
  }

  const { id } = await params;
  const idCheck = SessionIdSchema.safeParse(id);
  if (!idCheck.success) {
    return Response.json(
      { error: idCheck.error.issues[0]?.message ?? 'ID de sesión inválido.' },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return Response.json({ error: 'No autenticado.' }, { status: 401 });
  }

  const { data: session, error: sessionError } = await supabase
    .from('research_sessions')
    .select(
      'id, title, original_question, search_strategy, sources_consulted, clinical_synthesis, synthesis_metadata, created_at, updated_at'
    )
    .eq('id', id)
    .single();

  if (sessionError || !session) {
    return Response.json(
      { error: 'Sesión de investigación no encontrada.' },
      { status: 404 }
    );
  }

  const [
    { data: studyRows, error: studiesErr },
    { data: claimRows, error: claimsErr },
  ] = await Promise.all([
    supabase
      .from('session_studies')
      .select(
        'study_key, citation_number, study_data, full_text_sections, sort_order'
      )
      .eq('session_id', id)
      .order('sort_order', { ascending: true }),
    supabase
      .from('session_claims')
      .select(
        'claim_id, claim_text, supporting_study_ids, contradicting_study_ids, evidence_relationship, source_location, source_sections, evidence_excerpt, confidence_or_uncertainty, explanation, sort_order'
      )
      .eq('session_id', id)
      .order('sort_order', { ascending: true }),
  ]);

  if (studiesErr || claimsErr) {
    return buildSanitizedServerErrorResponse({
      scope: 'SessionsById.GET',
      correlationId,
      error: studiesErr ?? claimsErr,
      publicMessage: 'Error al recuperar los detalles de la sesión.',
      code: 'SESSION_DETAIL_FAILED',
    });
  }

  const detail = rehydrateSessionDetail(
    session as unknown as RawSessionRow,
    (studyRows ?? []) as unknown as RawSessionStudyRow[],
    (claimRows ?? []) as unknown as RawSessionClaimRow[]
  );

  // Hidratar vinculado estrictamente a user.id en el almacén del servidor
  const searchId = await saveServerSearchSessionAsync(
    detail.searchResult,
    detail.fullTextByStudyId,
    detail.synthesis,
    user.id
  );
  detail.searchResult.searchId = searchId;

  return Response.json({ session: detail });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const correlationId = randomUUID();
  const betaGuard = await requireBetaApiAccess({ requireAuth: true });
  if (!betaGuard.ok) return betaGuard.response;

  if (!isSupabaseConfigured()) {
    return Response.json(
      { error: 'Supabase no está configurado.' },
      { status: 503 }
    );
  }

  const { id } = await params;
  const idCheck = SessionIdSchema.safeParse(id);
  if (!idCheck.success) {
    return Response.json(
      { error: idCheck.error.issues[0]?.message ?? 'ID de sesión inválido.' },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return Response.json({ error: 'No autenticado.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'JSON inválido.' }, { status: 400 });
  }

  const parsed = SaveSessionPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? 'Datos inválidos.' },
      { status: 400 }
    );
  }

  const { searchId, title } = parsed.data;
  const access = await inspectServerSearchSessionAccessAsync(searchId, user.id);
  if (access.status === 'forbidden') {
    return Response.json(
      {
        error: 'No tienes permiso para asociar una búsqueda de otro usuario.',
        code: 'SEARCH_SESSION_FORBIDDEN',
      },
      { status: 403 }
    );
  }
  if (access.status === 'not_found') {
    return Response.json(
      {
        error:
          'La búsqueda asociada expiró o no existe en el servidor. Recarga la sesión o ejecuta la búsqueda de nuevo.',
        code: 'SEARCH_SESSION_NOT_FOUND',
      },
      { status: 404 }
    );
  }
  const serverRecord = access.record;

  const { searchResult, fullTextByStudyId } = serverRecord;
  const synthesis = serverRecord.latestSynthesis;
  const sessionTitle = buildSessionTitle(
    searchResult.strategy.originalQuestion,
    title
  );

  const { data: updatedSession, error: updateError } = await supabase
    .from('research_sessions')
    .update({
      title: sessionTitle,
      search_strategy: searchResult.strategy,
      sources_consulted: searchResult.audit,
      clinical_synthesis: synthesis ? synthesis.clinical_synthesis : null,
      synthesis_metadata: synthesis
        ? {
            study_citations: synthesis.study_citations,
            metadata: synthesis.metadata,
          }
        : null,
    })
    .eq('id', id)
    .select('id, title, created_at, updated_at')
    .single();

  if (updateError || !updatedSession) {
    return Response.json(
      { error: 'No se pudo actualizar la sesión guardada.' },
      { status: 404 }
    );
  }

  // Sincronizar estudios y afirmaciones con comprobación explícita de errores
  const [{ error: delStudiesErr }, { error: delClaimsErr }] =
    await Promise.all([
      supabase.from('session_studies').delete().eq('session_id', id),
      supabase.from('session_claims').delete().eq('session_id', id),
    ]);

  if (delStudiesErr || delClaimsErr) {
    return buildSanitizedServerErrorResponse({
      scope: 'SessionsById.PATCH.cleanup',
      correlationId,
      error: delStudiesErr ?? delClaimsErr,
      publicMessage: 'No se pudo actualizar la sesión en este momento.',
      code: 'SESSION_CLEANUP_FAILED',
    });
  }

  const citationMap = new Map<string, number>();
  if (synthesis) {
    for (const ref of synthesis.study_citations as StudyCitationRef[]) {
      citationMap.set(ref.studyId, ref.citationNumber);
    }
  }

  if (searchResult.studies.length > 0) {
    const { error: insStudiesErr } = await supabase
      .from('session_studies')
      .insert(
        searchResult.studies.map((study, index) => ({
          session_id: id,
          user_id: user.id,
          study_key: study.id,
          citation_number: citationMap.get(study.id) ?? null,
          study_data: study,
          full_text_sections: fullTextByStudyId[study.id] ?? null,
          sort_order: index,
        }))
      );

    if (insStudiesErr) {
      return buildSanitizedServerErrorResponse({
        scope: 'SessionsById.PATCH.studies',
        correlationId,
        error: insStudiesErr,
        publicMessage: 'No se pudieron actualizar los estudios de la sesión.',
        code: 'SESSION_STUDIES_UPDATE_FAILED',
      });
    }
  }

  if (synthesis && synthesis.claims.length > 0) {
    const { error: insClaimsErr } = await supabase
      .from('session_claims')
      .insert(
        synthesis.claims.map((claim, index) => ({
          session_id: id,
          user_id: user.id,
          claim_id: claim.claim_id,
          claim_text: claim.claim_text,
          supporting_study_ids: claim.supporting_study_ids,
          contradicting_study_ids: claim.contradicting_study_ids,
          evidence_relationship: claim.evidence_relationship,
          source_location: claim.source_location,
          source_sections: claim.source_sections ?? [],
          evidence_excerpt: claim.evidence_excerpt ?? null,
          confidence_or_uncertainty: claim.confidence_or_uncertainty,
          explanation: claim.explanation,
          sort_order: index,
        }))
      );

    if (insClaimsErr) {
      return buildSanitizedServerErrorResponse({
        scope: 'SessionsById.PATCH.claims',
        correlationId,
        error: insClaimsErr,
        publicMessage:
          'No se pudieron actualizar las afirmaciones de la sesión.',
        code: 'SESSION_CLAIMS_UPDATE_FAILED',
      });
    }
  }

  return Response.json({
    session: {
      id: updatedSession.id,
      title: updatedSession.title,
      originalQuestion: searchResult.strategy.originalQuestion,
      studiesCount: searchResult.studies.length,
      claimsCount: synthesis?.claims.length ?? 0,
      hasSynthesis: synthesis !== null,
      createdAt: updatedSession.created_at,
      updatedAt: updatedSession.updated_at,
    },
  });
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const correlationId = randomUUID();
  const betaGuard = await requireBetaApiAccess({ requireAuth: true });
  if (!betaGuard.ok) return betaGuard.response;

  if (!isSupabaseConfigured()) {
    return Response.json(
      { error: 'Supabase no está configurado.' },
      { status: 503 }
    );
  }

  const { id } = await params;
  const idCheck = SessionIdSchema.safeParse(id);
  if (!idCheck.success) {
    return Response.json(
      { error: idCheck.error.issues[0]?.message ?? 'ID de sesión inválido.' },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return Response.json({ error: 'No autenticado.' }, { status: 401 });
  }

  const { data: deletedRows, error } = await supabase
    .from('research_sessions')
    .delete()
    .eq('id', id)
    .select('id');

  if (error) {
    return buildSanitizedServerErrorResponse({
      scope: 'SessionsById.DELETE',
      correlationId,
      error,
      publicMessage: 'No se pudo eliminar la sesión en este momento.',
      code: 'SESSION_DELETE_FAILED',
    });
  }

  if (!deletedRows || deletedRows.length === 0) {
    return Response.json(
      { error: 'Sesión no encontrada o sin permiso para eliminarla.' },
      { status: 404 }
    );
  }

  return Response.json({ deleted: true });
}
