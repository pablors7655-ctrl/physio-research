import { randomUUID } from 'node:crypto';
import { requireBetaApiAccess } from '@/lib/beta/auth';
import { buildSanitizedServerErrorResponse } from '@/lib/beta/telemetry';
import {
  buildSessionTitle,
  mapSessionSummary,
  SaveSessionPayloadSchema,
  type RawSessionRow,
} from '@/lib/persistence/sessions';
import { inspectServerSearchSessionAccessAsync } from '@/lib/search/session-store';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import type { StudyCitationRef } from '@/lib/synthesis/schema';

export async function GET() {
  const correlationId = randomUUID();
  const betaGuard = await requireBetaApiAccess({ requireAuth: true });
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

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return Response.json(
      { error: 'Debes iniciar sesión para acceder al historial.' },
      { status: 401 }
    );
  }

  const { data: sessions, error } = await supabase
    .from('research_sessions')
    .select(
      'id, title, original_question, search_strategy, sources_consulted, clinical_synthesis, synthesis_metadata, created_at, updated_at, session_studies(count), session_claims(count)'
    )
    .order('updated_at', { ascending: false })
    .limit(50);

  if (error) {
    return buildSanitizedServerErrorResponse({
      scope: 'Sessions.GET',
      correlationId,
      error,
      publicMessage: 'No se pudo cargar el historial clínico en este momento.',
      code: 'SESSION_LIST_FAILED',
    });
  }

  const summaries = (sessions ?? []).map((row) => {
    const typed = row as unknown as RawSessionRow & {
      session_studies?: Array<{ count: number }>;
      session_claims?: Array<{ count: number }>;
    };
    return mapSessionSummary({
      ...typed,
      studiesCount: typed.session_studies?.[0]?.count ?? 0,
      claimsCount: typed.session_claims?.[0]?.count ?? 0,
    });
  });

  return Response.json({ sessions: summaries });
}

export async function POST(request: Request) {
  const correlationId = randomUUID();
  const betaGuard = await requireBetaApiAccess({ requireAuth: true });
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

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return Response.json(
      { error: 'Debes iniciar sesión para guardar consultas clínicas.' },
      { status: 401 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: 'Cuerpo JSON inválido al guardar la sesión.' },
      { status: 400 }
    );
  }

  const parsed = SaveSessionPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          'Datos de sesión inválidos para guardar.',
      },
      { status: 400 }
    );
  }

  const { searchId, title } = parsed.data;
  const access = await inspectServerSearchSessionAccessAsync(searchId, user.id);
  if (access.status === 'forbidden') {
    return Response.json(
      {
        error: 'No tienes permiso para guardar una búsqueda perteneciente a otro usuario.',
        code: 'SEARCH_SESSION_FORBIDDEN',
      },
      { status: 403 }
    );
  }
  if (access.status === 'not_found') {
    return Response.json(
      {
        error:
          'La búsqueda no existe o expiró en el servidor. Ejecuta la búsqueda nuevamente antes de guardar.',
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

  const { data: insertedSession, error: insertSessionError } = await supabase
    .from('research_sessions')
    .insert({
      user_id: user.id,
      title: sessionTitle,
      original_question: searchResult.strategy.originalQuestion,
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
    .select('id, title, created_at, updated_at')
    .single();

  if (insertSessionError || !insertedSession) {
    return buildSanitizedServerErrorResponse({
      scope: 'Sessions.POST',
      correlationId,
      error: insertSessionError ?? 'error desconocido',
      publicMessage: 'No se pudo guardar la sesión clínica en este momento.',
      code: 'SESSION_SAVE_FAILED',
    });
  }

  const citationMap = new Map<string, number>();
  if (synthesis) {
    for (const ref of synthesis.study_citations as StudyCitationRef[]) {
      citationMap.set(ref.studyId, ref.citationNumber);
    }
  }

  if (searchResult.studies.length > 0) {
    const studyRows = searchResult.studies.map((study, index) => ({
      session_id: insertedSession.id,
      user_id: user.id,
      study_key: study.id,
      citation_number: citationMap.get(study.id) ?? null,
      study_data: study,
      full_text_sections: fullTextByStudyId[study.id] ?? null,
      sort_order: index,
    }));

    const { error: studiesError } = await supabase
      .from('session_studies')
      .insert(studyRows);

    if (studiesError) {
      await supabase
        .from('research_sessions')
        .delete()
        .eq('id', insertedSession.id);
      return buildSanitizedServerErrorResponse({
        scope: 'Sessions.POST.studies',
        correlationId,
        error: studiesError,
        publicMessage: 'No se pudieron guardar los estudios de la sesión.',
        code: 'SESSION_STUDIES_SAVE_FAILED',
      });
    }
  }

  if (synthesis && synthesis.claims.length > 0) {
    const claimRows = synthesis.claims.map((claim, index) => ({
      session_id: insertedSession.id,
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
    }));

    const { error: claimsError } = await supabase
      .from('session_claims')
      .insert(claimRows);

    if (claimsError) {
      await supabase
        .from('research_sessions')
        .delete()
        .eq('id', insertedSession.id);
      return buildSanitizedServerErrorResponse({
        scope: 'Sessions.POST.claims',
        correlationId,
        error: claimsError,
        publicMessage: 'No se pudieron guardar las afirmaciones de la sesión.',
        code: 'SESSION_CLAIMS_SAVE_FAILED',
      });
    }
  }

  return Response.json(
    {
      session: {
        id: insertedSession.id,
        title: insertedSession.title,
        originalQuestion: searchResult.strategy.originalQuestion,
        studiesCount: searchResult.studies.length,
        claimsCount: synthesis?.claims.length ?? 0,
        hasSynthesis: synthesis !== null,
        createdAt: insertedSession.created_at,
        updatedAt: insertedSession.updated_at,
      },
    },
    { status: 201 }
  );
}
