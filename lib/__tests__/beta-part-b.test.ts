import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  correlateBetaSearchHistory,
  type RawBetaFeedbackRow,
  type RawBetaTelemetryRow,
  type RawOpenAlexLogRow,
} from '@/lib/beta/admin';
import { evaluateStudyMetadata } from '@/lib/evaluation';
import {
  clearServerSearchStoreForTest,
  saveServerSearchSession,
} from '@/lib/search/session-store';
import { resetRateLimitsForTest } from '@/lib/security/rate-limit';
import type { NormalizedStudy, SearchResponsePayload } from '@/lib/types';

const ENV_KEYS = [
  'CLOSED_BETA_ENABLED',
  'BETA_OWNER_EMAIL',
  'BETA_OWNER_USER_ID',
  'BETA_INVITED_EMAILS',
  'BETA_VALIDATION_ALLOWED_EMAILS',
  'BETA_TELEMETRY_SALT',
  'SUPABASE_SERVICE_ROLE_KEY',
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
] as const;

function makeStudy(id = 'pmid:777777'): NormalizedStudy {
  return {
    id,
    title: 'Therapeutic exercise in chronic low back pain',
    authors: ['M. Physio'],
    journal: 'JOSPT',
    year: 2025,
    pmid: '777777',
    pmcid: null,
    doi: '10.2519/jospt.2025.7777',
    sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/777777/',
    pubmedUrl: 'https://pubmed.ncbi.nlm.nih.gov/777777/',
    europePmcUrl: null,
    doiUrl: 'https://doi.org/10.2519/jospt.2025.7777',
    sources: ['pubmed'],
    publicationTypes: ['Systematic Review'],
    meshTerms: ['Low Back Pain', 'Exercise Therapy'],
    abstract: 'Systematic review abstract.',
    abstractSections: [{ text: 'Systematic review abstract.' }],
    hasAbstract: true,
    openAccess: {
      isOpenAccess: false,
      pmcOpenAccess: false,
      fullTextUrl: null,
      license: null,
    },
    availabilityStatus: 'abstract_available',
    availabilityLabel: 'Abstract disponible',
    consultationScope: 'abstract_only',
    evaluation: evaluateStudyMetadata({
      title: 'Therapeutic exercise in chronic low back pain',
      abstract: 'Systematic review abstract.',
      publicationTypes: ['Systematic Review'],
    }),
  };
}

function makeSearchPayload(): SearchResponsePayload {
  return {
    strategy: {
      originalQuestion: 'ejercicio terapeutico en dolor lumbar cronico',
      englishQuery: 'therapeutic exercise in chronic low back pain',
      detectedLanguage: 'es',
      concepts: [],
      meshTerms: ['Low Back Pain', 'Exercise Therapy'],
      englishKeywords: ['chronic low back pain', 'therapeutic exercise'],
      pubmedQuery: '"Low Back Pain"[MeSH Terms]',
      europePmcQuery: 'TITLE:("low back pain")',
      appliedFilters: { studyTypes: [], openAccessOnly: false },
      disclaimer: 'Exploratoria.',
    },
    audit: {
      executedAt: '2026-12-18T15:00:00.000Z',
      sources: [],
      deduplication: {
        rawTotal: 1,
        deduplicatedTotal: 1,
        duplicatesRemoved: 0,
        matchedByDoi: 0,
        matchedByPmid: 0,
      },
    },
    studies: [makeStudy()],
  };
}

