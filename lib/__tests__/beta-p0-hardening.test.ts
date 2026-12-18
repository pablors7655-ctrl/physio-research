import 'react/jsx-dev-runtime';
import { NextRequest } from 'next/server';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBetaAllowlistConfig, resolveBetaPolicy } from '@/lib/beta/allowlist';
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
  'BETA_LOG_REDACTED_QUERY',
  'BETA_STORE_FEEDBACK_COMMENTS',
  'SUPABASE_SERVICE_ROLE_KEY',
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'VERCEL',
  'VERCEL_ENV',
] as const;

const STRONG_SALT =
  'a1b2c3d4e5f60718293a4b5c6d7e8f9011223344556677889900aabbccddeeff';

function makeStudy(id = 'pmid:333444'): NormalizedStudy {
  return {
    id,
    title: 'Eccentric training for patellar tendinopathy',
    authors: ['P. Researcher'],
    journal: 'Br J Sports Med',
    year: 2025,
    pmid: '333444',
    pmcid: null,
    doi: '10.1136/bjsm.2025.333444',
    sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/333444/',
    pubmedUrl: 'https://pubmed.ncbi.nlm.nih.gov/333444/',
    europePmcUrl: null,
    doiUrl: 'https://doi.org/10.1136/bjsm.2025.333444',
    sources: ['pubmed'],
    publicationTypes: ['Randomized Controlled Trial'],
    meshTerms: ['Tendinopathy'],
    abstract: 'Trial abstract with clinical outcome.',
    abstractSections: [{ text: 'Trial abstract with clinical outcome.' }],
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
      title: 'Eccentric training for patellar tendinopathy',
      abstract: 'Trial abstract with clinical outcome.',
      publicationTypes: ['Randomized Controlled Trial'],
    }),
  };
}

