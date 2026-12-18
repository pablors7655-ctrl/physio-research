import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getBetaAllowlistConfig,
  resolveBetaPolicy,
} from '@/lib/beta/allowlist';
import { rowsToSafeCsv } from '@/lib/beta/admin';
import {
  observeOpenAlexOnlyFilter,
  sanitizeClinicalQueryForTelemetry,
  sanitizeErrorForTelemetry,
} from '@/lib/beta/telemetry';
import { evaluateStudyMetadata } from '@/lib/evaluation';
import { filterIrrelevantOpenAlexOnlyStudies } from '@/lib/search/ranking';
import {
  clearServerSearchStoreForTest,
  saveServerSearchSession,
} from '@/lib/search/session-store';
import { resetRateLimitsForTest } from '@/lib/security/rate-limit';
import type { ClinicalSearchStrategy, NormalizedStudy } from '@/lib/types';

const ENV_KEYS = [
  'CLOSED_BETA_ENABLED',
  'BETA_OWNER_EMAIL',
  'BETA_OWNER_USER_ID',
  'BETA_INVITED_EMAILS',
  'BETA_VALIDATION_ALLOWED_EMAILS',
  'BETA_TELEMETRY_SALT',
  'BETA_STORE_FEEDBACK_COMMENTS',
  'BETA_LOG_REDACTED_QUERY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
] as const;

function makeOpenAlexStudy(overrides: Partial<NormalizedStudy> & { id: string }): NormalizedStudy {
  const title = overrides.title ?? 'Patellar tendinopathy study';
  const abstract = overrides.abstract ?? 'Randomized trial abstract.';
  return {
    title,
    authors: ['A. Researcher'],
    journal: 'Sports Med',
    year: 2024,
    pmid: '99887766',
    pmcid: null,
    doi: '10.1000/oa-1',
    sourceUrl: 'https://openalex.org/W1',
    pubmedUrl: null,
    europePmcUrl: null,
    doiUrl: 'https://doi.org/10.1000/oa-1',
    sources: ['openalex'],
    publicationTypes: ['Randomized Controlled Trial'],
    meshTerms: [],
    abstract,
    abstractSections: abstract ? [{ text: abstract }] : [],
    hasAbstract: Boolean(abstract),
    openAccess: {
      isOpenAccess: false,
      pmcOpenAccess: false,
      fullTextUrl: null,
      license: null,
    },
    availabilityStatus: abstract ? 'abstract_available' : 'metadata_only',
    availabilityLabel: abstract ? 'Abstract disponible' : 'Solo metadatos',
    consultationScope: abstract ? 'abstract_only' : 'metadata_only',
    evaluation: evaluateStudyMetadata({
      title,
      abstract,
      publicationTypes: ['Randomized Controlled Trial'],
    }),
    ...overrides,
  };
}

function makeStrategy(): ClinicalSearchStrategy {
  return {
    originalQuestion:
      'Ejercicio excéntrico frente a ondas de choque en tendinopatía rotuliana',
    englishQuery:
      'eccentric exercise vs shockwave therapy in patellar tendinopathy',
    detectedLanguage: 'es',
    concepts: [
      {
        originalTerm: 'tendinopatía rotuliana',
        englishTerm: 'patellar tendinopathy',
        meshTerm: 'Tendinopathy',
        synonyms: ['jumper knee'],
        role: 'population',
      },
      {
        originalTerm: 'ejercicio excéntrico',
        englishTerm: 'eccentric exercise',
        synonyms: ['eccentric training'],
        role: 'intervention',
      },
      {
        originalTerm: 'ondas de choque',
        englishTerm: 'extracorporeal shockwave therapy',
        synonyms: ['ESWT'],
        role: 'comparator',
      },
    ],
    meshTerms: ['Tendinopathy'],
    englishKeywords: ['patellar tendinopathy', 'eccentric exercise'],
    pubmedQuery: '"Tendinopathy"[MeSH Terms]',
    europePmcQuery: 'TITLE:("patellar tendinopathy")',
    appliedFilters: { studyTypes: [], openAccessOnly: false },
    disclaimer: 'Exploratoria.',
  };
}

