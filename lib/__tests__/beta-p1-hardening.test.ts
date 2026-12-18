import 'react/jsx-dev-runtime';
import { NextRequest } from 'next/server';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { evaluateStudyMetadata } from '@/lib/evaluation';
import {
  clearServerSearchStoreForTest,
  saveServerSearchSession,
} from '@/lib/search/session-store';
import { resetRateLimitsForTest } from '@/lib/security/rate-limit';
import {
  performClientSignOut,
  SIGN_OUT_GENERIC_ERROR,
} from '@/lib/supabase/sign-out';
import type { NormalizedStudy, SearchResponsePayload } from '@/lib/types';

const ENV_KEYS = [
  'CLOSED_BETA_ENABLED',
  'BETA_OWNER_EMAIL',
  'BETA_INVITED_EMAILS',
  'BETA_VALIDATION_ALLOWED_EMAILS',
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
] as const;

function makeStudy(id = 'pmid:444555'): NormalizedStudy {
  return {
    id,
    title: 'Motor control exercise for chronic low back pain',
    authors: ['J. Clinician'],
    journal: 'JOSPT',
    year: 2025,
    pmid: '444555',
    pmcid: null,
    doi: '10.2519/jospt.2025.444555',
    sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/444555/',
    pubmedUrl: 'https://pubmed.ncbi.nlm.nih.gov/444555/',
    europePmcUrl: null,
    doiUrl: 'https://doi.org/10.2519/jospt.2025.444555',
    sources: ['pubmed'],
    publicationTypes: ['Randomized Controlled Trial'],
    meshTerms: ['Low Back Pain'],
    abstract: 'Clinical trial abstract.',
    abstractSections: [{ text: 'Clinical trial abstract.' }],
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
      title: 'Motor control exercise for chronic low back pain',
      abstract: 'Clinical trial abstract.',
      publicationTypes: ['Randomized Controlled Trial'],
    }),
  };
}