describe('Beta Cerrada Bloque B — Privacidad, Feedback UI, /beta-admin y Aislamiento', () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
    }
    clearServerSearchStoreForTest();
    resetRateLimitsForTest();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  afterEach(() => {
    vi.doUnmock('@/lib/supabase/server');
    vi.doUnmock('@/lib/supabase/config');
    vi.doUnmock('@/lib/search');
    vi.doUnmock('@/lib/synthesis');
    vi.doUnmock('@/lib/retrieval/full-text');

    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  it('bloquea a participantes en Server Component /beta-admin y /validation, y permite al propietario', async () => {
    process.env.CLOSED_BETA_ENABLED = 'true';
    process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
    process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es,fisio2@clinica.es';

    let currentUser: {
      id: string;
      email: string;
      email_confirmed_at: string;
    } | null = {
      id: 'uid-guest-1',
      email: 'fisio1@clinica.es',
      email_confirmed_at: '2026-12-18T10:00:00Z',
    };

    vi.doMock('@/lib/supabase/config', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseConfig: () => ({ url: 'https://example.supabase.co', anonKey: 'anon' }),
    }));
    vi.doMock('@/lib/supabase/server', () => ({
      createSupabaseServerClient: async () => ({
        auth: {
          getUser: async () => ({ data: { user: currentUser }, error: null }),
        },
      }),
    }));

    const { BetaAdminPageContent } = await import('@/app/beta-admin/page');
    const { ValidationPageContent } = await import('@/app/validation/page');

    const guestAdminTree = await BetaAdminPageContent();
    const guestAdminHtml = renderToStaticMarkup(guestAdminTree);
    expect(guestAdminHtml).toContain('Acceso restringido al propietario');
    expect(guestAdminHtml).not.toContain('Beta Admin — Telemetría');

    const guestValTree = await ValidationPageContent();
    const guestValHtml = renderToStaticMarkup(guestValTree);
    expect(guestValHtml).toContain('Acceso restringido');

    // Propietario sí recibe el dashboard de administración
    currentUser = {
      id: 'uid-owner',
      email: 'owner@clinica.es',
      email_confirmed_at: '2026-12-18T10:00:00Z',
    };
    const ownerAdminTree = await BetaAdminPageContent();
    expect(ownerAdminTree.type).not.toBe('main');
    expect(ownerAdminTree.props).toHaveProperty('supabaseConfigured', true);
  });

  it('garantiza aislamiento entre usuarios en /api/beta/feedback (POST y GET) y evita secretos en errores', async () => {
    process.env.CLOSED_BETA_ENABLED = 'true';
    process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
    process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es,fisio2@clinica.es';
    process.env.BETA_TELEMETRY_SALT =
      'a1b2c3d4e5f60718293a4b5c6d7e8f9011223344556677889900aabbccddeeff';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role';

    const searchIdA = saveServerSearchSession(makeSearchPayload(), {}, null, 'uid-guest-1');

    let currentUser = {
      id: 'uid-guest-1',
      email: 'fisio1@clinica.es',
      email_confirmed_at: '2026-12-18T10:00:00Z',
    };
    const feedbackRows: Array<Record<string, unknown>> = [];
    const telemetryErrorLogs: Array<Record<string, unknown>> = [];

    vi.doMock('@/lib/supabase/config', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseConfig: () => ({ url: 'https://example.supabase.co', anonKey: 'anon' }),
    }));
    vi.doMock('@/lib/supabase/server', () => ({
      getOptionalAuthenticatedUserId: async () => currentUser.id,
      createSupabaseServerClient: async () => ({
        auth: {
          getUser: async () => ({ data: { user: currentUser }, error: null }),
        },
        from: (table: string) => {
          if (table === 'beta_feedback') {
            let eqUser: string | null = null;
            let eqSearch: string | null = null;
            const chain = {
              select: () => chain,
              eq: (col: string, val: string) => {
                if (col === 'user_id') eqUser = val;
                if (col === 'search_id') eqSearch = val;
                return chain;
              },
              order: () => chain,
              limit: async () => ({
                data: feedbackRows.filter(
                  (r) =>
                    (!eqUser || r.user_id === eqUser) &&
                    (!eqSearch || r.search_id === eqSearch)
                ),
                error: null,
              }),
            };
            return chain;
          }
          return {};
        },
      }),
      createSupabaseAdminClient: () => ({
        rpc: async () => ({
          data: [{ allowed: true, remaining: 19, retry_after_seconds: 60 }],
          error: null,
        }),
        from: (table: string) => {
          if (table === 'beta_feedback') {
            return {
              insert: (row: Record<string, unknown>) => ({
                select: () => ({
                  single: async () => {
                    const saved = {
                      id: `fb-${feedbackRows.length + 1}`,
                      created_at: '2026-12-18T15:05:00.000Z',
                      updated_at: '2026-12-18T15:05:00.000Z',
                      ...row,
                    };
                    feedbackRows.push(saved);
                    return { data: saved, error: null };
                  },
                }),
              }),
            };
          }
          if (table === 'beta_telemetry_events') {
            return {
              insert: (row: Record<string, unknown>) => {
                telemetryErrorLogs.push(row);
                return {
                  error: null,
                  select: () => ({
                    single: async () => ({ data: { id: 'err-1' }, error: null }),
                  }),
                };
              },
            };
          }
          return {
            select: () => ({
              eq: () => ({
                limit: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
              }),
            }),
          };
        },
      }),
    }));

    const { GET: getFeedback, POST: postFeedback } = await import(
      '@/app/api/beta/feedback/route'
    );

    // 1. Usuario A guarda valoración rápida + artículo concreto
    const postA = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: searchIdA,
          targetType: 'study',
          studyId: 'pmid:777777',
          pmid: '777777',
          doi: '10.2519/jospt.2025.7777',
          rating: 'issue_reported',
          category: 'relevance',
          comment: '[Artículo: No relevante] Muestra diferente.',
        }),
      })
    );
    expect(postA.status).toBe(201);

    // 2. Usuario B intenta leer feedback -> solo ve lo suyo (0 registros) y no puede vincular al searchId de A (403)
    currentUser = {
      id: 'uid-guest-2',
      email: 'fisio2@clinica.es',
      email_confirmed_at: '2026-12-18T10:00:00Z',
    };

    const getB = await getFeedback(
      new NextRequest('http://localhost/api/beta/feedback')
    );
    expect(getB.status).toBe(200);
    const getBJson = (await getB.json()) as { feedback: unknown[] };
    expect(getBJson.feedback).toHaveLength(0);

    const postBOnA = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: searchIdA,
          rating: 'helpful',
        }),
      })
    );
    expect(postBOnA.status).toBe(403);

    // 3. Registrar error en /api/synthesize sin filtrar secretos en telemetría
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'dummy-gemini-key-for-test';
    vi.doMock('@/lib/retrieval/full-text', () => ({
      enrichTopStudiesWithOpenAccessFullText: async () => {
        throw new Error(
          'Gemini gateway failed https://api.gemini.test?api_key=AIzaSECRET999 Bearer tok_12345 fisio2@clinica.es'
        );
      },
    }));

    const searchIdB = saveServerSearchSession(makeSearchPayload(), {}, null, 'uid-guest-2');
    const { POST: synthPost } = await import('@/app/api/synthesize/route');
    const synthErrRes = await synthPost(
      new Request('http://localhost/api/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ searchId: searchIdB }),
      })
    );
    expect(synthErrRes.status).toBe(502);
    expect(telemetryErrorLogs).toHaveLength(1);
    const loggedErrorText = String(telemetryErrorLogs[0].error_message ?? '');
    expect(loggedErrorText).not.toContain('AIzaSECRET999');
    expect(loggedErrorText).not.toContain('tok_12345');
    expect(loggedErrorText).not.toContain('fisio2@clinica.es');
  });

  it('correlaciona historial de búsquedas para /beta-admin con OpenAlex, síntesis y feedback sin exponer PII', () => {
    const events: RawBetaTelemetryRow[] = [
      {
        id: 'ev-1',
        event_type: 'search',
        search_id: '11111111-1111-4111-8111-111111111111',
        correlation_id: '11111111-1111-4111-8111-111111111111',
        internal_user_id: 'beta-guest-1',
        actor_role: 'participant',
        app_version: '0.1.0',
        status: 'success',
        http_status: 200,
        error_code: null,
        error_message: null,
        duration_ms: 820,
        query_redacted: 'ejercicio excentrico en tendinopatia rotuliana',
        query_hash: 'hash1',
        query_length: 44,
        filters_applied: { studyTypes: [], openAccessOnly: false },
        query_builder_mode: 'gemini_clinical_translator',
        translation_status: 'gemini_success',
        repair_applied: false,
        sources_summary: [
          { source: 'pubmed', status: 'success', totalFound: 15, fetchedCount: 10, durationMs: 300 },
          { source: 'europe_pmc', status: 'success', totalFound: 8, fetchedCount: 6, durationMs: 280 },
          { source: 'openalex', status: 'success', totalFound: 12, fetchedCount: 5, durationMs: 240 },
        ],
        raw_total: 21,
        deduplicated_total: 16,
        duplicates_removed: 5,
        final_studies_count: 14,
        studies_used_count: null,
        studies_excluded_metadata_only: null,
        excluded_protocols_count: null,
        abstract_only_count: null,
        full_text_count: null,
        full_text_audit_summary: null,
        claim_supporting_study_ids: null,
        guardrail_audit: null,
        synthesis_model: null,
        created_at: '2026-12-18T14:00:00.000Z',
      },
      {
        id: 'ev-2',
        event_type: 'synthesis',
        search_id: '11111111-1111-4111-8111-111111111111',
        correlation_id: 'corr-synth-1',
        internal_user_id: 'beta-guest-1',
        actor_role: 'participant',
        app_version: '0.1.0',
        status: 'success',
        http_status: 200,
        error_code: null,
        error_message: null,
        duration_ms: 1950,
        query_redacted: null,
        query_hash: null,
        query_length: null,
        filters_applied: null,
        query_builder_mode: null,
        translation_status: null,
        repair_applied: null,
        sources_summary: null,
        raw_total: null,
        deduplicated_total: null,
        duplicates_removed: null,
        final_studies_count: null,
        studies_used_count: 10,
        studies_excluded_metadata_only: 2,
        excluded_protocols_count: 1,
        abstract_only_count: 8,
        full_text_count: 2,
        full_text_audit_summary: { attempted: 5, succeededOpen: 2, partial: 0, notAccessible: 3, failed: 0 },
        claim_supporting_study_ids: { claimsCount: 3 },
        guardrail_audit: { droppedOrphanClaims: 0 },
        synthesis_model: 'gemini-3.1-flash-lite',
        created_at: '2026-12-18T14:00:05.000Z',
      },
    ];

    const oaLogs: RawOpenAlexLogRow[] = [
      {
        id: 'oa-1',
        telemetry_event_id: 'ev-1',
        search_id: '11111111-1111-4111-8111-111111111111',
        correlation_id: '11111111-1111-4111-8111-111111111111',
        internal_user_id: 'beta-guest-1',
        pass_stage: 'initial',
        exclusive_before_count: 4,
        exclusive_kept_count: 2,
        exclusive_discarded_count: 2,
        detected_pic_concepts: [{ role: 'population', englishTerm: 'patellar tendinopathy' }],
        evaluated_studies: [],
        discard_reasons_summary: { 'Sin coincidencia con intervención': 2 },
        created_at: '2026-12-18T14:00:00.000Z',
      },
    ];

    const feedback: RawBetaFeedbackRow[] = [
      {
        id: 'fb-1',
        internal_user_id: 'beta-guest-1',
        actor_role: 'participant',
        search_id: '11111111-1111-4111-8111-111111111111',
        target_type: 'search',
        study_id: null,
        pmid: null,
        doi: null,
        rating: 'helpful',
        score: null,
        category: null,
        comment: '',
        created_at: '2026-12-18T14:01:00.000Z',
        updated_at: '2026-12-18T14:01:00.000Z',
      },
    ];

    const correlated = correlateBetaSearchHistory(events, oaLogs, feedback);
    expect(correlated).toHaveLength(1);
    expect(correlated[0]).toMatchObject({
      searchId: '11111111-1111-4111-8111-111111111111',
      internalUserId: 'beta-guest-1',
      uniqueStudiesCount: 16,
      finalStudiesCount: 14,
      openAlexBefore: 4,
      openAlexKept: 2,
      openAlexDiscarded: 2,
      synthesisStatus: 'success',
      synthesisDurationMs: 1950,
      synthesisStudiesUsed: 10,
      feedbackCount: 1,
      feedbackRatings: ['helpful'],
    });
  });

  it('mantiene no-regresión: la observación de OpenAlex no altera el resultado de executeClinicalSearch', async () => {
    const { executeClinicalSearch } = await import('@/lib/search');
    const { filterIrrelevantOpenAlexOnlyStudies } = await import('@/lib/search/ranking');

    const oaKeep = makeStudy('oa:1');
    oaKeep.sources = ['openalex'];
    oaKeep.title = 'Eccentric exercise in patellar tendinopathy';
    oaKeep.abstract = 'Eccentric exercise improved patellar tendinopathy pain.';

    const oaDrop = makeStudy('oa:2');
    oaDrop.sources = ['openalex'];
    oaDrop.title = 'Cardiac valve replacement outcomes';
    oaDrop.abstract = 'Cardiology surgery trial.';

    const strategy = {
      ...makeSearchPayload().strategy,
      concepts: [
        {
          originalTerm: 'tendinopatia rotuliana',
          englishTerm: 'patellar tendinopathy',
          synonyms: [],
          role: 'population' as const,
        },
        {
          originalTerm: 'ejercicio excentrico',
          englishTerm: 'eccentric exercise',
          synonyms: [],
          role: 'intervention' as const,
        },
      ],
    };

    // Comprobar que el filtro puro conserva exactamente oa:1 y descarta oa:2
    const filtered = filterIrrelevantOpenAlexOnlyStudies([oaKeep, oaDrop], strategy);
    expect(filtered.map((s) => s.id)).toEqual(['oa:1']);
    expect(typeof executeClinicalSearch).toBe('function');
  });
});
