import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetRateLimitsForTest } from '@/lib/security/rate-limit';

describe('Fase 7 Módulo E — Modo estricto de rate limit y guardias de /api/sessions y /api/synthesize', () => {
  const prevStrict = process.env.REQUIRE_PERSISTENT_RATE_LIMIT;
  const prevServiceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevRequireAuth = process.env.REQUIRE_AUTH_FOR_SYNTHESIS;

  beforeEach(() => {
    resetRateLimitsForTest();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  afterEach(() => {
    vi.doUnmock('@/lib/supabase/server');
    vi.doUnmock('@/lib/supabase/config');
    if (prevStrict === undefined) delete process.env.REQUIRE_PERSISTENT_RATE_LIMIT;
    else process.env.REQUIRE_PERSISTENT_RATE_LIMIT = prevStrict;
    if (prevServiceRole === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevServiceRole;
    if (prevRequireAuth === undefined) delete process.env.REQUIRE_AUTH_FOR_SYNTHESIS;
    else process.env.REQUIRE_AUTH_FOR_SYNTHESIS = prevRequireAuth;
  });

  it('con REQUIRE_PERSISTENT_RATE_LIMIT=true no cae a memoria ante falta de service_role ni ante error o excepción de RPC', async () => {
    process.env.REQUIRE_PERSISTENT_RATE_LIMIT = 'true';
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const { checkRateLimitAsync } = await import('@/lib/security/rate-limit');
    const missingKeyRes = await checkRateLimitAsync('strict-missing-key', 5, 60_000);
    expect(missingKeyRes.allowed).toBe(false);
    expect(missingKeyRes.fallbackReason).toBe('strict_persistence_blocked');

    vi.resetModules();
    vi.doMock('@/lib/supabase/server', () => ({
      createSupabaseAdminClient: () => ({
        rpc: async () => ({ data: null, error: { message: 'db timeout' } }),
      }),
    }));
    const { checkRateLimitAsync: checkWithRpcError } = await import(
      '@/lib/security/rate-limit'
    );
    const rpcErrRes = await checkWithRpcError('strict-rpc-err', 5, 60_000);
    expect(rpcErrRes.allowed).toBe(false);
    expect(rpcErrRes.fallbackReason).toBe('strict_persistence_blocked');

    vi.resetModules();
    vi.doMock('@/lib/supabase/server', () => ({
      createSupabaseAdminClient: () => ({
        rpc: async () => {
          throw new Error('network unreachable');
        },
      }),
    }));
    const { checkRateLimitAsync: checkWithRpcThrow } = await import(
      '@/lib/security/rate-limit'
    );
    const rpcThrowRes = await checkWithRpcThrow('strict-rpc-throw', 5, 60_000);
    expect(rpcThrowRes.allowed).toBe(false);
    expect(rpcThrowRes.fallbackReason).toBe('strict_persistence_blocked');
  });

  it('devuelve HTTP 429 con Retry-After en /api/search, /api/synthesize y /api/studies/fulltext cuando REQUIRE_PERSISTENT_RATE_LIMIT=true sin backend persistente', async () => {
    process.env.REQUIRE_PERSISTENT_RATE_LIMIT = 'true';
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.REQUIRE_AUTH_FOR_SYNTHESIS;

    vi.doMock('@/lib/supabase/server', () => ({
      getOptionalAuthenticatedUserId: async () => null,
      createSupabaseAdminClient: () => null,
    }));

    const { POST: searchPost } = await import('@/app/api/search/route');
    const { POST: synthPost } = await import('@/app/api/synthesize/route');
    const { POST: fulltextPost } = await import('@/app/api/studies/fulltext/route');

    const searchRes = await searchPost(
      new Request('http://localhost/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'dolor lumbar cronico' }),
      })
    );
    expect(searchRes.status).toBe(429);
    expect(searchRes.headers.get('Retry-After')).toBe('60');

    const synthRes = await synthPost(
      new Request('http://localhost/api/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: '11111111-1111-4111-8111-111111111111',
        }),
      })
    );
    expect(synthRes.status).toBe(429);
    expect(synthRes.headers.get('Retry-After')).toBe('60');

    const ftRes = await fulltextPost(
      new Request('http://localhost/api/studies/fulltext', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: '11111111-1111-4111-8111-111111111111',
          studyId: 'pmid:123',
        }),
      })
    );
    expect(ftRes.status).toBe(429);
    expect(ftRes.headers.get('Retry-After')).toBe('60');
  });

  it('bloquea con 401 peticiones sin sesión en /api/sessions, /api/sessions/[id] y /api/synthesize (con REQUIRE_AUTH_FOR_SYNTHESIS=true)', async () => {
    process.env.REQUIRE_AUTH_FOR_SYNTHESIS = 'true';
    delete process.env.REQUIRE_PERSISTENT_RATE_LIMIT;

    vi.doMock('@/lib/supabase/config', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseConfig: () => ({ url: 'https://example.supabase.co', anonKey: 'anon' }),
    }));
    vi.doMock('@/lib/supabase/server', () => ({
      getOptionalAuthenticatedUserId: async () => null,
      createSupabaseAdminClient: () => null,
      createSupabaseServerClient: async () => ({
        auth: {
          getUser: async () => ({ data: { user: null }, error: null }),
        },
      }),
    }));

    const { GET: sessionsGet, POST: sessionsPost } = await import(
      '@/app/api/sessions/route'
    );
    const {
      GET: sessionGetById,
      PATCH: sessionPatchById,
      DELETE: sessionDeleteById,
    } = await import('@/app/api/sessions/[id]/route');
    const { POST: synthPost } = await import('@/app/api/synthesize/route');

    expect((await sessionsGet()).status).toBe(401);
    expect(
      (
        await sessionsPost(
          new Request('http://localhost/api/sessions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              searchId: '11111111-1111-4111-8111-111111111111',
            }),
          })
        )
      ).status
    ).toBe(401);

    const validUuid = '22222222-2222-4222-8222-222222222222';
    expect(
      (
        await sessionGetById(new NextRequest(`http://localhost/api/sessions/${validUuid}`), {
          params: Promise.resolve({ id: validUuid }),
        })
      ).status
    ).toBe(401);
    expect(
      (
        await sessionPatchById(
          new NextRequest(`http://localhost/api/sessions/${validUuid}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ searchId: validUuid }),
          }),
          { params: Promise.resolve({ id: validUuid }) }
        )
      ).status
    ).toBe(401);
    expect(
      (
        await sessionDeleteById(
          new NextRequest(`http://localhost/api/sessions/${validUuid}`, {
            method: 'DELETE',
          }),
          { params: Promise.resolve({ id: validUuid }) }
        )
      ).status
    ).toBe(401);

    const synthUnauth = await synthPost(
      new Request('http://localhost/api/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ searchId: validUuid }),
      })
    );
    expect(synthUnauth.status).toBe(401);
  });
});
