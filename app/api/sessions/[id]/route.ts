import type { NextRequest } from 'next/server';
import {
  buildSessionTitle,
  rehydrateSessionDetail,
  SaveSessionPayloadSchema,
  type RawSessionClaimRow,
  type RawSessionRow,
  type RawSessionStudyRow,
} from '@/lib/persistence/sessions';
import {
  getServerSearchSessionAsync,
  saveServerSearchSessionAsync,
} from '@/lib/search/session-store';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import type { StudyCitationRef } from '@/lib/synthesis/schema';

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!isSupabaseConfigured()) {
    return Response.json(
      { error: 'Supabase no está configurado.' },
      { status: 503 }
    );
  }

  const { id } = await params;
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

  const [{ data: studyRows, error: studiesErr }, { data: claimRows, error: claimsErr }] =
    await Promise.all([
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
    return Response.json(
      { error: 'Error al recuperar los detalles de la sesión.' },
      { status: 500 }
    );
  }

  const detail = rehydrateSessionDetail(
    session as unknown as RawSessionRow,
    (studyRows ?? []) as unknown as RawSessionStudyRow[],
    (claimRows ?? []) as unknown as RawSessionClaimRow[]
  );

  // Hidratar en el almacén del servidor para que síntesis y texto completo posteriores
  // usen un searchId verificado del servidor sin confiar en payloads del cliente.
  const searchId = await saveServerSearchSessionAsync(
    detail.searchResult,
    detail.fullTextByStudyId,
    detail.synthesis
  );
  detail.searchResult.searchId = searchId;

  return Response.json({ session: detail });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!isSupabaseConfigured()) {
    return Response.json(
      { error: 'Supabase no está configurado.' },
      { status: 503 }
    );
  }

  const { id } = await params;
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
  const serverRecord = await getServerSearchSessionAsync(searchId);
  if (!serverRecord) {
    return Response.json(
      {
        error:
          'La búsqueda asociada expiró o no existe en el servidor. Recarga la sesión o ejecuta la búsqueda de nuevo.',
        code: 'SEARCH_SESSION_NOT_FOUND',
      },
      { status: 404 }
    );
  }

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

  // Sincronizar estudios y afirmaciones
  await supabase.from('session_studies').delete().eq('session_id', id);
  await supabase.from('session_claims').delete().eq('session_id', id);

  const citationMap = new Map<string, number>();
  if (synthesis) {
    for (const ref of synthesis.study_citations as StudyCitationRef[]) {
      citationMap.set(ref.studyId, ref.citationNumber);
    }
  }

  if (searchResult.studies.length > 0) {
    await supabase.from('session_studies').insert(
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
  }

  if (synthesis && synthesis.claims.length > 0) {
    await supabase.from('session_claims').insert(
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
  if (!isSupabaseConfigured()) {
    return Response.json(
      { error: 'Supabase no está configurado.' },
      { status: 503 }
    );
  }

  const { id } = await params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return Response.json({ error: 'No autenticado.' }, { status: 401 });
  }

  const { error } = await supabase
    .from('research_sessions')
    .delete()
    .eq('id', id);

  if (error) {
    return Response.json(
      { error: `No se pudo eliminar la sesión: ${error.message}` },
      { status: 500 }
    );
  }

  return Response.json({ deleted: true });
}