function makeSearchPayload(): SearchResponsePayload {
  return {
    strategy: {
      originalQuestion: 'control motor en dolor lumbar crónico',
      englishQuery: 'motor control exercise chronic low back pain',
      detectedLanguage: 'es',
      concepts: [],
      meshTerms: ['Low Back Pain'],
      englishKeywords: ['motor control'],
      pubmedQuery: '"Low Back Pain"[MeSH Terms]',
      europePmcQuery: 'TITLE:("low back pain")',
      appliedFilters: { studyTypes: [], openAccessOnly: false },
      disclaimer: 'Exploratoria.',
    },
    audit: {
      executedAt: '2026-12-19T00:00:00.000Z',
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

describe('P1 Security Hardening — Anti-enumeración Magic Link, Cierre de sesión y Sanitización de errores', () => {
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
    vi.unstubAllEnvs();
    vi.doUnmock('@/lib/supabase/server');
    vi.doUnmock('@/lib/supabase/config');
    vi.doUnmock('next/navigation');

    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  describe('1. Magic Link sin enumeración de correos', () => {
    it('devuelve idéntico HTTP 200 y cuerpo JSON para autorizados y no autorizados, sin invocar Supabase para no autorizados', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      process.env.CLOSED_BETA_ENABLED = 'true';
      process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
      process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es,fisio2@clinica.es';

      let createClientCalls = 0;
      const otpCalls: Array<{
        email: string;
        options?: { emailRedirectTo?: string; shouldCreateUser?: boolean };
      }> = [];
      let simulatedOtpError: { message: string } | null = null;

      vi.doMock('@/lib/supabase/config', () => ({
        isSupabaseConfigured: () => true,
        getSupabaseConfig: () => ({
          url: 'https://example.supabase.co',
          anonKey: 'anon',
        }),
      }));
      vi.doMock('@/lib/supabase/server', () => ({
        createSupabaseAdminClient: () => null,
        createSupabaseServerClient: async () => {
          createClientCalls += 1;
          return {
            auth: {
              signInWithOtp: async (payload: {
                email: string;
                options?: {
                  emailRedirectTo?: string;
                  shouldCreateUser?: boolean;
                };
              }) => {
                otpCalls.push(payload);
                return {
                  data: { user: null, session: null },
                  error: simulatedOtpError,
                };
              },
            },
          };
        },
      }));

      const { POST: magicLinkPost } = await import(
        '@/app/api/auth/magic-link/route'
      );

      // Correo no autorizado -> HTTP 200 idéntico, cero llamadas a Supabase
      const unauthorizedRes = await magicLinkPost(
        new Request('https://physio.example/api/auth/magic-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'externo@hospital.org' }),
        })
      );
      expect(unauthorizedRes.status).toBe(200);
      const unauthorizedBody = (await unauthorizedRes.json()) as Record<
        string,
        unknown
      >;
      expect(createClientCalls).toBe(0);
      expect(otpCalls).toHaveLength(0);

      // Correo autorizado -> mismo HTTP 200, mismo cuerpo exacto, shouldCreateUser: false
      const authorizedRes = await magicLinkPost(
        new Request('https://physio.example/api/auth/magic-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'fisio2@clinica.es' }),
        })
      );
      expect(authorizedRes.status).toBe(200);
      const authorizedBody = (await authorizedRes.json()) as Record<
        string,
        unknown
      >;

      expect(unauthorizedBody).toEqual(authorizedBody);
      expect(authorizedBody).toEqual({
        sent: true,
        message:
          'Si tu cuenta está autorizada, recibirás un enlace de acceso en tu correo electrónico.',
      });
      expect(createClientCalls).toBe(1);
      expect(otpCalls).toHaveLength(1);
      expect(otpCalls[0].options?.shouldCreateUser).toBe(false);

      // Error de Supabase en autorizado -> respuesta 502 controlada sin detalles internos
      simulatedOtpError = {
        message:
          'SMTP error connecting to internal-mail.supabase.local with key=AIzaSySecret12345678901234567890',
      };
      const failedRes = await magicLinkPost(
        new Request('https://physio.example/api/auth/magic-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'owner@clinica.es' }),
        })
      );
      expect(failedRes.status).toBe(502);
      const failedBody = (await failedRes.json()) as { error: string };
      expect(failedBody.error).not.toContain('SMTP');
      expect(failedBody.error).not.toContain('internal-mail');
      expect(failedBody.error).not.toContain('AIzaSy');
    });
  });

  describe('2. Cierre de sesión completo en cliente y limpieza de estados clínicos', () => {
    it('limpia resultados, síntesis, fullText, historial, validación y redirige con refresh al cerrar sesión; mantiene coherencia si signOut falla', async () => {
      const replaceMock = vi.fn();
      const refreshMock = vi.fn();

      // Estado simulado con datos clínicos y de validación cargados
      let clientState = {
        userEmail: 'fisio1@clinica.es' as string | null,
        question: 'ejercicio excéntrico en tendinopatía',
        result: makeSearchPayload() as SearchResponsePayload | null,
        synthesis: { summary: 'Síntesis clínica previa' } as Record<
          string,
          unknown
        > | null,
        fullTextByStudyId: {
          'pmid:444555': [{ heading: 'Results', text: 'Full text section.' }],
        } as Record<string, unknown>,
        historySessions: [{ id: 'sess-1', title: 'Consulta guardada' }],
        activeSessionId: 'sess-1' as string | null,
        flaggedStudyForFeedback: makeStudy() as NormalizedStudy | null,
        persistenceMessage: 'Guardada en historial' as string | null,
        validationCases: [{ questionId: 'Q01' }],
        validationReviews: { Q01: { id: 'rev-1' } } as Record<string, unknown>,
        reviewerNotes: 'Nota privada de validación',
      };

      const clearAll = () => {
        clientState = {
          userEmail: null,
          question: '',
          result: null,
          synthesis: null,
          fullTextByStudyId: {},
          historySessions: [],
          activeSessionId: null,
          flaggedStudyForFeedback: null,
          persistenceMessage: null,
          validationCases: [],
          validationReviews: {},
          reviewerNotes: '',
        };
      };

      // 1. Caso fallo de signOut() -> no limpia estado ni redirige, devuelve error genérico
      const failingRes = await performClientSignOut({
        supabase: {
          auth: {
            signOut: async () => ({
              error: { message: 'Network timeout', name: 'AuthError', status: 500 },
            }),
          },
        },
        router: { replace: replaceMock, refresh: refreshMock },
        onCleared: clearAll,
      });

      expect(failingRes.ok).toBe(false);
      expect(failingRes.errorMessage).toBe(SIGN_OUT_GENERIC_ERROR);
      expect(replaceMock).not.toHaveBeenCalled();
      expect(refreshMock).not.toHaveBeenCalled();
      expect(clientState.userEmail).toBe('fisio1@clinica.es');
      expect(clientState.result).not.toBeNull();
      expect(clientState.synthesis).not.toBeNull();
      expect(Object.keys(clientState.fullTextByStudyId)).toHaveLength(1);
      expect(clientState.validationCases).toHaveLength(1);

      // 2. Caso excepción en signOut() -> mismo comportamiento seguro
      const throwingRes = await performClientSignOut({
        supabase: {
          auth: {
            signOut: async () => {
              throw new Error('Unexpected failure');
            },
          },
        },
        router: { replace: replaceMock, refresh: refreshMock },
        onCleared: clearAll,
      });
      expect(throwingRes.ok).toBe(false);
      expect(replaceMock).not.toHaveBeenCalled();
      expect(refreshMock).not.toHaveBeenCalled();

      // 3. Caso éxito en signOut() -> limpia todos los estados clínicos y ejecuta router.replace('/') + router.refresh()
      const okRes = await performClientSignOut({
        supabase: {
          auth: {
            signOut: async () => ({ error: null }),
          },
        },
        router: { replace: replaceMock, refresh: refreshMock },
        onCleared: clearAll,
      });

      expect(okRes).toEqual({ ok: true });
      expect(clientState.userEmail).toBeNull();
      expect(clientState.question).toBe('');
      expect(clientState.result).toBeNull();
      expect(clientState.synthesis).toBeNull();
      expect(clientState.fullTextByStudyId).toEqual({});
      expect(clientState.historySessions).toEqual([]);
      expect(clientState.activeSessionId).toBeNull();
      expect(clientState.flaggedStudyForFeedback).toBeNull();
      expect(clientState.persistenceMessage).toBeNull();
      expect(clientState.validationCases).toEqual([]);
      expect(clientState.validationReviews).toEqual({});
      expect(clientState.reviewerNotes).toBe('');
      expect(replaceMock).toHaveBeenCalledWith('/');
      expect(refreshMock).toHaveBeenCalledTimes(1);

      // 4. Verificación de render inicial limpio (sin resultados clínicos ni paneles de validación visibles)
      vi.doMock('next/navigation', () => ({
        useRouter: () => ({
          replace: replaceMock,
          refresh: refreshMock,
          push: vi.fn(),
        }),
      }));
      const { PhysioSearchWorkbench } = await import(
        '@/components/physio/physio-search-workbench'
      );
      const { HumanValidationPanel } = await import(
        '@/components/physio/human-validation-panel'
      );

      const workbenchHtml = renderToStaticMarkup(
        createElement(PhysioSearchWorkbench, {
          supabaseConfigured: true,
          closedBetaEnabled: true,
        })
      );
      expect(workbenchHtml).not.toContain('Motor control exercise');
      expect(workbenchHtml).not.toContain('Síntesis clínica generada');

      const validationHtml = renderToStaticMarkup(
        createElement(HumanValidationPanel, {
          supabaseConfigured: true,
          closedBetaEnabled: true,
        })
      );
      expect(validationHtml).not.toContain('Q01');
    });
  });

  describe('3. Sanitización de errores de Supabase en sesiones y validación', () => {
    it('nunca expone detalles SQL/PostgREST en GET/POST /api/sessions, PATCH/DELETE /api/sessions/[id] ni GET/POST /api/validation/reviews y conserva correlationId', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      process.env.CLOSED_BETA_ENABLED = 'true';
      process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
      process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es';

      const secretSqlMessage =
        'permission denied for table public.research_sessions schema pg_catalog at postgresql://postgres:SuperSecretPass@db.internal:5432/postgres';
      const searchId = saveServerSearchSession(
        makeSearchPayload(),
        {},
        null,
        'uid-owner'
      );
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      let failMode: 'list' | 'insert_session' | 'insert_studies' | 'patch_cleanup' | 'patch_studies' | 'delete' | 'val_get' | 'val_lookup' | 'val_upsert' =
        'list';

      vi.doMock('@/lib/supabase/config', () => ({
        isSupabaseConfigured: () => true,
        getSupabaseConfig: () => ({
          url: 'https://example.supabase.co',
          anonKey: 'anon',
        }),
      }));

      vi.doMock('@/lib/supabase/server', () => ({
        getOptionalAuthenticatedUserId: async () => 'uid-owner',
        createSupabaseAdminClient: () => null,
        createSupabaseServerClient: async () => ({
          auth: {
            getUser: async () => ({
              data: {
                user: {
                  id: 'uid-owner',
                  email: 'owner@clinica.es',
                  email_confirmed_at: '2026-12-18T10:00:00Z',
                },
              },
              error: null,
            }),
          },
          from: (table: string) => {
            if (table === 'research_sessions') {
              return {
                select: () => ({
                  order: () => ({
                    limit: async () => ({
                      data: null,
                      error: { message: secretSqlMessage },
                    }),
                  }),
                }),
                insert: () => ({
                  select: () => ({
                    single: async () =>
                      failMode === 'insert_session'
                        ? { data: null, error: { message: secretSqlMessage } }
                        : {
                            data: {
                              id: '33333333-3333-4333-8333-333333333333',
                              title: 'Test',
                              created_at: '2026-12-19T00:00:00Z',
                              updated_at: '2026-12-19T00:00:00Z',
                            },
                            error: null,
                          },
                  }),
                }),
                update: () => ({
                  eq: () => ({
                    select: () => ({
                      single: async () => ({
                        data: {
                          id: '33333333-3333-4333-8333-333333333333',
                          title: 'Test',
                          created_at: '2026-12-19T00:00:00Z',
                          updated_at: '2026-12-19T00:00:00Z',
                        },
                        error: null,
                      }),
                    }),
                  }),
                }),
                delete: () => ({
                  eq: () => ({
                    select: async () => ({
                      data: null,
                      error: { message: secretSqlMessage },
                    }),
                    then: undefined,
                  }),
                }),
              };
            }
            if (table === 'session_studies') {
              return {
                insert: async () => ({
                  error:
                    failMode === 'insert_studies' || failMode === 'patch_studies'
                      ? { message: secretSqlMessage }
                      : null,
                }),
                delete: () => ({
                  eq: async () => ({
                    error:
                      failMode === 'patch_cleanup'
                        ? { message: secretSqlMessage }
                        : null,
                  }),
                }),
              };
            }
            if (table === 'session_claims') {
              return {
                delete: () => ({ eq: async () => ({ error: null }) }),
              };
            }
            if (table === 'clinical_validation_reviews') {
              return {
                select: () => ({
                  eq: () => ({
                    order: async () => ({
                      data: null,
                      error: { message: secretSqlMessage },
                    }),
                    eq: () => ({
                      eq: () => ({
                        maybeSingle: async () =>
                          failMode === 'val_lookup'
                            ? { data: null, error: { message: secretSqlMessage } }
                            : { data: null, error: null },
                      }),
                    }),
                  }),
                }),
                upsert: () => ({
                  select: () => ({
                    single: async () => ({
                      data: null,
                      error: { message: secretSqlMessage },
                    }),
                  }),
                }),
              };
            }
            return {};
          },
        }),
      }));

      const { GET: sessionsGet, POST: sessionsPost } = await import(
        '@/app/api/sessions/route'
      );
      const { PATCH: sessionPatch, DELETE: sessionDelete } = await import(
        '@/app/api/sessions/[id]/route'
      );
      const { GET: valReviewsGet, POST: valReviewsPost } = await import(
        '@/app/api/validation/reviews/route'
      );

      const assertSanitized500 = async (res: Response) => {
        expect(res.status).toBe(500);
        const headerCorr = res.headers.get('x-correlation-id');
        expect(headerCorr).toBeTruthy();
        const body = (await res.json()) as {
          error: string;
          code?: string;
          correlationId?: string;
        };
        expect(body.correlationId).toBe(headerCorr);
        expect(body.code).toBeTruthy();
        expect(body.error).not.toContain('research_sessions');
        expect(body.error).not.toContain('pg_catalog');
        expect(body.error).not.toContain('postgresql://');
        expect(body.error).not.toContain('SuperSecretPass');
        expect(body.error).not.toContain('permission denied');
      };

      // 1. GET /api/sessions
      failMode = 'list';
      await assertSanitized500(await sessionsGet());

      // 2. POST /api/sessions (insert session y studies)
      failMode = 'insert_session';
      await assertSanitized500(
        await sessionsPost(
          new Request('http://localhost/api/sessions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ searchId }),
          })
        )
      );
      failMode = 'insert_studies';
      await assertSanitized500(
        await sessionsPost(
          new Request('http://localhost/api/sessions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ searchId }),
          })
        )
      );

      // 3. PATCH & DELETE /api/sessions/[id]
      const sessionUuid = '33333333-3333-4333-8333-333333333333';
      failMode = 'patch_cleanup';
      await assertSanitized500(
        await sessionPatch(
          new NextRequest(`http://localhost/api/sessions/${sessionUuid}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ searchId }),
          }),
          { params: Promise.resolve({ id: sessionUuid }) }
        )
      );
      failMode = 'patch_studies';
      await assertSanitized500(
        await sessionPatch(
          new NextRequest(`http://localhost/api/sessions/${sessionUuid}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ searchId }),
          }),
          { params: Promise.resolve({ id: sessionUuid }) }
        )
      );
      failMode = 'delete';
      await assertSanitized500(
        await sessionDelete(
          new NextRequest(`http://localhost/api/sessions/${sessionUuid}`, {
            method: 'DELETE',
          }),
          { params: Promise.resolve({ id: sessionUuid }) }
        )
      );

      // 4. GET & POST /api/validation/reviews
      failMode = 'val_get';
      await assertSanitized500(
        await valReviewsGet(
          new NextRequest('http://localhost/api/validation/reviews')
        )
      );

      const validReviewBody = {
        caseId: 'Q01',
        benchmarkVersion: 'phase6_1',
        originalQuestion: '¿Es efectivo el control motor en dolor lumbar crónico?',
        reviewStatus: 'in_progress',
        rubricDimensions: [
          { dimension: 'pertinencia_clinica', rating: 'adecuada', comment: '' },
          { dimension: 'exactitud_factual', rating: null, comment: '' },
          { dimension: 'fidelidad_estadistica', rating: null, comment: '' },
          { dimension: 'calidad_metodologica', rating: null, comment: '' },
          { dimension: 'trazabilidad', rating: null, comment: '' },
          { dimension: 'aplicabilidad_clinica', rating: null, comment: '' },
        ],
        errorTags: [],
        reviewerNotes: '',
      };

      failMode = 'val_lookup';
      await assertSanitized500(
        await valReviewsPost(
          new Request('http://localhost/api/validation/reviews', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(validReviewBody),
          })
        )
      );

      failMode = 'val_upsert';
      await assertSanitized500(
        await valReviewsPost(
          new Request('http://localhost/api/validation/reviews', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(validReviewBody),
          })
        )
      );

      // Comprobar que el registro interno ocurrió con sanitización
      expect(warnSpy).toHaveBeenCalled();
      expect(String(warnSpy.mock.calls[0][0])).toContain('[PhysioResearch]');
    });
  });
});