describe('Beta Cerrada Bloque A — Allowlist, Proxy, SQL Telemetry y Endpoints', () => {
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
    vi.doUnmock('@supabase/ssr');

    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  it('aplica allowlist de propietario + 2 invitados, bloquea anónimos/ajenos y restringe /validation y /beta-admin', () => {
    process.env.CLOSED_BETA_ENABLED = 'true';
    process.env.BETA_OWNER_EMAIL = 'Owner@Clinica.es';
    process.env.BETA_INVITED_EMAILS = 'Fisio1@Clinica.es, fisio2@clinica.es';
    delete process.env.BETA_VALIDATION_ALLOWED_EMAILS;

    const cfg = getBetaAllowlistConfig();
    expect(cfg.ownerEmails).toEqual(['owner@clinica.es']);
    expect(cfg.invitedEmails).toEqual(['fisio1@clinica.es', 'fisio2@clinica.es']);

    // Anónimo
    const anon = resolveBetaPolicy(null, cfg);
    expect(anon.allowedInApp).toBe(false);
    expect(anon.canAccessValidation).toBe(false);
    expect(anon.canAccessBetaAdmin).toBe(false);

    // Usuario ajeno
    const outsider = resolveBetaPolicy(
      { id: 'u-out', email: 'intruso@gmail.com', email_confirmed_at: '2026-12-18T10:00:00Z' },
      cfg
    );
    expect(outsider.allowedInApp).toBe(false);
    expect(outsider.role).toBe('unauthorized');

    // Invitado sin confirmación de correo
    const unconfirmed = resolveBetaPolicy(
      { id: 'u-1', email: 'fisio1@clinica.es', email_confirmed_at: null },
      cfg
    );
    expect(unconfirmed.allowedInApp).toBe(false);
    expect(unconfirmed.reason).toBe('unconfirmed_email');

    // Invitado confirmado: entra en app, NO en /validation ni /beta-admin
    const guest1 = resolveBetaPolicy(
      { id: 'u-1', email: 'fisio1@clinica.es', email_confirmed_at: '2026-12-18T10:00:00Z' },
      cfg
    );
    expect(guest1.allowedInApp).toBe(true);
    expect(guest1.role).toBe('participant');
    expect(guest1.canAccessValidation).toBe(false);
    expect(guest1.canAccessBetaAdmin).toBe(false);

    // Propietario: acceso completo
    const owner = resolveBetaPolicy(
      { id: 'u-owner', email: 'owner@clinica.es', email_confirmed_at: '2026-12-18T10:00:00Z' },
      cfg
    );
    expect(owner.allowedInApp).toBe(true);
    expect(owner.role).toBe('owner');
    expect(owner.canAccessValidation).toBe(true);
    expect(owner.canAccessBetaAdmin).toBe(true);

    // Autorización expresa del propietario para /validation a fisio2
    process.env.BETA_VALIDATION_ALLOWED_EMAILS = 'fisio2@clinica.es';
    const guest2Authorized = resolveBetaPolicy(
      { id: 'u-2', email: 'fisio2@clinica.es', email_confirmed_at: '2026-12-18T10:00:00Z' },
      getBetaAllowlistConfig()
    );
    expect(guest2Authorized.canAccessValidation).toBe(true);
    expect(guest2Authorized.canAccessBetaAdmin).toBe(false);
  });

  it('bloquea en proxy.ts rutas protegidas, /validation y /beta-admin para no autorizados y participantes', async () => {
    process.env.CLOSED_BETA_ENABLED = 'true';
    process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
    process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es,fisio2@clinica.es';

    let currentUser: { id: string; email: string; email_confirmed_at: string } | null = null;

    vi.doMock('@/lib/supabase/config', () => ({
      getSupabaseConfig: () => ({ url: 'https://example.supabase.co', anonKey: 'anon' }),
      isSupabaseConfigured: () => true,
    }));
    vi.doMock('@supabase/ssr', () => ({
      createServerClient: () => ({
        auth: {
          getUser: async () => ({ data: { user: currentUser }, error: null }),
        },
      }),
    }));

    const { proxy } = await import('@/proxy');

    // 1. Anónimo intentando /api/search -> 401
    const unauthApi = await proxy(new NextRequest('http://localhost/api/search'));
    expect(unauthApi.status).toBe(401);

    // 2. Participante intentando /validation y /api/beta/admin -> 403
    currentUser = {
      id: 'u-g1',
      email: 'fisio1@clinica.es',
      email_confirmed_at: '2026-12-18T10:00:00Z',
    };
    const guestValidation = await proxy(new NextRequest('http://localhost/validation'));
    expect(guestValidation.status).toBe(403);

    const guestAdminPage = await proxy(new NextRequest('http://localhost/beta-admin'));
    expect(guestAdminPage.status).toBe(403);

    const guestAdminApi = await proxy(new NextRequest('http://localhost/api/beta/admin'));
    expect(guestAdminApi.status).toBe(403);

    // 3. Propietario accediendo a /beta-admin y /validation -> 200 (next)
    currentUser = {
      id: 'u-owner',
      email: 'owner@clinica.es',
      email_confirmed_at: '2026-12-18T10:00:00Z',
    };
    const ownerAdmin = await proxy(new NextRequest('http://localhost/api/beta/admin'));
    expect(ownerAdmin.status).toBe(200);
  });

  it('sanitiza consultas/errores y observa filterIrrelevantOpenAlexOnlyStudies sin alterar los resultados del filtro', () => {
    const sanitizedQuery = sanitizeClinicalQueryForTelemetry(
      'Paciente: Juan DNI: 12345678A correo juan@ejemplo.es tel +34 600112233 pregunta sobre https://clinica.es/x tendinopatia rotuliana'
    );
    expect(sanitizedQuery).not.toContain('juan@ejemplo.es');
    expect(sanitizedQuery).not.toContain('12345678A');
    expect(sanitizedQuery).not.toContain('600112233');
    expect(sanitizedQuery).not.toContain('https://clinica.es/x');
    expect(sanitizedQuery).toContain('[EMAIL]');
    expect(sanitizedQuery).toContain('[URL]');

    const sanitizedErr = sanitizeErrorForTelemetry(
      'Error https://api.test/v1?api_key=SECRET123 Bearer abc.def.ghi email owner@clinica.es'
    );
    expect(sanitizedErr).not.toContain('SECRET123');
    expect(sanitizedErr).not.toContain('abc.def.ghi');
    expect(sanitizedErr).not.toContain('owner@clinica.es');

    const strategy = makeStrategy();
    const relevantOa = makeOpenAlexStudy({
      id: 'oa:keep',
      pmid: '11111111',
      doi: '10.1000/keep',
      title: 'Eccentric training for patellar tendinopathy in athletes',
      abstract: 'Eccentric exercise improved patellar tendinopathy outcomes.',
    });
    const irrelevantOa = makeOpenAlexStudy({
      id: 'oa:drop',
      pmid: null,
      doi: '10.1000/drop',
      title: 'Surgery for lumbar disc herniation',
      abstract: 'Lumbar spinal surgery without physical therapy.',
    });
    const pubmedStudy = makeOpenAlexStudy({
      id: 'pmid:22222222',
      sources: ['pubmed'],
      title: 'Systematic review',
    });

    const input = [relevantOa, irrelevantOa, pubmedStudy];
    const observation = observeOpenAlexOnlyFilter(input, strategy, 'initial');
    const filtered = filterIrrelevantOpenAlexOnlyStudies(input, strategy);

    expect(filtered.map((s) => s.id)).toEqual(['oa:keep', 'pmid:22222222']);
    expect(observation.exclusiveBeforeCount).toBe(2);
    expect(observation.exclusiveKeptCount).toBe(1);
    expect(observation.exclusiveDiscardedCount).toBe(1);
    expect(observation.detectedPicConcepts.map((c) => c.role)).toEqual([
      'population',
      'intervention',
      'comparator',
    ]);
    expect(observation.evaluatedStudies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          studyId: 'oa:keep',
          pmid: '11111111',
          doi: '10.1000/keep',
          keep: true,
        }),
        expect.objectContaining({
          studyId: 'oa:drop',
          doi: '10.1000/drop',
          keep: false,
        }),
      ])
    );
  });

  it('instrumenta /api/search y /api/synthesize sin guardar correos, abstracts, textos completos ni prosa del modelo', async () => {
    process.env.CLOSED_BETA_ENABLED = 'true';
    process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
    process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es,fisio2@clinica.es';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role';
    process.env.BETA_TELEMETRY_SALT =
      'a1b2c3d4e5f60718293a4b5c6d7e8f9011223344556677889900aabbccddeeff';
    process.env.BETA_STORE_FEEDBACK_COMMENTS = 'true';

    const insertedTelemetry: Array<Record<string, unknown>> = [];
    const insertedOpenAlexLogs: Array<Record<string, unknown>> = [];
    let currentEphemeralRow: Record<string, unknown> | null = null;

    const strategy = makeStrategy();
    const keptStudy = makeOpenAlexStudy({
      id: 'pmid:55555555',
      sources: ['pubmed'],
      pmid: '55555555',
      doi: '10.1000/kept-55',
      title: 'Eccentric exercise for patellar tendinopathy',
      abstract: 'TOP_SECRET_ABSTRACT_MUST_NOT_BE_LOGGED',
    });

    vi.doMock('@/lib/supabase/config', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseConfig: () => ({ url: 'https://example.supabase.co', anonKey: 'anon' }),
    }));
    vi.doMock('@/lib/supabase/server', () => ({
      getOptionalAuthenticatedUserId: async () => 'uid-guest-1',
      createSupabaseServerClient: async () => ({
        auth: {
          getUser: async () => ({
            data: {
              user: {
                id: 'uid-guest-1',
                email: 'fisio1@clinica.es',
                email_confirmed_at: '2026-12-18T10:00:00Z',
              },
            },
            error: null,
          }),
        },
      }),
      createSupabaseAdminClient: () => ({
        rpc: async () => ({
          data: [{ allowed: true, remaining: 19, retry_after_seconds: 60 }],
          error: null,
        }),
        from: (table: string) => {
          if (table === 'ephemeral_search_sessions') {
            return {
              insert: async (row: Record<string, unknown>) => {
                currentEphemeralRow = row;
                return { error: null };
              },
              update: () => ({
                eq: async () => ({ error: null }),
              }),
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: currentEphemeralRow, error: null }),
                }),
              }),
            };
          }
          if (table === 'beta_telemetry_events') {
            return {
              insert: (row: Record<string, unknown>) => {
                insertedTelemetry.push(row);
                return {
                  error: null,
                  select: () => ({
                    single: async () => ({
                      data: { id: `tel-${insertedTelemetry.length}` },
                      error: null,
                    }),
                  }),
                };
              },
            };
          }
          if (table === 'beta_openalex_filter_logs') {
            return {
              insert: async (rows: Array<Record<string, unknown>>) => {
                insertedOpenAlexLogs.push(...rows);
                return { error: null };
              },
            };
          }
          return {
            insert: async () => ({ error: null }),
          };
        },
      }),
    }));

    vi.doMock('@/lib/search', () => ({
      executeClinicalSearch: async (
        _q: string,
        _f: unknown,
        _m: number,
        opts?: { onOpenAlexFilterObserved?: (obs: unknown) => void }
      ) => {
        opts?.onOpenAlexFilterObserved?.(
          observeOpenAlexOnlyFilter(
            [
              makeOpenAlexStudy({
                id: 'oa:discarded',
                pmid: null,
                doi: '10.1000/oa-discarded',
                title: 'Unrelated cardiology trial',
                abstract: 'No physiotherapy.',
              }),
              keptStudy,
            ],
            strategy,
            'initial'
          )
        );
        return {
          strategy,
          audit: {
            executedAt: '2026-12-18T12:00:00.000Z',
            sources: [
              {
                source: 'pubmed',
                sourceLabel: 'PubMed',
                status: 'success',
                queryExecuted: '"Tendinopathy"',
                totalFound: 10,
                fetchedCount: 1,
                durationMs: 120,
              },
            ],
            deduplication: {
              rawTotal: 2,
              deduplicatedTotal: 2,
              duplicatesRemoved: 0,
              matchedByDoi: 0,
              matchedByPmid: 0,
            },
          },
          studies: [keptStudy],
        };
      },
    }));

    vi.doMock('@/lib/retrieval/full-text', () => ({
      enrichTopStudiesWithOpenAccessFullText: async (studies: NormalizedStudy[]) => ({
        updatedStudies: studies,
        fullTextByStudyId: {},
        stats: {
          attempted: 1,
          succeededOpen: 0,
          partial: 0,
          notAccessible: 1,
          failed: 0,
        },
        provenanceByStudyId: {},
      }),
    }));

    vi.doMock('@/lib/synthesis', () => {
      class SynthesisConfigError extends Error {}
      class InsufficientEvidenceError extends Error {}
      return {
        SynthesisConfigError,
        InsufficientEvidenceError,
        generateClinicalSynthesis: async () => ({
          clinical_synthesis: {
            what_we_know: 'FULL_SYNTHESIS_PROSE_MUST_NOT_BE_LOGGED',
            what_we_do_not_know: 'Gaps prose',
            contradictory_results: 'None',
            statistical_vs_clinical_relevance: 'Effect size prose',
          },
          claims: [
            {
              claim_id: 'C1',
              claim_text: 'CLAIM_PROSE_MUST_NOT_BE_LOGGED',
              supporting_study_ids: ['pmid:55555555'],
              contradicting_study_ids: [],
              evidence_relationship: 'direct_support',
              source_location: 'abstract',
              confidence_or_uncertainty: 'Abstract only',
              explanation: 'Explanation prose',
            },
          ],
          study_citations: [
            {
              citationNumber: 1,
              studyId: 'pmid:55555555',
              title: 'Eccentric exercise for patellar tendinopathy',
              year: 2024,
              pmid: '55555555',
              doi: '10.1000/kept-55',
              consultationScope: 'abstract_only',
            },
          ],
          metadata: {
            model: 'gemini-3.1-flash-lite',
            generatedAt: '2026-12-18T12:00:01.000Z',
            studiesAnalyzedCount: 1,
            studiesExcludedMetadataOnlyCount: 0,
            excludedProtocolsCount: 0,
            abstractOnlyCount: 1,
            fullTextCount: 0,
            guardrailAudit: {
              droppedOrphanClaims: 0,
              removedInvalidStudyIds: 0,
              correctedSourceLocations: 0,
              normalizedRelationships: 0,
              removedOutOfRangeCitations: 0,
              removedFabricatedIdentifiers: 0,
            },
          },
        }),
      };
    });

    const { POST: searchPost } = await import('@/app/api/search/route');
    const searchRes = await searchPost(
      new Request('http://localhost/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Ejercicio excentrico en tendinopatia rotuliana',
        }),
      })
    );
    expect(searchRes.status).toBe(200);
    const searchBody = (await searchRes.json()) as { searchId: string };
    expect(searchBody.searchId).toBeTruthy();

    expect(insertedTelemetry).toHaveLength(1);
    expect(insertedTelemetry[0]).toMatchObject({
      event_type: 'search',
      search_id: searchBody.searchId,
      actor_role: 'participant',
      status: 'success',
    });
    expect(String(insertedTelemetry[0].internal_user_id)).toMatch(/^usr_[a-f0-9]{16}$/);
    expect(String(insertedTelemetry[0].internal_user_id)).not.toContain('uid-guest-1');
    expect(insertedOpenAlexLogs).toHaveLength(1);
    expect(insertedOpenAlexLogs[0]).toMatchObject({
      search_id: searchBody.searchId,
      exclusive_before_count: 1,
      exclusive_kept_count: 0,
      exclusive_discarded_count: 1,
    });

    const { POST: synthPost } = await import('@/app/api/synthesize/route');
    const synthRes = await synthPost(
      new Request('http://localhost/api/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ searchId: searchBody.searchId }),
      })
    );
    expect(synthRes.status).toBe(200);

    expect(insertedTelemetry).toHaveLength(2);
    const synthTelemetry = insertedTelemetry[1];
    expect(synthTelemetry).toMatchObject({
      event_type: 'synthesis',
      search_id: searchBody.searchId,
      internal_user_id: insertedTelemetry[0].internal_user_id,
      studies_used_count: 1,
      abstract_only_count: 1,
      full_text_count: 0,
    });

    const serializedTelemetry = JSON.stringify({
      insertedTelemetry,
      insertedOpenAlexLogs,
    });
    expect(serializedTelemetry).not.toContain('fisio1@clinica.es');
    expect(serializedTelemetry).not.toContain('TOP_SECRET_ABSTRACT_MUST_NOT_BE_LOGGED');
    expect(serializedTelemetry).not.toContain('FULL_SYNTHESIS_PROSE_MUST_NOT_BE_LOGGED');
    expect(serializedTelemetry).not.toContain('CLAIM_PROSE_MUST_NOT_BE_LOGGED');
  });

  it('permite guardar feedback vinculado a searchId/PMID/DOI y restringe /api/beta/admin, exportación CSV y borrado al propietario', async () => {
    process.env.CLOSED_BETA_ENABLED = 'true';
    process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
    process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es,fisio2@clinica.es';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role';
    process.env.BETA_TELEMETRY_SALT =
      'a1b2c3d4e5f60718293a4b5c6d7e8f9011223344556677889900aabbccddeeff';
    process.env.BETA_STORE_FEEDBACK_COMMENTS = 'true';

    const searchId = saveServerSearchSession(
      {
        strategy: makeStrategy(),
        audit: {
          executedAt: '2026-12-18T12:00:00.000Z',
          sources: [],
          deduplication: {
            rawTotal: 1,
            deduplicatedTotal: 1,
            duplicatesRemoved: 0,
            matchedByDoi: 0,
            matchedByPmid: 0,
          },
        },
        studies: [
          makeOpenAlexStudy({
            id: 'pmid:123456',
            sources: ['pubmed'],
            pmid: '123456',
            doi: '10.1000/fb',
          }),
        ],
      },
      {},
      null,
      'uid-guest-1'
    );

    let currentUser = {
      id: 'uid-guest-1',
      email: 'fisio1@clinica.es',
      email_confirmed_at: '2026-12-18T10:00:00Z',
    };
    const storedFeedback: Array<Record<string, unknown>> = [];
    let purgeCalledScope: string | null = null;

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
        from: () => ({}),
      }),
      createSupabaseAdminClient: () => ({
        rpc: async (fn: string, args: Record<string, unknown>) => {
          if (fn === 'consume_api_rate_limit') {
            return {
              data: [{ allowed: true, remaining: 19, retry_after_seconds: 60 }],
              error: null,
            };
          }
          if (fn === 'purge_beta_telemetry_data') {
            purgeCalledScope = String(args.p_scope);
            return {
              data: [
                {
                  deleted_openalex_logs: 1,
                  deleted_telemetry_events: 2,
                  deleted_feedback: storedFeedback.length,
                },
              ],
              error: null,
            };
          }
          return { data: null, error: null };
        },
        from: (table: string) => {
          const buildQuery = (rows: Array<Record<string, unknown>>) => {
            const chain = {
              select: () => chain,
              eq: () => chain,
              order: () => chain,
              limit: async () => ({ data: rows, error: null }),
              range: async () => ({ data: rows, error: null }),
            };
            return chain;
          };
          if (table === 'beta_feedback') {
            return {
              ...buildQuery(storedFeedback),
              insert: (row: Record<string, unknown>) => ({
                select: () => ({
                  single: async () => {
                    const saved = {
                      id: `fb-${storedFeedback.length + 1}`,
                      created_at: '2026-12-18T12:10:00.000Z',
                      updated_at: '2026-12-18T12:10:00.000Z',
                      ...row,
                    };
                    storedFeedback.push(saved);
                    return { data: saved, error: null };
                  },
                }),
              }),
            };
          }
          return buildQuery([]);
        },
      }),
    }));

    const { POST: postFeedback } = await import('@/app/api/beta/feedback/route');
    const { GET: getAdmin } = await import('@/app/api/beta/admin/route');
    const { GET: exportAdmin } = await import('@/app/api/beta/admin/export/route');
    const { DELETE: deleteAdmin } = await import('@/app/api/beta/admin/records/route');

    // 1. Invitado guarda feedback con fórmula maliciosa en comentario para verificar sanitización CSV después
    const fbRes = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId,
          targetType: 'study',
          studyId: 'pmid:123456',
          pmid: '123456',
          doi: '10.1000/fb',
          rating: 'helpful',
          score: 5,
          category: 'relevance',
          comment: '=SUM(1,1) Muy útil',
        }),
      })
    );
    expect(fbRes.status).toBe(201);
    expect(storedFeedback[0]).not.toHaveProperty('email');
    expect(String(storedFeedback[0].internal_user_id)).toMatch(/^usr_[a-f0-9]{16}$/);
    expect(String(storedFeedback[0].internal_user_id)).not.toContain('uid-guest-1');

    // 2. Invitado intenta acceder a /api/beta/admin -> 403
    const guestAdminRes = await getAdmin(
      new NextRequest('http://localhost/api/beta/admin')
    );
    expect(guestAdminRes.status).toBe(403);

    const guestExportRes = await exportAdmin(
      new NextRequest('http://localhost/api/beta/admin/export?format=csv&dataset=feedback')
    );
    expect(guestExportRes.status).toBe(403);

    // 3. Propietario accede a /api/beta/admin, exporta CSV seguro y borra registros
    currentUser = {
      id: 'uid-owner',
      email: 'owner@clinica.es',
      email_confirmed_at: '2026-12-18T10:00:00Z',
    };

    const ownerAdminRes = await getAdmin(
      new NextRequest('http://localhost/api/beta/admin')
    );
    expect(ownerAdminRes.status).toBe(200);
    const adminBody = (await ownerAdminRes.json()) as {
      summary: { feedback: { total: number } };
      feedback: Array<{ comment: string; internal_user_id: string }>;
    };
    expect(adminBody.summary.feedback.total).toBe(1);
    expect(adminBody.feedback[0].internal_user_id).toBe(storedFeedback[0].internal_user_id);

    const ownerExportRes = await exportAdmin(
      new NextRequest('http://localhost/api/beta/admin/export?format=csv&dataset=feedback')
    );
    expect(ownerExportRes.status).toBe(200);
    expect(ownerExportRes.headers.get('content-type')).toContain('text/csv');
    const csvText = await ownerExportRes.text();
    expect(csvText).toContain("'=SUM(1,1) Muy útil");

    // Verificar rowsToSafeCsv directamente también
    const safeCsv = rowsToSafeCsv(['col'], [{ col: '@cmd' }]);
    expect(safeCsv).toContain("'@cmd");

    const delRes = await deleteAdmin(
      new Request('http://localhost/api/beta/admin/records', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'DELETE_BETA_RECORDS', scope: 'all' }),
      })
    );
    expect(delRes.status).toBe(200);
    expect(purgeCalledScope).toBe('all');
  });
});
