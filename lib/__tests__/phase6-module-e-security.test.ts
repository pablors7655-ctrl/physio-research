import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { evaluateStudyMetadata } from '@/lib/evaluation';
import {
  attachFullTextToServerSearchAsync,
  attachSynthesisToServerSearchAsync,
  clearServerSearchStoreForTest,
  getServerSearchSessionAsync,
  getSessionStoreDiagnostics,
  inspectServerSearchSessionAccessAsync,
  saveServerSearchSession,
} from '@/lib/search/session-store';
import {
  checkRateLimitAsync,
  getRateLimitBackendStatus,
  resetRateLimitsForTest,
} from '@/lib/security/rate-limit';
import { getInfrastructurePersistenceStatus } from '@/lib/supabase/config';
import type { NormalizedStudy, SearchResponsePayload } from '@/lib/types';

function makeStudy(id = 'pmid:101010'): NormalizedStudy {
  return {
    id,
    title: 'Eccentric training for Achilles tendinopathy',
    authors: ['C. Author'],
    journal: 'Br J Sports Med',
    year: 2024,
    pmid: '101010',
    pmcid: 'PMC101010',
    doi: '10.1136/bjsm-2024-101010',
    sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/101010/',
    pubmedUrl: 'https://pubmed.ncbi.nlm.nih.gov/101010/',
    europePmcUrl: null,
    doiUrl: 'https://doi.org/10.1136/bjsm-2024-101010',
    sources: ['pubmed'],
    publicationTypes: ['Randomized Controlled Trial'],
    meshTerms: ['Tendinopathy'],
    abstract: 'Randomized trial abstract.',
    abstractSections: [{ text: 'Randomized trial abstract.' }],
    hasAbstract: true,
    openAccess: {
      isOpenAccess: true,
      pmcOpenAccess: true,
      fullTextUrl: 'https://europepmc.org/article/PMC/PMC101010',
      license: 'cc by',
    },
    availabilityStatus: 'open_access_full_text',
    availabilityLabel: 'Texto completo Open Access',
    consultationScope: 'abstract_only',
    evaluation: evaluateStudyMetadata({
      title: 'Eccentric training for Achilles tendinopathy',
      abstract: 'Randomized trial abstract.',
      publicationTypes: ['Randomized Controlled Trial'],
    }),
  };
}