function makeSearchPayload(): SearchResponsePayload {
  return {
    strategy: {
      originalQuestion: 'ejercicio excentrico en tendinopatia rotuliana',
      englishQuery: 'eccentric exercise in patellar tendinopathy',
      detectedLanguage: 'es',
      concepts: [],
      meshTerms: ['Tendinopathy'],
      englishKeywords: ['patellar tendinopathy'],
      pubmedQuery: '"Tendinopathy"[MeSH Terms]',
      europePmcQuery: 'TITLE:("patellar tendinopathy")',
      appliedFilters: { studyTypes: [], openAccessOnly: false },
      disclaimer: 'Exploratoria.',
    },
    audit: {
      executedAt: '2026-12-19T00:00:00.000Z',
      sources: [
        {
          source: 'pubmed',
          sourceLabel: 'PubMed',
          status: 'success',
          queryExecuted: '"Tendinopathy"',
          totalFound: 1,
          fetchedCount: 1,
          durationMs: 30,
        },
      ],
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

describe('P0 Security Hardening — Fail-Closed Production, Magic Links & Synthesis Error Sanitization', () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
    }
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    clearServerSearchStoreForTest();
    resetRateLimitsForTest();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.doUnmock('@/lib/supabase/server');
    vi.doUnmock('@/lib/supabase/config');
    vi.doUnmock('@/lib/search');
    vi.doUnmock('@/lib/synthesis');
    vi.doUnmock('@/lib/retrieval/full-text');
    vi.doUnmock('@supabase/ssr');
    vi.doUnmock('next/navigation');

    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  describe('Bloque A — Fail-closed en producción vs desarrollo local', () => {
    it.each([
      { label: 'ausente', value: undefined },
      { label: 'vacío', value: '' },
      { label: 'false', value: 'false' },
      { label: 'True', value: 'True' },
      { label: '1', value: '1' },
    ])(
      '1-4. Producción con CLOSED_BETA_ENABLED $label bloquea fail-closed a anónimos, invitados y propietario en política, páginas, proxy y APIs',
      async ({ value }) => {
        vi.stubEnv('NODE_ENV', 'production');
        if (value === undefined) delete process.env.CLOSED_BETA_ENABLED;
        else process.env.CLOSED_BETA_ENABLED = value;

        process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
        process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es,fisio2@clinica.es';

        const cfg = getBetaAllowlistConfig();
        expect(cfg.isProduction).toBe(true);
        expect(cfg.closedBetaEnabled).toBe(false);
        expect(cfg.betaUnavailable).toBe(true);

        const ownerUser = {
          id: 'uid-owner',
          email: 'owner@clinica.es',
          email_confirmed_at: '2026-12-18T10:00:00Z',
        };
        const guestUser = {
          id: 'uid-g1',
          email: 'fisio1@clinica.es',
          email_confirmed_at: '2026-12-18T10:00:00Z',
        };

        for (const actor of [null, guestUser, ownerUser]) {
          const policy = resolveBetaPolicy(actor, cfg);
          expect(policy.allowedInApp).toBe(false);
          expect(policy.canAccessValidation).toBe(false);
          expect(policy.canAccessBetaAdmin).toBe(false);
          expect(policy.reason).toBe('beta_unavailable');
        }

        vi.doMock('@/lib/supabase/config', () => ({
          isSupabaseConfigured: () => true,
          getSupabaseConfig: () => ({
            url: 'https://example.supabase.co',
            anonKey: 'anon',
          }),
        }));
        vi.doMock('@/lib/supabase/server', () => ({
          getOptionalAuthenticatedUserId: async () => ownerUser.id,
          createSupabaseAdminClient: () => null,
          createSupabaseServerClient: async () => ({
            auth: {
              getUser: async () => ({ data: { user: ownerUser }, error: null }),
            },
          }),
        }));
        vi.doMock('@supabase/ssr', () => ({
          createServerClient: () => ({
            auth: {
              getUser: async () => ({ data: { user: ownerUser }, error: null }),
            },
          }),
        }));

        vi.doMock('next/navigation', () => ({
          useRouter: () => ({
            refresh: vi.fn(),
            replace: vi.fn(),
            push: vi.fn(),
          }),
        }));

        const { proxy } = await import('@/proxy');
        const { HomeContent } = await import('@/app/page');
        const { ValidationPageContent } = await import('@/app/validation/page');
        const { BetaAdminPageContent } = await import('@/app/beta-admin/page');
        const { POST: searchPost } = await import('@/app/api/search/route');
        const { POST: synthPost } = await import('@/app/api/synthesize/route');
        const { POST: fulltextPost } = await import('@/app/api/studies/fulltext/route');
        const { GET: sessionsGet } = await import('@/app/api/sessions/route');
        const { GET: betaAdminGet } = await import('@/app/api/beta/admin/route');
        const { GET: valCasesGet } = await import('@/app/api/validation/cases/route');
        const { POST: magicLinkPost } = await import('@/app/api/auth/magic-link/route');

        // Proxy bloquea APIs y rutas secundarias con 503 sin filtrar detalles internos
        for (const path of [
          '/api/search',
          '/api/synthesize',
          '/api/studies/fulltext',
          '/api/auth/magic-link',
          '/validation',
          '/beta-admin',
          '/auth/callback',
        ]) {
          const proxyRes = await proxy(new NextRequest(`http://localhost${path}`));
          expect(proxyRes.status).toBe(503);
          const text = await proxyRes.text();
          expect(text).not.toContain('CLOSED_BETA_ENABLED');
          expect(text).not.toContain('Supabase');
        }

        // Páginas Server Component no exponen el workbench ni paneles privados
        const homeHtml = renderToStaticMarkup(await HomeContent({}));
        expect(homeHtml).toContain('no está disponible en este momento');
        expect(homeHtml).not.toContain('Buscar evidencia');
        expect(homeHtml).not.toContain('CLOSED_BETA_ENABLED');
        expect(homeHtml).not.toContain('Enviar enlace de acceso');

        const valHtml = renderToStaticMarkup(await ValidationPageContent());
        expect(valHtml).toContain('Acceso restringido');
        expect(valHtml).not.toContain('HumanValidationPanel');

        const adminHtml = renderToStaticMarkup(await BetaAdminPageContent());
        expect(adminHtml).toContain('Acceso no disponible');
        expect(adminHtml).not.toContain('Beta Admin');

        // Endpoints API devuelven 503 ACCESS_UNAVAILABLE sin filtrar variables ni secretos
        const apiResponses = await Promise.all([
          searchPost(
            new Request('http://localhost/api/search', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ question: 'dolor lumbar cronico' }),
            })
          ),
          synthPost(
            new Request('http://localhost/api/synthesize', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                searchId: '11111111-1111-4111-8111-111111111111',
              }),
            })
          ),
          fulltextPost(
            new Request('http://localhost/api/studies/fulltext', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                searchId: '11111111-1111-4111-8111-111111111111',
                studyId: 'pmid:333444',
              }),
            })
          ),
          sessionsGet(),
          betaAdminGet(new NextRequest('http://localhost/api/beta/admin')),
          valCasesGet(),
          magicLinkPost(
            new Request('http://localhost/api/auth/magic-link', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email: 'owner@clinica.es' }),
            })
          ),
        ]);

        for (const res of apiResponses) {
          expect(res.status).toBe(503);
          const body = (await res.json()) as { error?: string; code?: string };
          expect(body.code).toBe('ACCESS_UNAVAILABLE');
          expect(body.error).not.toContain('CLOSED_BETA_ENABLED');
          expect(body.error).not.toContain('Supabase');
        }
      }
    );

    it('5-7 & 9. Producción con CLOSED_BETA_ENABLED=true aplica allowlist equivalente en páginas, proxy y APIs para invitado, no autorizado y propietario', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      process.env.CLOSED_BETA_ENABLED = 'true';
      process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
      process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es,fisio2@clinica.es';
      process.env.BETA_TELEMETRY_SALT = STRONG_SALT;
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role';
      process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'dummy-gemini-key';

      let currentUser: {
        id: string;
        email: string;
        email_confirmed_at: string | null;
      } | null = null;

      vi.doMock('@/lib/supabase/config', () => ({
        isSupabaseConfigured: () => true,
        getSupabaseConfig: () => ({
          url: 'https://example.supabase.co',
          anonKey: 'anon',
        }),
      }));
      vi.doMock('@/lib/supabase/server', () => ({
        getOptionalAuthenticatedUserId: async () => currentUser?.id ?? null,
        createSupabaseAdminClient: () => ({
          rpc: async () => ({
            data: [{ allowed: true, remaining: 19, retry_after_seconds: 60 }],
            error: null,
          }),
          from: () => ({
            insert: () => ({
              error: null,
              select: () => ({
                single: async () => ({ data: { id: 'ev-1' }, error: null }),
              }),
            }),
          }),
        }),
        createSupabaseServerClient: async () => ({
          auth: {
            getUser: async () => ({ data: { user: currentUser }, error: null }),
          },
        }),
      }));
      vi.doMock('@supabase/ssr', () => ({
        createServerClient: () => ({
          auth: {
            getUser: async () => ({ data: { user: currentUser }, error: null }),
          },
        }),
      }));
      vi.doMock('@/lib/search', () => ({
        executeClinicalSearch: async () => makeSearchPayload(),
      }));
      vi.doMock('@/lib/synthesis', () => ({
        SynthesisConfigError: class SynthesisConfigError extends Error {},
        InsufficientEvidenceError: class InsufficientEvidenceError extends Error {},
        generateClinicalSynthesis: async () => ({
          clinical_synthesis: {
            what_we_know: 'El ejercicio excéntrico mejora la tendinopatía [1].',
            what_we_do_not_know: 'Faltan estudios a largo plazo.',
            contradictory_results: 'Sin contradicciones relevantes.',
            statistical_vs_clinical_relevance: 'Diferencia clínicamente relevante.',
          },
          claims: [
            {
              claim_id: 'C1',
              claim_text: 'El ejercicio excéntrico muestra mejoría en tendinopatía.',
              supporting_study_ids: ['pmid:333444'],
              contradicting_study_ids: [],
              evidence_relationship: 'direct_support',
              source_location: 'abstract',
              confidence_or_uncertainty: 'Moderada.',
              explanation: 'Respaldado por ensayo clínico.',
            },
          ],
          study_citations: [
            {
              citationNumber: 1,
              studyId: 'pmid:333444',
              title: 'Eccentric training for patellar tendinopathy',
              year: 2025,
              pmid: '333444',
              doi: '10.1136/bjsm.2025.333444',
              consultationScope: 'abstract_only',
            },
          ],
          metadata: {
            model: 'gemini-3.1-flash-lite',
            generatedAt: '2026-12-19T00:00:00.000Z',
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
      }));

      vi.doMock('@/lib/search', () => ({
        executeClinicalSearch: async () => makeSearchPayload(),
      }));
      vi.doMock('next/navigation', () => ({
        useRouter: () => ({
          refresh: vi.fn(),
          replace: vi.fn(),
          push: vi.fn(),
        }),
      }));

      const { proxy } = await import('@/proxy');
      const { HomeContent } = await import('@/app/page');
      const { ValidationPageContent } = await import('@/app/validation/page');
      const { BetaAdminPageContent } = await import('@/app/beta-admin/page');
      const { POST: searchPost } = await import('@/app/api/search/route');
      const { POST: synthPost } = await import('@/app/api/synthesize/route');
      const { POST: fulltextPost } = await import('@/app/api/studies/fulltext/route');
      const { GET: betaAdminGet } = await import('@/app/api/beta/admin/route');
      const { GET: valCasesGet } = await import('@/app/api/validation/cases/route');

      // 6. Usuario no autorizado -> bloqueado en UI y APIs (403)
      currentUser = {
        id: 'uid-outsider',
        email: 'intruso@gmail.com',
        email_confirmed_at: '2026-12-18T10:00:00Z',
      };
      expect(
        (await proxy(new NextRequest('http://localhost/api/search'))).status
      ).toBe(403);
      expect(
        (
          await searchPost(
            new Request('http://localhost/api/search', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ question: 'tendinopatia rotuliana' }),
            })
          )
        ).status
      ).toBe(403);
      expect(
        (
          await fulltextPost(
            new Request('http://localhost/api/studies/fulltext', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                searchId: '11111111-1111-4111-8111-111111111111',
                studyId: 'pmid:333444',
              }),
            })
          )
        ).status
      ).toBe(403);
      const outsiderHomeHtml = renderToStaticMarkup(await HomeContent({}));
      expect(outsiderHomeHtml).toContain('no está autorizada');
      expect(outsiderHomeHtml).not.toContain('Buscar evidencia');

      // 5. Invitado autorizado -> entra en app, busca y sintetiza, pero NO entra en /validation ni /beta-admin
      currentUser = {
        id: 'uid-g1',
        email: 'fisio1@clinica.es',
        email_confirmed_at: '2026-12-18T10:00:00Z',
      };
      const guestHomeHtml = renderToStaticMarkup(await HomeContent({}));
      expect(guestHomeHtml).toContain('Buscar evidencia');
      expect(guestHomeHtml).not.toContain('Beta Admin');

      expect(
        renderToStaticMarkup(await ValidationPageContent())
      ).toContain('Acceso restringido');
      expect(
        renderToStaticMarkup(await BetaAdminPageContent())
      ).toContain('Acceso restringido al propietario');
      expect(
        (await proxy(new NextRequest('http://localhost/validation'))).status
      ).toBe(403);
      expect(
        (await proxy(new NextRequest('http://localhost/beta-admin'))).status
      ).toBe(403);
      expect(
        (await betaAdminGet(new NextRequest('http://localhost/api/beta/admin'))).status
      ).toBe(403);
      expect((await valCasesGet()).status).toBe(403);

      const guestSearchRes = await searchPost(
        new Request('http://localhost/api/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: 'tendinopatia rotuliana' }),
        })
      );
      expect(guestSearchRes.status).toBe(200);
      const guestSearchJson = (await guestSearchRes.json()) as {
        searchId: string;
      };
      expect(guestSearchJson.searchId).toBeTruthy();

      const guestSynthRes = await synthPost(
        new Request('http://localhost/api/synthesize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ searchId: guestSearchJson.searchId }),
        })
      );
      expect(guestSynthRes.status).toBe(200);

      // 7. Propietario -> acceso completo a app, /validation y /beta-admin
      currentUser = {
        id: 'uid-owner',
        email: 'owner@clinica.es',
        email_confirmed_at: '2026-12-18T10:00:00Z',
      };
      const ownerHomeHtml = renderToStaticMarkup(await HomeContent({}));
      expect(ownerHomeHtml).toContain('Buscar evidencia');
      expect(ownerHomeHtml).toContain('Beta Admin');
      expect(ownerHomeHtml).toContain('Validación');
      expect(
        (await proxy(new NextRequest('http://localhost/beta-admin'))).status
      ).toBe(200);
      expect(
        (await proxy(new NextRequest('http://localhost/validation'))).status
      ).toBe(200);
      expect((await valCasesGet()).status).toBe(200);
      const ownerAdminTree = await BetaAdminPageContent();
      expect(ownerAdminTree.type).not.toBe('main');
    });

    it('8. Desarrollo local sin CLOSED_BETA_ENABLED conserva el flujo abierto para desarrollar', async () => {
      vi.stubEnv('NODE_ENV', 'development');
      delete process.env.CLOSED_BETA_ENABLED;

      const cfg = getBetaAllowlistConfig();
      expect(cfg.isProduction).toBe(false);
      expect(cfg.closedBetaEnabled).toBe(false);
      expect(cfg.betaUnavailable).toBe(false);

      const anonPolicy = resolveBetaPolicy(null, cfg);
      expect(anonPolicy.allowedInApp).toBe(true);

      vi.doMock('@/lib/supabase/config', () => ({
        isSupabaseConfigured: () => false,
        getSupabaseConfig: () => null,
      }));
      vi.doMock('@/lib/search', () => ({
        executeClinicalSearch: async () => makeSearchPayload(),
      }));
      vi.doMock('next/navigation', () => ({
        useRouter: () => ({
          refresh: vi.fn(),
          replace: vi.fn(),
          push: vi.fn(),
        }),
      }));

      const { proxy } = await import('@/proxy');
      const { HomeContent } = await import('@/app/page');
      const { POST: searchPost } = await import('@/app/api/search/route');

      expect(
        (await proxy(new NextRequest('http://localhost/api/search'))).status
      ).toBe(200);
      const homeHtml = renderToStaticMarkup(await HomeContent({}));
      expect(homeHtml).toContain('Buscar evidencia');

      const searchRes = await searchPost(
        new Request('http://localhost/api/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: 'dolor lumbar cronico' }),
        })
      );
      expect(searchRes.status).toBe(200);
    });
  });

  describe('Bloque B — Magic Links sin registro público y callback autorizado', () => {
    it('rechaza correos fuera de allowlist, usa shouldCreateUser: false para autorizados y oculta el registro en AuthSheet', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      process.env.CLOSED_BETA_ENABLED = 'true';
      process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
      process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es,fisio2@clinica.es';

      const otpCalls: Array<{
        email: string;
        options?: { emailRedirectTo?: string; shouldCreateUser?: boolean };
      }> = [];
      let nextOtpError: { message: string } | null = null;

      vi.doMock('@/lib/supabase/config', () => ({
        isSupabaseConfigured: () => true,
        getSupabaseConfig: () => ({
          url: 'https://example.supabase.co',
          anonKey: 'anon',
        }),
      }));
      vi.doMock('@/lib/supabase/server', () => ({
        createSupabaseAdminClient: () => null,
        createSupabaseServerClient: async () => ({
          auth: {
            signInWithOtp: async (payload: {
              email: string;
              options?: { emailRedirectTo?: string; shouldCreateUser?: boolean };
            }) => {
              otpCalls.push(payload);
              return { data: { user: null, session: null }, error: nextOtpError };
            },
          },
        }),
      }));

      const { POST: magicLinkPost } = await import('@/app/api/auth/magic-link/route');

      // 1. Correo no autorizado -> mismo HTTP 200 genérico (sin enumeración) y no invoca signInWithOtp
      const outsiderRes = await magicLinkPost(
        new Request('https://physio.example/api/auth/magic-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'desconocido@gmail.com' }),
        })
      );
      expect(outsiderRes.status).toBe(200);
      expect(otpCalls).toHaveLength(0);

      // 2. Invitado autorizado -> mismo HTTP 200 y cuerpo, llamando signInWithOtp con shouldCreateUser: false
      const invitedRes = await magicLinkPost(
        new Request('https://physio.example/api/auth/magic-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: '  Fisio1@Clinica.es  ' }),
        })
      );
      expect(invitedRes.status).toBe(200);
      expect(await outsiderRes.json()).toEqual(await invitedRes.json());
      expect(otpCalls).toHaveLength(1);
      expect(otpCalls[0]).toEqual({
        email: 'fisio1@clinica.es',
        options: {
          emailRedirectTo: 'https://physio.example/auth/callback',
          shouldCreateUser: false,
        },
      });

      // 3. Error de Supabase Auth no filtra detalles internos
      nextOtpError = {
        message: 'Signups not allowed for otp on internal host db.local',
      };
      const errorRes = await magicLinkPost(
        new Request('https://physio.example/api/auth/magic-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'owner@clinica.es' }),
        })
      );
      expect(errorRes.status).toBe(502);
      const errBody = (await errorRes.json()) as { error: string };
      expect(errBody.error).not.toContain('Signups not allowed');
      expect(errBody.error).not.toContain('db.local');

      // 4. AuthSheet y ClosedBetaGate en modo beta cerrada no muestran registro público
      vi.doMock('next/navigation', () => ({
        useRouter: () => ({
          refresh: vi.fn(),
          replace: vi.fn(),
          push: vi.fn(),
        }),
      }));
      vi.doMock('@/components/ui/sheet', () => ({
        Sheet: ({
          open,
          children,
        }: {
          open: boolean;
          children: React.ReactNode;
        }) => (open ? createElement('div', null, children) : null),
        SheetContent: ({ children }: { children: React.ReactNode }) =>
          createElement('div', null, children),
        SheetHeader: ({ children }: { children: React.ReactNode }) =>
          createElement('div', null, children),
        SheetTitle: ({ children }: { children: React.ReactNode }) =>
          createElement('h2', null, children),
        SheetDescription: ({ children }: { children: React.ReactNode }) =>
          createElement('p', null, children),
      }));
      const { ClosedBetaGate } = await import(
        '@/components/physio/closed-beta-gate'
      );
      const { AuthSheet } = await import('@/components/physio/auth-sheet');

      const betaGateHtml = renderToStaticMarkup(
        createElement(ClosedBetaGate, {
          supabaseConfigured: true,
          authenticated: false,
          reason: 'unauthenticated',
        })
      );
      expect(betaGateHtml).toContain('Enlace mágico');
      expect(betaGateHtml).not.toContain('Crear cuenta');
      expect(betaGateHtml).not.toContain('Registrar cuenta');

      const betaUnavailableHtml = renderToStaticMarkup(
        createElement(ClosedBetaGate, {
          supabaseConfigured: false,
          authenticated: false,
          reason: 'beta_unavailable',
        })
      );
      expect(betaUnavailableHtml).toContain('no está disponible en este momento');
      expect(betaUnavailableHtml).not.toContain('Enviar enlace de acceso');
      expect(betaUnavailableHtml).not.toContain('CLOSED_BETA_ENABLED');

      const authSheetClosedBetaHtml = renderToStaticMarkup(
        createElement(AuthSheet, {
          open: true,
          onOpenChange: () => {},
          supabaseConfigured: true,
          closedBetaEnabled: true,
          onAuthenticated: () => {},
        })
      );
      expect(authSheetClosedBetaHtml).toContain('Entrar');
      expect(authSheetClosedBetaHtml).toContain('Enlace email');
      expect(authSheetClosedBetaHtml).not.toContain('Crear cuenta');
      expect(authSheetClosedBetaHtml).not.toContain('Registrar cuenta');

      const authSheetOpenHtml = renderToStaticMarkup(
        createElement(AuthSheet, {
          open: true,
          onOpenChange: () => {},
          supabaseConfigured: true,
          closedBetaEnabled: false,
          onAuthenticated: () => {},
        })
      );
      expect(authSheetOpenHtml).toContain('Crear cuenta');
      vi.doUnmock('@/components/ui/sheet');
    });

    it('callback re-verifica autorización en servidor, expulsa no autorizados o sin email confirmado y bloquea si beta no está activa en producción', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
      process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es';

      let currentUser: {
        id: string;
        email: string;
        email_confirmed_at: string | null;
      } | null = null;
      let signOutCalled = 0;
      let exchangeCalled = 0;

      vi.doMock('@/lib/supabase/config', () => ({
        isSupabaseConfigured: () => true,
        getSupabaseConfig: () => ({
          url: 'https://example.supabase.co',
          anonKey: 'anon',
        }),
      }));
      vi.doMock('@/lib/supabase/server', () => ({
        createSupabaseServerClient: async () => ({
          auth: {
            exchangeCodeForSession: async () => {
              exchangeCalled += 1;
              return { error: null };
            },
            verifyOtp: async () => ({ error: null }),
            getUser: async () => ({ data: { user: currentUser }, error: null }),
            signOut: async () => {
              signOutCalled += 1;
              return { error: null };
            },
          },
        }),
      }));

      const { GET: callbackGet } = await import('@/app/auth/callback/route');

      // 1. Producción sin CLOSED_BETA_ENABLED='true' -> bloqueado sin intercambiar código
      delete process.env.CLOSED_BETA_ENABLED;
      const unavailableRes = await callbackGet(
        new Request('https://physio.example/auth/callback?code=abc')
      );
      expect(unavailableRes.status).toBe(307);
      expect(unavailableRes.headers.get('location')).toBe(
        'https://physio.example/?beta_error=unavailable'
      );
      expect(exchangeCalled).toBe(0);

      // 2. Beta activa + usuario no allowlisted -> signOut y redirect unauthorized
      process.env.CLOSED_BETA_ENABLED = 'true';
      currentUser = {
        id: 'uid-x',
        email: 'intruso@gmail.com',
        email_confirmed_at: '2026-12-18T10:00:00Z',
      };
      const outsiderRes = await callbackGet(
        new Request('https://physio.example/auth/callback?code=abc')
      );
      expect(outsiderRes.headers.get('location')).toBe(
        'https://physio.example/?beta_error=unauthorized'
      );
      expect(signOutCalled).toBe(1);

      // 3. Beta activa + invitado con email_confirmed_at: null -> signOut y redirect unauthorized
      currentUser = {
        id: 'uid-g1',
        email: 'fisio1@clinica.es',
        email_confirmed_at: null,
      };
      const unconfirmedRes = await callbackGet(
        new Request('https://physio.example/auth/callback?code=abc')
      );
      expect(unconfirmedRes.headers.get('location')).toBe(
        'https://physio.example/?beta_error=unauthorized'
      );
      expect(signOutCalled).toBe(2);

      // 4. Beta activa + invitado confirmado -> acceso permitido
      currentUser = {
        id: 'uid-g1',
        email: 'fisio1@clinica.es',
        email_confirmed_at: '2026-12-18T10:00:00Z',
      };
      const okRes = await callbackGet(
        new Request('https://physio.example/auth/callback?code=abc')
      );
      expect(okRes.headers.get('location')).toBe('https://physio.example/');
      expect(signOutCalled).toBe(2);
    });
  });

  describe('Bloque C — Respuesta genérica de errores en /api/synthesize', () => {
    it('oculta secretos, rutas y detalles internos en respuestas externas 502 y 503 mientras conserva telemetría sanitizada', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      process.env.CLOSED_BETA_ENABLED = 'true';
      process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
      process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es';
      process.env.BETA_TELEMETRY_SALT = STRONG_SALT;
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role';
      process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'AIzaSyFakeSecretKey123456789012345';

      const searchId = saveServerSearchSession(
        makeSearchPayload(),
        {},
        null,
        'uid-g1'
      );
      const insertedTelemetry: Array<Record<string, unknown>> = [];
      let mode: 'throw_secret' | 'throw_config' = 'throw_secret';

      vi.doMock('@/lib/supabase/config', () => ({
        isSupabaseConfigured: () => true,
        getSupabaseConfig: () => ({
          url: 'https://example.supabase.co',
          anonKey: 'anon',
        }),
      }));
      vi.doMock('@/lib/supabase/server', () => ({
        getOptionalAuthenticatedUserId: async () => 'uid-g1',
        createSupabaseAdminClient: () => ({
          rpc: async () => ({
            data: [{ allowed: true, remaining: 14, retry_after_seconds: 60 }],
            error: null,
          }),
          from: (table: string) => {
            if (table === 'beta_telemetry_events') {
              return {
                insert: (row: Record<string, unknown>) => {
                  insertedTelemetry.push(row);
                  return { error: null };
                },
              };
            }
            return { insert: async () => ({ error: null }) };
          },
        }),
        createSupabaseServerClient: async () => ({
          auth: {
            getUser: async () => ({
              data: {
                user: {
                  id: 'uid-g1',
                  email: 'fisio1@clinica.es',
                  email_confirmed_at: '2026-12-18T10:00:00Z',
                },
              },
              error: null,
            }),
          },
        }),
      }));
      vi.doMock('@/lib/retrieval/full-text', () => ({
        enrichTopStudiesWithOpenAccessFullText: async (studies: NormalizedStudy[]) => ({
          updatedStudies: studies,
          fullTextByStudyId: {},
          stats: {
            attempted: 0,
            succeededOpen: 0,
            partial: 0,
            notAccessible: 0,
            failed: 0,
          },
          provenanceByStudyId: {},
        }),
      }));

      class MockSynthesisConfigError extends Error {}
      class MockInsufficientEvidenceError extends Error {}

      vi.doMock('@/lib/synthesis', () => ({
        SynthesisConfigError: MockSynthesisConfigError,
        InsufficientEvidenceError: MockInsufficientEvidenceError,
        generateClinicalSynthesis: async () => {
          if (mode === 'throw_config') {
            throw new MockSynthesisConfigError(
              'Falta GOOGLE_GENERATIVE_AI_API_KEY en /var/task/app'
            );
          }
          throw new Error(
            'Upstream error at C:\\Users\\pablo\\secret\\path calling https://generativelanguage.googleapis.com/v1beta/models?key=AIzaSyFakeSecretKey123456789012345 Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig123'
          );
        },
      }));

      const { POST: synthPost } = await import('@/app/api/synthesize/route');

      // 1. Error 502 con secreto/ruta/URL -> respuesta externa totalmente genérica
      const res502 = await synthPost(
        new Request('http://localhost/api/synthesize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ searchId }),
        })
      );
      expect(res502.status).toBe(502);
      const body502 = (await res502.json()) as { error: string; code?: string };
      expect(body502.code).toBe('SYNTHESIS_FAILED');
      expect(body502.error).not.toContain('AIzaSy');
      expect(body502.error).not.toContain('eyJhbGci');
      expect(body502.error).not.toContain('generativelanguage');
      expect(body502.error).not.toContain('C:\\Users');
      expect(body502.error).not.toContain('Bearer');

      // Registro interno sanitizado en telemetría
      expect(insertedTelemetry).toHaveLength(1);
      const logged502 = String(insertedTelemetry[0].error_message);
      expect(logged502).not.toContain('AIzaSyFakeSecretKey123456789012345');
      expect(logged502).not.toContain('eyJhbGciOiJIUzI1NiJ9');
      expect(logged502).not.toContain('C:\\Users\\pablo');
      expect(logged502).toContain('[QUERY_REDACTED]');
      expect(logged502).toContain('[PATH_REDACTED]');

      // 2. Error 503 SynthesisConfigError -> sin nombres de variables ni rutas
      mode = 'throw_config';
      const res503 = await synthPost(
        new Request('http://localhost/api/synthesize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ searchId }),
        })
      );
      expect(res503.status).toBe(503);
      const body503 = (await res503.json()) as { error: string; code?: string };
      expect(body503.code).toBe('SYNTHESIS_UNAVAILABLE');
      expect(body503.error).not.toContain('GOOGLE_GENERATIVE_AI_API_KEY');
      expect(body503.error).not.toContain('/var/task');
      expect(String(insertedTelemetry[1].error_message)).toContain('[PATH_REDACTED]');
    });
  });
});