function makePayload(): SearchResponsePayload {
  return {
    strategy: {
      originalQuestion: 'ejercicio excentrico en tendinopatia aquilea',
      englishQuery: 'eccentric exercise achilles tendinopathy',
      detectedLanguage: 'es',
      concepts: [],
      meshTerms: ['Tendinopathy'],
      englishKeywords: ['achilles tendinopathy'],
      pubmedQuery: '"Tendinopathy"[MeSH Terms]',
      europePmcQuery: 'TITLE:("achilles tendinopathy")',
      appliedFilters: { studyTypes: [], openAccessOnly: false },
      disclaimer: 'Exploratoria.',
    },
    audit: {
      executedAt: '2026-12-17T19:00:00.000Z',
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

describe('Fase 6 Módulo E — Aislamiento searchId, UUID, errores PATCH y concurrencia rate limiter', () => {
  beforeEach(() => {
    clearServerSearchStoreForTest();
    resetRateLimitsForTest();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('aísla estrictamente cada searchId autenticado frente a otros usuarios o anónimos en session-store', async () => {
    const searchId = saveServerSearchSession(makePayload(), {}, null, 'user-A');

    const okAccess = await inspectServerSearchSessionAccessAsync(searchId, 'user-A');
    expect(okAccess.status).toBe('ok');

    const otherUserAccess = await inspectServerSearchSessionAccessAsync(
      searchId,
      'user-B'
    );
    expect(otherUserAccess.status).toBe('forbidden');

    const anonAccess = await inspectServerSearchSessionAccessAsync(searchId, null);
    expect(anonAccess.status).toBe('forbidden');

    expect(await getServerSearchSessionAsync(searchId, 'user-B')).toBeNull();
    expect(
      await attachFullTextToServerSearchAsync(
        searchId,
        'pmid:101010',
        [{ heading: 'Results', text: 'Full text.' }],
        undefined,
        'user-B'
      )
    ).toBeNull();
    expect(
      await attachSynthesisToServerSearchAsync(
        searchId,
        {
          clinical_synthesis: {
            what_we_know: 'test',
            what_we_do_not_know: 'test',
            contradictory_results: 'test',
            statistical_vs_clinical_relevance: 'test',
          },
          claims: [],
          study_citations: [],
          metadata: {
            model: 'test',
            generatedAt: '2026-12-17T19:00:00.000Z',
            studiesAnalyzedCount: 1,
            studiesExcludedMetadataOnlyCount: 0,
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
        },
        'user-B'
      )
    ).toBe(false);
  });

  it('bloquea con 403 a user-B cuando intenta usar el searchId de user-A en /api/synthesize, /api/studies/fulltext y /api/sessions', async () => {
    const searchId = saveServerSearchSession(makePayload(), {}, null, 'user-A');

    vi.doMock('@/lib/supabase/config', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseConfig: () => ({ url: 'https://example.supabase.co', anonKey: 'anon' }),
    }));
    vi.doMock('@/lib/supabase/server', () => ({
      getOptionalAuthenticatedUserId: async () => 'user-B',
      createSupabaseAdminClient: () => null,
      createSupabaseServerClient: async () => ({
        auth: {
          getUser: async () => ({ data: { user: { id: 'user-B', email: 'b@example.com' } }, error: null }),
        },
      }),
    }));

    const { POST: synthPost } = await import('@/app/api/synthesize/route');
    const { POST: fulltextPost } = await import('@/app/api/studies/fulltext/route');
    const { POST: sessionsPost } = await import('@/app/api/sessions/route');
    const { PATCH: sessionsPatch } = await import('@/app/api/sessions/[id]/route');

    const synthRes = await synthPost(
      new Request('http://localhost/api/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ searchId }),
      })
    );
    expect(synthRes.status).toBe(403);

    const ftRes = await fulltextPost(
      new Request('http://localhost/api/studies/fulltext', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ searchId, studyId: 'pmid:101010' }),
      })
    );
    expect(ftRes.status).toBe(403);

    const saveRes = await sessionsPost(
      new Request('http://localhost/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ searchId }),
      })
    );
    expect(saveRes.status).toBe(403);

    const patchRes = await sessionsPatch(
      new NextRequest('http://localhost/api/sessions/22222222-2222-4222-8222-222222222222', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ searchId }),
      }),
      { params: Promise.resolve({ id: '22222222-2222-4222-8222-222222222222' }) }
    );
    expect(patchRes.status).toBe(403);

    vi.doUnmock('@/lib/supabase/config');
    vi.doUnmock('@/lib/supabase/server');
  });

  it('valida UUID y propaga errores explícitos 500 en PATCH /api/sessions/[id] si falla borrado/inserción en Supabase', async () => {
    const searchId = saveServerSearchSession(makePayload(), {}, null, 'user-A');

    vi.doMock('@/lib/supabase/config', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseConfig: () => ({ url: 'https://example.supabase.co', anonKey: 'anon' }),
    }));
    vi.doMock('@/lib/supabase/server', () => ({
      getOptionalAuthenticatedUserId: async () => 'user-A',
      createSupabaseAdminClient: () => null,
      createSupabaseServerClient: async () => ({
        auth: {
          getUser: async () => ({ data: { user: { id: 'user-A' } }, error: null }),
        },
        from: (table: string) => {
          if (table === 'research_sessions') {
            return {
              update: () => ({
                eq: () => ({
                  select: () => ({
                    single: async () => ({
                      data: {
                        id: '22222222-2222-4222-8222-222222222222',
                        title: 'Updated',
                        created_at: '2026-12-17T19:00:00Z',
                        updated_at: '2026-12-17T19:05:00Z',
                      },
                      error: null,
                    }),
                  }),
                }),
              }),
            };
          }
          if (table === 'session_studies') {
            return {
              delete: () => ({
                eq: async () => ({ error: { message: 'RLS failure simulated' } }),
              }),
            };
          }
          return {
            delete: () => ({
              eq: async () => ({ error: null }),
            }),
          };
        },
      }),
    }));

    const { GET: sessionGet, PATCH: sessionPatch, DELETE: sessionDelete } =
      await import('@/app/api/sessions/[id]/route');

    const badUuidRes = await sessionGet(
      new NextRequest('http://localhost/api/sessions/not-a-uuid'),
      { params: Promise.resolve({ id: 'not-a-uuid' }) }
    );
    expect(badUuidRes.status).toBe(400);

    const badUuidDelete = await sessionDelete(
      new NextRequest('http://localhost/api/sessions/not-a-uuid', { method: 'DELETE' }),
      { params: Promise.resolve({ id: 'not-a-uuid' }) }
    );
    expect(badUuidDelete.status).toBe(400);

    const failingPatch = await sessionPatch(
      new NextRequest('http://localhost/api/sessions/22222222-2222-4222-8222-222222222222', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ searchId }),
      }),
      { params: Promise.resolve({ id: '22222222-2222-4222-8222-222222222222' }) }
    );
    expect(failingPatch.status).toBe(500);

    vi.doUnmock('@/lib/supabase/config');
    vi.doUnmock('@/lib/supabase/server');
  });

  it('usa RPC atómica supabase_rpc bajo concurrencia y cae limpiamente a memory_fallback sin service_role', async () => {
    // 1. Sin SUPABASE_SERVICE_ROLE_KEY -> memory_fallback
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    expect(getRateLimitBackendStatus()).toBe('memory_fallback');

    const memResults = await Promise.all(
      Array.from({ length: 10 }, () => checkRateLimitAsync('conc-mem', 4, 60_000))
    );
    expect(memResults.every((r) => r.backend === 'memory_fallback')).toBe(true);
    expect(memResults.filter((r) => r.allowed)).toHaveLength(4);
    expect(memResults.filter((r) => !r.allowed)).toHaveLength(6);

    // 2. Con admin client simulando la RPC PostgreSQL atómica `consume_api_rate_limit`
    let atomicCounter = 0;
    vi.doMock('@/lib/supabase/server', () => ({
      createSupabaseAdminClient: () => ({
        rpc: async (
          fnName: string,
          args: { p_bucket_key: string; p_limit: number; p_window_ms: number }
        ) => {
          expect(fnName).toBe('consume_api_rate_limit');
          atomicCounter += 1;
          const allowed = atomicCounter <= args.p_limit;
          return {
            data: [
              {
                allowed,
                remaining: allowed ? args.p_limit - atomicCounter : 0,
                retry_after_seconds: 60,
              },
            ],
            error: null,
          };
        },
      }),
    }));

    const { checkRateLimitAsync: checkWithRpc } = await import(
      '@/lib/security/rate-limit'
    );

    const rpcResults = await Promise.all(
      Array.from({ length: 20 }, () => checkWithRpc('conc-rpc', 5, 60_000))
    );
    expect(rpcResults.every((r) => r.backend === 'supabase_rpc')).toBe(true);
    expect(rpcResults.filter((r) => r.allowed)).toHaveLength(5);
    expect(rpcResults.filter((r) => !r.allowed)).toHaveLength(15);

    vi.doUnmock('@/lib/supabase/server');
    if (prevKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  });

  it('distingue almacenamiento persistente vs memory_fallback, aplica modo estricto y no expone SUPABASE_SERVICE_ROLE_KEY en cliente', async () => {
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevStrict = process.env.REQUIRE_PERSISTENT_RATE_LIMIT;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.REQUIRE_PERSISTENT_RATE_LIMIT;

    const statusWithoutKey = getInfrastructurePersistenceStatus();
    expect(statusWithoutKey.rateLimitBackend).toBe('memory_fallback');
    expect(statusWithoutKey.missingForProduction).toContain('SUPABASE_SERVICE_ROLE_KEY');
    expect(JSON.stringify(statusWithoutKey)).not.toContain('eyJ');

    const fallbackRes = await checkRateLimitAsync('diag-key', 5, 60_000);
    expect(fallbackRes.backend).toBe('memory_fallback');
    expect(fallbackRes.fallbackReason).toBe('missing_service_role_key');

    // Modo estricto cuando se exige persistencia real: NO permite fallback silencioso
    process.env.REQUIRE_PERSISTENT_RATE_LIMIT = 'true';
    const strictRes = await checkRateLimitAsync('diag-key-strict', 5, 60_000);
    expect(strictRes.allowed).toBe(false);
    expect(strictRes.fallbackReason).toBe('strict_persistence_blocked');

    delete process.env.REQUIRE_PERSISTENT_RATE_LIMIT;
    const storeDiag = getSessionStoreDiagnostics();
    expect(storeDiag.distributedAdminAvailable).toBe(false);
    expect(storeDiag.mode).toBe('supabase_authenticated_rls_plus_memory_fallback');

    // Verificar que ningún componente 'use client' referencia SUPABASE_SERVICE_ROLE_KEY ni NEXT_PUBLIC_SERVICE
    const componentsDir = path.resolve(process.cwd(), 'components');
    const tsxFiles = fs.readdirSync(componentsDir, { recursive: true })
      .map((f) => String(f))
      .filter((f) => f.endsWith('.tsx') || f.endsWith('.ts'));
    for (const rel of tsxFiles) {
      const content = fs.readFileSync(path.join(componentsDir, rel), 'utf8');
      expect(content).not.toContain('SUPABASE_SERVICE_ROLE_KEY');
      expect(content).not.toContain('NEXT_PUBLIC_SUPABASE_SERVICE_ROLE');
    }

    if (prevKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    if (prevStrict !== undefined) process.env.REQUIRE_PERSISTENT_RATE_LIMIT = prevStrict;
  });
});
