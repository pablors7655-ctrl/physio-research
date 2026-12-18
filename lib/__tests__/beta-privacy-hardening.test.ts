import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBetaAllowlistConfig, resolveBetaPolicy } from '@/lib/beta/allowlist';
import { buildInternalUserId } from '@/lib/beta/auth';
import {
  computeKeyedTelemetryHmac,
  computePseudonymousUserId,
  resetTelemetrySaltWarningsForTest,
  validateTelemetrySalt,
} from '@/lib/beta/salt';
import {
  hashQueryForTelemetry,
  observeOpenAlexOnlyFilter,
  recordSearchTelemetrySafe,
  recordSynthesisTelemetrySafe,
  sanitizeClinicalQueryForTelemetry,
  sanitizeDetectedPicConceptsForTelemetry,
  sanitizeErrorForTelemetry,
  sanitizeFeedbackCommentForTelemetry,
} from '@/lib/beta/telemetry';
import { evaluateStudyMetadata } from '@/lib/evaluation';
import {
  filterIrrelevantOpenAlexOnlyStudies,
  rankRetrievedStudies,
} from '@/lib/search/ranking';
import {
  clearServerSearchStoreForTest,
  saveServerSearchSession,
} from '@/lib/search/session-store';
import { buildClinicalSearchStrategy } from '@/lib/search/strategy';
import { resetRateLimitsForTest } from '@/lib/security/rate-limit';
import type { ClinicalConcept, ClinicalSearchStrategy, NormalizedStudy } from '@/lib/types';

const ENV_KEYS = [
  'CLOSED_BETA_ENABLED',
  'BETA_OWNER_EMAIL',
  'BETA_INVITED_EMAILS',
  'BETA_TELEMETRY_SALT',
  'BETA_LOG_REDACTED_QUERY',
  'BETA_STORE_FEEDBACK_COMMENTS',
  'SUPABASE_SERVICE_ROLE_KEY',
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
] as const;

const STRONG_SALT_A = 'a1b2c3d4e5f60718293a4b5c6d7e8f9011223344556677889900aabbccddeeff';
const STRONG_SALT_B = 'ffeeddccbbaa009988776655443322110f9e8d7c6b5a4938271605f4e3d2c1b0';

function makeStudy(id = 'pmid:888111'): NormalizedStudy {
  return {
    id,
    title: 'Eccentric training for patellar tendinopathy',
    authors: ['P. Researcher'],
    journal: 'Br J Sports Med',
    year: 2025,
    pmid: '888111',
    pmcid: null,
    doi: '10.1136/bjsm.2025.888111',
    sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/888111/',
    pubmedUrl: 'https://pubmed.ncbi.nlm.nih.gov/888111/',
    europePmcUrl: null,
    doiUrl: 'https://doi.org/10.1136/bjsm.2025.888111',
    sources: ['pubmed'],
    publicationTypes: ['Randomized Controlled Trial'],
    meshTerms: ['Tendinopathy'],
    abstract: 'Trial abstract.',
    abstractSections: [{ text: 'Trial abstract.' }],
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
      abstract: 'Trial abstract.',
      publicationTypes: ['Randomized Controlled Trial'],
    }),
  };
}

function makeStrategy(originalQuestion = 'ejercicio excentrico en tendinopatia rotuliana'): ClinicalSearchStrategy {
  return {
    originalQuestion,
    englishQuery: 'eccentric exercise in patellar tendinopathy',
    detectedLanguage: 'es',
    concepts: [
      {
        originalTerm: 'tendinopatía rotuliana',
        englishTerm: 'patellar tendinopathy',
        meshTerm: 'Tendinopathy',
        synonyms: [],
        role: 'population',
      },
    ],
    meshTerms: ['Tendinopathy'],
    englishKeywords: ['patellar tendinopathy'],
    pubmedQuery: '"Tendinopathy"[MeSH Terms]',
    europePmcQuery: 'TITLE:("patellar tendinopathy")',
    appliedFilters: { studyTypes: [], openAccessOnly: false },
    disclaimer: 'Exploratoria.',
  };
}

describe('Correcciones finales de privacidad para beta cerrada', () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
    }
    clearServerSearchStoreForTest();
    resetRateLimitsForTest();
    resetTelemetrySaltWarningsForTest();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  afterEach(() => {
    vi.doUnmock('@/lib/supabase/server');
    vi.doUnmock('@/lib/supabase/config');
    vi.doUnmock('@/lib/search');
    vi.doUnmock('@/lib/retrieval/full-text');
    vi.doUnmock('@/lib/synthesis');

    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  it('1-3. BETA_LOG_REDACTED_QUERY ausente o false almacena null; true almacena solo versión redactada', async () => {
    process.env.CLOSED_BETA_ENABLED = 'true';
    process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
    process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es,fisio2@clinica.es';
    process.env.BETA_TELEMETRY_SALT = STRONG_SALT_A;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role';

    const insertedEvents: Array<Record<string, unknown>> = [];

    vi.doMock('@/lib/supabase/config', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseConfig: () => ({ url: 'https://example.supabase.co', anonKey: 'anon' }),
    }));
    vi.doMock('@/lib/supabase/server', () => ({
      getOptionalAuthenticatedUserId: async () => 'uid-g1',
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
      createSupabaseAdminClient: () => ({
        rpc: async () => ({
          data: [{ allowed: true, remaining: 19, retry_after_seconds: 60 }],
          error: null,
        }),
        from: (table: string) => {
          if (table === 'beta_telemetry_events') {
            return {
              insert: (row: Record<string, unknown>) => {
                insertedEvents.push(row);
                return {
                  error: null,
                  select: () => ({
                    single: async () => ({ data: { id: `t-${insertedEvents.length}` }, error: null }),
                  }),
                };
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
      executeClinicalSearch: async (q: string) => ({
        strategy: makeStrategy(q),
        audit: {
          executedAt: '2026-12-18T16:00:00.000Z',
          sources: [
            {
              source: 'pubmed',
              sourceLabel: 'PubMed',
              status: 'success',
              queryExecuted: '"Tendinopathy"',
              totalFound: 1,
              fetchedCount: 1,
              durationMs: 50,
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
      }),
    }));

    const { POST: searchPost } = await import('@/app/api/search/route');

    // Caso 1: BETA_LOG_REDACTED_QUERY ausente -> query_redacted === null
    delete process.env.BETA_LOG_REDACTED_QUERY;
    const res1 = await searchPost(
      new Request('http://localhost/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Paciente: Juan Pérez correo juan@test.es dolor lumbar',
        }),
      })
    );
    expect(res1.status).toBe(200);
    expect(insertedEvents[0].query_redacted).toBeNull();
    expect(insertedEvents[0].query_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(insertedEvents[0].query_length).toBeGreaterThan(10);

    // Caso 2: BETA_LOG_REDACTED_QUERY=false -> query_redacted === null
    process.env.BETA_LOG_REDACTED_QUERY = 'false';
    const res2 = await searchPost(
      new Request('http://localhost/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Paciente: Juan Pérez dolor lumbar',
        }),
      })
    );
    expect(res2.status).toBe(200);
    expect(insertedEvents[1].query_redacted).toBeNull();

    // Caso 3: BETA_LOG_REDACTED_QUERY=true -> solo versión redactada
    process.env.BETA_LOG_REDACTED_QUERY = 'true';
    const res3 = await searchPost(
      new Request('http://localhost/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Paciente: Juan Pérez, correo juan@test.es 12/04/1980 dolor lumbar',
        }),
      })
    );
    expect(res3.status).toBe(200);
    const storedRedacted = String(insertedEvents[2].query_redacted);
    expect(storedRedacted).not.toContain('Juan');
    expect(storedRedacted).not.toContain('Pérez');
    expect(storedRedacted).not.toContain('juan@test.es');
    expect(storedRedacted).not.toContain('12/04/1980');
    expect(storedRedacted).toContain('[REDACTED]');
    expect(storedRedacted).toContain('[EMAIL]');
    expect(storedRedacted).toContain('[DATE_REDACTED]');
  });

  it('4-7. Usa HMAC-SHA256 estable con sal válida, cambia con otra sal y nunca usa fallback fijo si falta o es débil', () => {
    const query = '  Ejercicio excéntrico en tendinopatía rotuliana  ';
    const normalized = 'ejercicio excéntrico en tendinopatía rotuliana';

    // 4. HMAC correcto y distinto de SHA-256 plano
    process.env.BETA_TELEMETRY_SALT = STRONG_SALT_A;
    const hmacA1 = hashQueryForTelemetry(query);
    const expectedHmac = createHmac('sha256', STRONG_SALT_A)
      .update(normalized)
      .digest('hex');
    const plainSha256 = createHash('sha256').update(normalized).digest('hex');

    expect(hmacA1).toBe(expectedHmac);
    expect(hmacA1).not.toBe(plainSha256);

    // 5. Estable con la misma sal
    const hmacA2 = hashQueryForTelemetry('ejercicio excéntrico en tendinopatía rotuliana');
    expect(hmacA2).toBe(hmacA1);

    // 6. Cambio de sal produce hash diferente
    process.env.BETA_TELEMETRY_SALT = STRONG_SALT_B;
    const hmacB = hashQueryForTelemetry(query);
    expect(hmacB).not.toBeNull();
    expect(hmacB).not.toBe(hmacA1);

    // 7. Falta de sal o sal débil/corta: nunca fallback fijo ('physioresearch-closed-beta-v1')
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    delete process.env.BETA_TELEMETRY_SALT;
    expect(validateTelemetrySalt(undefined)).toEqual({
      valid: false,
      reason: 'missing',
    });
    expect(hashQueryForTelemetry(query)).toBeNull();
    expect(buildInternalUserId('uid-123')).toBeNull();

    // Confirmar que tampoco acepta el antiguo fallback fijo ni una sal corta
    expect(validateTelemetrySalt('physioresearch-closed-beta-v1')).toEqual({
      valid: false,
      reason: 'too_short',
    });
    expect(validateTelemetrySalt('short-salt')).toEqual({
      valid: false,
      reason: 'too_short',
    });
    expect(validateTelemetrySalt('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).toEqual({
      valid: false,
      reason: 'weak_salt',
    });

    const fixedFallbackHmac = createHmac('sha256', 'physioresearch-closed-beta-v1')
      .update(normalized)
      .digest('hex');
    expect(computeKeyedTelemetryHmac(normalized, 'short-salt')).toBeNull();
    expect(hmacA1).not.toBe(fixedFallbackHmac);

    // Verificar que ningún aviso imprime el valor secreto de una sal larga
    expect(warnSpy).toHaveBeenCalled();
    for (const call of warnSpy.mock.calls) {
      expect(String(call[0])).not.toContain(STRONG_SALT_A);
      expect(String(call[0])).not.toContain('short-salt');
    }
  });

  it('8-14. Controla BETA_STORE_FEEDBACK_COMMENTS, redacta PII/fechas/etiquetas/tokens y exige searchId existente propio', async () => {
    process.env.CLOSED_BETA_ENABLED = 'true';
    process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
    process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es,fisio2@clinica.es';
    process.env.BETA_TELEMETRY_SALT = STRONG_SALT_A;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role';

    const searchIdA = saveServerSearchSession(
      {
        strategy: makeStrategy(),
        audit: {
          executedAt: '2026-12-18T16:00:00.000Z',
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
      },
      {},
      null,
      'uid-g1'
    );

    let currentUser = {
      id: 'uid-g1',
      email: 'fisio1@clinica.es',
      email_confirmed_at: '2026-12-18T10:00:00Z',
    };
    const storedFeedback: Array<Record<string, unknown>> = [];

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
                      id: `fb-${storedFeedback.length + 1}`,
                      created_at: '2026-12-18T16:05:00.000Z',
                      updated_at: '2026-12-18T16:05:00.000Z',
                      ...row,
                    };
                    storedFeedback.push(saved);
                    return { data: saved, error: null };
                  },
                }),
              }),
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

    const { POST: postFeedback } = await import('@/app/api/beta/feedback/route');

    // 8. Feedback sin comentario -> se almacena correctamente
    delete process.env.BETA_STORE_FEEDBACK_COMMENTS;
    const noCommentRes = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: searchIdA,
          targetType: 'search',
          rating: 'helpful',
        }),
      })
    );
    expect(noCommentRes.status).toBe(201);
    expect(storedFeedback[0].rating).toBe('helpful');
    expect(storedFeedback[0].comment).toBe('');

    // 9. Feedback con comentario y flag desactivado (ausente / false) -> NO se almacena texto libre
    process.env.BETA_STORE_FEEDBACK_COMMENTS = 'false';
    const flagOffRes = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: searchIdA,
          targetType: 'study',
          studyId: 'pmid:888111',
          pmid: '888111',
          doi: '10.1136/bjsm.2025.888111',
          rating: 'issue_reported',
          category: 'relevance',
          comment: 'Texto sensible que NO debe persistirse',
        }),
      })
    );
    expect(flagOffRes.status).toBe(201);
    expect(storedFeedback[1].comment).toBe('');
    expect(storedFeedback[1].pmid).toBe('888111');
    expect(storedFeedback[1].doi).toBe('10.1136/bjsm.2025.888111');

    // 10-12. Flag activado -> aplica sanitización completa (fechas, correos, DNI/NIE, teléfonos, tokens, etiquetas multipalabra)
    process.env.BETA_STORE_FEEDBACK_COMMENTS = 'true';
    const flagOnRes = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: searchIdA,
          targetType: 'search',
          rating: 'partially_helpful',
          comment:
            'Paciente: Juan Carlos Pérez consulta por tendinopatía; fecha: 12/04/1980, correo: juan@clinica.es, DNI: 12345678A, tel: +34 600112233, AIzaSyDummyGoogleApiKey1234567890',
        }),
      })
    );
    expect(flagOnRes.status).toBe(201);
    const sanitizedComment = String(storedFeedback[2].comment);
    expect(sanitizedComment).not.toContain('Juan');
    expect(sanitizedComment).not.toContain('Carlos');
    expect(sanitizedComment).not.toContain('Pérez');
    expect(sanitizedComment).not.toContain('12/04/1980');
    expect(sanitizedComment).not.toContain('juan@clinica.es');
    expect(sanitizedComment).not.toContain('12345678A');
    expect(sanitizedComment).not.toContain('600112233');
    expect(sanitizedComment).not.toContain('AIzaSyDummyGoogleApiKey1234567890');
    expect(sanitizedComment).toContain('[REDACTED]');
    expect(sanitizedComment).toContain('[DATE_REDACTED]');
    expect(sanitizedComment).toContain('[EMAIL]');
    expect(sanitizedComment).toContain('[CREDENTIAL_REDACTED]');

    // Pruebas unitarias directas de redactores (11 y 12)
    const multiWordEn = sanitizeFeedbackCommentForTelemetry(
      'patient: John Michael Doe with knee pain, name: Ana María López, usuario: fisio_demo'
    );
    expect(multiWordEn).not.toContain('John');
    expect(multiWordEn).not.toContain('Michael');
    expect(multiWordEn).not.toContain('Doe');
    expect(multiWordEn).not.toContain('Ana');
    expect(multiWordEn).not.toContain('López');
    expect(multiWordEn).not.toContain('fisio_demo');
    expect(multiWordEn).toContain('with knee pain');

    const querySanitized = sanitizeClinicalQueryForTelemetry(
      'nombre: Pedro Martínez nacido 03/11/1979 correo pedro@ejemplo.com'
    );
    expect(querySanitized).not.toContain('Pedro');
    expect(querySanitized).not.toContain('Martínez');
    expect(querySanitized).not.toContain('03/11/1979');
    expect(querySanitized).not.toContain('pedro@ejemplo.com');

    // 13. Un searchId inexistente NO permite crear feedback huérfano (404)
    const orphanRes = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: '99999999-9999-4999-8999-999999999999',
          rating: 'helpful',
        }),
      })
    );
    expect(orphanRes.status).toBe(404);
    expect(storedFeedback).toHaveLength(3);

    // 14. Otro usuario NO puede enviar feedback sobre una búsqueda de uid-g1 (403)
    currentUser = {
      id: 'uid-g2',
      email: 'fisio2@clinica.es',
      email_confirmed_at: '2026-12-18T10:00:00Z',
    };
    const crossUserRes = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: searchIdA,
          rating: 'not_helpful',
        }),
      })
    );
    expect(crossUserRes.status).toBe(403);
    expect(storedFeedback).toHaveLength(3);
  });

  it('15. Las búsquedas continúan funcionando si falla la telemetría y sanitizeErrorForTelemetry redacta AIza/JWT', async () => {
    process.env.CLOSED_BETA_ENABLED = 'true';
    process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
    process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es,fisio2@clinica.es';
    process.env.BETA_TELEMETRY_SALT = STRONG_SALT_A;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role';

    const errMsg = sanitizeErrorForTelemetry(
      'Fallo AIzaSyTestKey12345678901234567890 y token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig12345'
    );
    expect(errMsg).not.toContain('AIzaSyTestKey');
    expect(errMsg).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(errMsg).toContain('[CREDENTIAL_REDACTED]');
    expect(errMsg).toContain('[JWT_REDACTED]');

    // recordSearchTelemetrySafe no lanza excepciones si Supabase falla
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.doMock('@/lib/supabase/config', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseConfig: () => ({ url: 'https://example.supabase.co', anonKey: 'anon' }),
    }));
    vi.doMock('@/lib/supabase/server', () => ({
      getOptionalAuthenticatedUserId: async () => 'uid-g1',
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
      createSupabaseAdminClient: () => ({
        rpc: async () => ({
          data: [{ allowed: true, remaining: 19, retry_after_seconds: 60 }],
          error: null,
        }),
        from: (table: string) => {
          if (table === 'beta_telemetry_events') {
            return {
              insert: () => {
                throw new Error('Simulated DB outage');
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
      executeClinicalSearch: async (q: string) => ({
        strategy: makeStrategy(q),
        audit: {
          executedAt: '2026-12-18T16:00:00.000Z',
          sources: [
            {
              source: 'pubmed',
              sourceLabel: 'PubMed',
              status: 'success',
              queryExecuted: '"Tendinopathy"',
              totalFound: 1,
              fetchedCount: 1,
              durationMs: 40,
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
      }),
    }));

    await expect(
      recordSearchTelemetrySafe({
        access: {
          authenticated: true,
          userId: 'uid-g1',
          role: 'participant',
          allowedInApp: true,
          canAccessValidation: false,
          canAccessBetaAdmin: false,
          closedBetaEnabled: true,
          supabaseConfigured: true,
          internalUserId: computePseudonymousUserId('uid-g1'),
        },
        correlationId: 'corr-1',
        searchId: '11111111-1111-4111-8111-111111111111',
        question: 'tendinopatia rotuliana',
        status: 'success',
        httpStatus: 200,
        durationMs: 40,
      })
    ).resolves.toBeUndefined();

    const { POST: searchPost } = await import('@/app/api/search/route');
    const searchRes = await searchPost(
      new Request('http://localhost/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'ejercicio excentrico en tendinopatia rotuliana',
        }),
      })
    );
    expect(searchRes.status).toBe(200);
    const body = (await searchRes.json()) as { searchId: string; studies: NormalizedStudy[] };
    expect(body.searchId).toBeTruthy();
    expect(body.studies).toHaveLength(1);
    warnSpy.mockRestore();
  });

  it('cierra /validation si CLOSED_BETA_ENABLED=true y Supabase no está configurado', async () => {
    process.env.CLOSED_BETA_ENABLED = 'true';

    vi.doMock('@/lib/supabase/config', () => ({
      isSupabaseConfigured: () => false,
      getSupabaseConfig: () => null,
    }));

    const { ValidationPageContent } = await import('@/app/validation/page');
    const tree = await ValidationPageContent();
    const html = renderToStaticMarkup(tree);
    expect(html).toContain('Acceso restringido');
    expect(html).not.toContain('HumanValidationPanel');
  });

  it('P0: detected_pic_concepts solo persiste conceptos canónicos del lexicón/preservados y bloquea nombres, DNI/NIE, hospitales y términos residuales o no validados de Gemini', async () => {
    process.env.CLOSED_BETA_ENABLED = 'true';
    process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
    process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es';
    process.env.BETA_TELEMETRY_SALT = STRONG_SALT_A;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role';

    // Consultas reales procesadas por buildClinicalSearchStrategy
    const defaultFilters = { studyTypes: [], openAccessOnly: false };
    const q1 = buildClinicalSearchStrategy('Juan Garcia dolor hombro', defaultFilters);
    const q2 = buildClinicalSearchStrategy('Para Juan Garcia', defaultFilters);
    const q3 = buildClinicalSearchStrategy(
      'Carlos Lopez Rodriguez 12345678A Clinica FisioSalud Madrid',
      defaultFilters
    );
    const q4 = buildClinicalSearchStrategy(
      'Maria Fernandez X1234567L 987654321 Hospital Universitario La Paz ejercicio excentrico tendinopatia rotuliana Mulligan',
      defaultFilters
    );

    // Confirmar primero que las consultas contaminadas sin frontera pueden contener tokens residuales,
    // y que la frontera los elimina completamente antes de persistir.
    const adversarialConcepts: ClinicalConcept[] = [
      ...q1.concepts,
      ...q2.concepts,
      ...q3.concepts,
      ...q4.concepts,
      {
        originalTerm: 'Juan Garcia',
        englishTerm: 'Juan Garcia',
        synonyms: ['Juan Garcia'],
        role: 'general',
      },
      {
        originalTerm: 'Clinica FisioSalud Madrid',
        englishTerm: 'Clinica FisioSalud Madrid',
        synonyms: [],
        role: 'general',
      },
      {
        originalTerm: 'nota libre gemini',
        englishTerm: 'Patient Juan Garcia at Hospital Universitario La Paz DNI 12345678A',
        meshTerm: 'Patient Privacy Leak',
        synonyms: [],
        role: 'population',
      },
      {
        originalTerm: 'acronimo clinico',
        englishTerm: 'Mulligan',
        synonyms: ['MWM'],
        role: 'general',
      },
      {
        originalTerm: 'tendinopatia rotuliana',
        englishTerm: 'patellar tendinopathy',
        meshTerm: 'Tendinopathy',
        synonyms: ['jumper knee'],
        role: 'population',
      },
    ];

    const sanitized = sanitizeDetectedPicConceptsForTelemetry(adversarialConcepts);
    const serialized = JSON.stringify(sanitized);

    for (const forbidden of [
      'Juan',
      'Garcia',
      'Carlos',
      'Lopez',
      'Rodriguez',
      'Maria',
      'Fernandez',
      '12345678A',
      'X1234567L',
      '987654321',
      'Clinica',
      'FisioSalud',
      'Madrid',
      'Hospital',
      'Universitario',
      'Paz',
      'Patient Privacy Leak',
      'nota libre gemini',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }

    // Conceptos canónicos seguros del lexicón y términos preservados autorizados sí se conservan
    expect(sanitized).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: 'population', englishTerm: 'patellar tendinopathy' }),
        expect.objectContaining({ role: 'intervention', englishTerm: 'eccentric exercise' }),
        expect.objectContaining({ role: 'outcome', englishTerm: 'pain' }),
        expect.objectContaining({ role: 'general', englishTerm: 'Mulligan' }),
      ])
    );

    // Si todos los conceptos son residuales/PII, devuelve lista vacía (sin fuga)
    expect(
      sanitizeDetectedPicConceptsForTelemetry([
        ...q2.concepts.filter((c) => c.role === 'general'),
        {
          originalTerm: 'Carlos Lopez',
          englishTerm: 'Carlos Lopez 12345678A',
          synonyms: [],
          role: 'intervention',
        },
      ])
    ).toEqual([]);

    // Verificar vía observeOpenAlexOnlyFilter + recordSearchTelemetrySafe -> beta_openalex_filter_logs
    const strategyWithLeak: ClinicalSearchStrategy = {
      ...makeStrategy('Para Juan Garcia dolor hombro'),
      concepts: [
        ...q1.concepts,
        {
          originalTerm: 'Hospital La Paz',
          englishTerm: 'Hospital Universitario La Paz',
          synonyms: [],
          role: 'population',
        },
      ],
    };
    const observation = observeOpenAlexOnlyFilter([makeStudy('oa:1')], strategyWithLeak, 'initial');
    expect(JSON.stringify(observation.detectedPicConcepts)).not.toContain('Juan');
    expect(JSON.stringify(observation.detectedPicConcepts)).not.toContain('Garcia');
    expect(JSON.stringify(observation.detectedPicConcepts)).not.toContain('Hospital');
    expect(JSON.stringify(observation.detectedPicConcepts)).not.toContain('hombro');
    expect(observation.detectedPicConcepts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: 'outcome', englishTerm: 'pain' }),
      ])
    );

    const insertedOpenAlexLogs: Array<Record<string, unknown>> = [];
    vi.doMock('@/lib/supabase/server', () => ({
      createSupabaseAdminClient: () => ({
        from: (table: string) => {
          if (table === 'beta_telemetry_events') {
            return {
              insert: () => ({
                select: () => ({
                  single: async () => ({ data: { id: 'evt-p0' }, error: null }),
                }),
              }),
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
          return { insert: async () => ({ error: null }) };
        },
      }),
    }));

    const { recordSearchTelemetrySafe: recordWithMock } = await import('@/lib/beta/telemetry');
    await recordWithMock({
      access: {
        authenticated: true,
        userId: 'uid-g1',
        role: 'participant',
        allowedInApp: true,
        canAccessValidation: false,
        canAccessBetaAdmin: false,
        closedBetaEnabled: true,
        supabaseConfigured: true,
        internalUserId: computePseudonymousUserId('uid-g1'),
      },
      correlationId: 'corr-p0',
      searchId: '22222222-2222-4222-8222-222222222222',
      question: 'Para Juan Garcia Hospital La Paz dolor hombro',
      status: 'success',
      httpStatus: 200,
      durationMs: 35,
      openAlexObservations: [observation],
    });

    expect(insertedOpenAlexLogs).toHaveLength(1);
    const persistedJson = JSON.stringify(insertedOpenAlexLogs[0].detected_pic_concepts);
    expect(persistedJson).not.toContain('Juan');
    expect(persistedJson).not.toContain('Garcia');
    expect(persistedJson).not.toContain('Hospital');
    expect(persistedJson).toContain('pain');
  });

  it('P1: genera internal_user_id con HMAC-SHA256 independiente del orden de BETA_INVITED_EMAILS y omite telemetría si falta o es débil la sal', async () => {
    process.env.CLOSED_BETA_ENABLED = 'true';
    process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
    process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es,fisio2@clinica.es';
    process.env.BETA_TELEMETRY_SALT = STRONG_SALT_A;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role';

    const id1 = computePseudonymousUserId('uid-alpha');
    const id2 = computePseudonymousUserId('uid-beta');
    expect(id1).toMatch(/^usr_[a-f0-9]{16}$/);
    expect(id2).toMatch(/^usr_[a-f0-9]{16}$/);
    expect(id1).not.toBe(id2);
    expect(id1).not.toContain('uid-alpha');
    expect(id1).not.toBe('beta-owner');
    expect(id1).not.toBe('beta-guest-1');
    // Determinista con la misma sal
    expect(computePseudonymousUserId('uid-alpha')).toBe(id1);
    // Distinto con otra sal
    process.env.BETA_TELEMETRY_SALT = STRONG_SALT_B;
    expect(computePseudonymousUserId('uid-alpha')).not.toBe(id1);

    // Cambiar orden de BETA_INVITED_EMAILS no altera internal_user_id ni de propietario ni de invitados
    process.env.BETA_TELEMETRY_SALT = STRONG_SALT_A;
    const ownerIdOrder1 = buildInternalUserId('uid-owner');
    const guest1IdOrder1 = buildInternalUserId('uid-g1');
    const guest2IdOrder1 = buildInternalUserId('uid-g2');

    process.env.BETA_INVITED_EMAILS = 'fisio2@clinica.es,fisio1@clinica.es';
    const ownerOrder2 = resolveBetaPolicy(
      { id: 'uid-owner', email: 'owner@clinica.es', email_confirmed_at: '2026-12-18T10:00:00Z' },
      getBetaAllowlistConfig()
    );
    const guest1Order2 = resolveBetaPolicy(
      { id: 'uid-g1', email: 'fisio1@clinica.es', email_confirmed_at: '2026-12-18T10:00:00Z' },
      getBetaAllowlistConfig()
    );
    const guest2Order2 = resolveBetaPolicy(
      { id: 'uid-g2', email: 'fisio2@clinica.es', email_confirmed_at: '2026-12-18T10:00:00Z' },
      getBetaAllowlistConfig()
    );

    const ownerIdOrder2 = buildInternalUserId(ownerOrder2.userId);
    const guest1IdOrder2 = buildInternalUserId(guest1Order2.userId);
    const guest2IdOrder2 = buildInternalUserId(guest2Order2.userId);

    expect(ownerIdOrder1).toBe(ownerIdOrder2);
    expect(guest1IdOrder1).toBe(guest1IdOrder2);
    expect(guest2IdOrder1).toBe(guest2IdOrder2);
    expect(new Set([ownerIdOrder1, guest1IdOrder1, guest2IdOrder1]).size).toBe(3);

    // Sal ausente o débil -> cero inserciones de telemetría/OpenAlex en dos usuarios distintos, feedback devuelve 503, pero búsqueda/síntesis siguen (200)
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const telemetryInserts: Array<Record<string, unknown>> = [];
    const openAlexInserts: Array<Record<string, unknown>> = [];
    const feedbackInserts: Array<Record<string, unknown>> = [];

    let currentUser = {
      id: 'uid-g1',
      email: 'fisio1@clinica.es',
      email_confirmed_at: '2026-12-18T10:00:00Z',
    };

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
            return {
              insert: (row: Record<string, unknown>) => {
                feedbackInserts.push(row);
                return {
                  select: () => ({
                    single: async () => ({ data: row, error: null }),
                  }),
                };
              },
            };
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
          if (table === 'beta_telemetry_events') {
            return {
              insert: (row: Record<string, unknown>) => {
                telemetryInserts.push(row);
                return {
                  select: () => ({
                    single: async () => ({ data: { id: 'should-not-happen' }, error: null }),
                  }),
                };
              },
            };
          }
          if (table === 'beta_openalex_filter_logs') {
            return {
              insert: async (rows: Array<Record<string, unknown>>) => {
                openAlexInserts.push(...rows);
                return { error: null };
              },
            };
          }
          return { insert: async () => ({ error: null }) };
        },
      }),
    }));
    vi.doMock('@/lib/search', () => ({
      executeClinicalSearch: async (q: string) => ({
        strategy: makeStrategy(q),
        audit: {
          executedAt: '2026-12-18T16:30:00.000Z',
          sources: [
            {
              source: 'pubmed',
              sourceLabel: 'PubMed',
              status: 'success',
              queryExecuted: '"Tendinopathy"',
              totalFound: 1,
              fetchedCount: 1,
              durationMs: 25,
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
      }),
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
            what_we_know: 'PROSE_SHOULD_NOT_PERSIST',
            what_we_do_not_know: 'Gaps prose',
            contradictory_results: 'None',
            statistical_vs_clinical_relevance: 'Effect size prose',
          },
          claims: [
            {
              claim_id: 'C1',
              claim_text: 'CLAIM_PROSE_MUST_NOT_BE_LOGGED',
              supporting_study_ids: ['pmid:888111'],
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
              studyId: 'pmid:888111',
              title: 'Eccentric training for patellar tendinopathy',
              year: 2025,
              pmid: '888111',
              doi: '10.1136/bjsm.2025.888111',
              consultationScope: 'abstract_only',
            },
          ],
          metadata: {
            model: 'gemini-3.1-flash-lite',
            generatedAt: '2026-12-18T16:30:01.000Z',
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
    const { POST: synthPost } = await import('@/app/api/synthesize/route');
    const { POST: postFeedback } = await import('@/app/api/beta/feedback/route');

    // Caso 1: sal ausente con usuario 1 y usuario 2
    delete process.env.BETA_TELEMETRY_SALT;
    const s1 = await searchPost(
      new Request('http://localhost/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'tendinopatia rotuliana' }),
      })
    );
    expect(s1.status).toBe(200);
    const s1Json = (await s1.json()) as { searchId: string };

    currentUser = {
      id: 'uid-g2',
      email: 'fisio2@clinica.es',
      email_confirmed_at: '2026-12-18T10:00:00Z',
    };
    const s2 = await searchPost(
      new Request('http://localhost/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'dolor lumbar cronico' }),
      })
    );
    expect(s2.status).toBe(200);
    const s2Json = (await s2.json()) as { searchId: string };

    // Síntesis sin sal -> 200 sin escribir telemetría
    const syn2 = await synthPost(
      new Request('http://localhost/api/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ searchId: s2Json.searchId }),
      })
    );
    expect(syn2.status).toBe(200);

    // Feedback sin sal -> 503 controlado y sin guardar registro
    const fbNoSalt = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ searchId: s2Json.searchId, rating: 'helpful' }),
      })
    );
    expect(fbNoSalt.status).toBe(503);

    // Caso 2: sal corta o débil -> tampoco persiste telemetría ni logs OpenAlex
    process.env.BETA_TELEMETRY_SALT = 'short-salt';
    const guestAccessWeak = {
      ...resolveBetaPolicy(currentUser, getBetaAllowlistConfig()),
      closedBetaEnabled: true,
      supabaseConfigured: true,
      internalUserId: buildInternalUserId(currentUser.id),
    };
    const weakObs = observeOpenAlexOnlyFilter([makeStudy('oa:1')], makeStrategy(), 'initial');
    await recordSearchTelemetrySafe({
      access: guestAccessWeak,
      correlationId: 'corr-weak',
      searchId: s1Json.searchId,
      question: 'tendinopatia rotuliana',
      status: 'success',
      httpStatus: 200,
      durationMs: 20,
      openAlexObservations: [weakObs],
    });

    process.env.BETA_TELEMETRY_SALT = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    await recordSynthesisTelemetrySafe({
      access: {
        ...resolveBetaPolicy(currentUser, getBetaAllowlistConfig()),
        closedBetaEnabled: true,
        supabaseConfigured: true,
        internalUserId: buildInternalUserId(currentUser.id),
      },
      correlationId: 'corr-weak-syn',
      searchId: s2Json.searchId,
      status: 'success',
      httpStatus: 200,
      durationMs: 20,
      studiesSelectedCount: 1,
    });

    expect(telemetryInserts).toHaveLength(0);
    expect(openAlexInserts).toHaveLength(0);
    expect(feedbackInserts).toHaveLength(0);
    expect(warnSpy).toHaveBeenCalled();
  });

  it('P1: valida formato real de doi/studyId, pertenencia a searchId y verificación tras expiración de sesión efímera', async () => {
    process.env.CLOSED_BETA_ENABLED = 'true';
    process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
    process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es,fisio2@clinica.es';
    process.env.BETA_TELEMETRY_SALT = STRONG_SALT_A;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role';
    process.env.BETA_STORE_FEEDBACK_COMMENTS = 'false';

    const pmcidStudy: NormalizedStudy = {
      ...makeStudy('pmcid:PMC123456'),
      id: 'pmcid:PMC123456',
      pmid: null,
      pmcid: 'PMC123456',
      doi: '10.1000/182',
    };

    const searchIdA = saveServerSearchSession(
      {
        strategy: makeStrategy(),
        audit: {
          executedAt: '2026-12-18T17:00:00.000Z',
          sources: [],
          deduplication: {
            rawTotal: 2,
            deduplicatedTotal: 2,
            duplicatesRemoved: 0,
            matchedByDoi: 0,
            matchedByPmid: 0,
          },
        },
        studies: [makeStudy('pmid:888111'), pmcidStudy],
      },
      {},
      null,
      'uid-g1'
    );

    const expiredOwnerSearchId = '33333333-3333-4333-8333-333333333333';
    const expiredOtherSearchId = '44444444-4444-4444-8444-444444444444';
    const telemetryOwnership = new Map<string, string>([
      [expiredOwnerSearchId, 'uid-g1'],
      [expiredOtherSearchId, 'uid-g2'],
    ]);

    const currentUser = {
      id: 'uid-g1',
      email: 'fisio1@clinica.es',
      email_confirmed_at: '2026-12-18T10:00:00Z',
    };
    const storedFeedback: Array<Record<string, unknown>> = [];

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
                    const saved = { id: `fb-${storedFeedback.length + 1}`, ...row };
                    storedFeedback.push(saved);
                    return { data: saved, error: null };
                  },
                }),
              }),
            };
          }
          if (table === 'beta_telemetry_events') {
            return {
              select: () => ({
                eq: (_col: string, searchId: string) => ({
                  limit: () => ({
                    maybeSingle: async () => {
                      const ownerId = telemetryOwnership.get(searchId);
                      return ownerId
                        ? { data: { user_id: ownerId }, error: null }
                        : { data: null, error: null };
                    },
                  }),
                }),
              }),
            };
          }
          return {};
        },
      }),
    }));

    const { POST: postFeedback } = await import('@/app/api/beta/feedback/route');

    // DOI válido + studyId perteneciente (pmcid:PMC123456) -> 201
    const validRes = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: searchIdA,
          targetType: 'study',
          studyId: 'pmcid:PMC123456',
          doi: '10.1000/182',
          rating: 'helpful',
        }),
      })
    );
    expect(validRes.status).toBe(201);

    // DOI malformado -> 400
    const badDoiRes = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: searchIdA,
          targetType: 'study',
          studyId: 'pmid:888111',
          doi: '10.12/malformed',
          rating: 'issue_reported',
        }),
      })
    );
    expect(badDoiRes.status).toBe(400);

    // DOI con texto libre / espacios -> 400
    const freeTextDoiRes = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: searchIdA,
          targetType: 'study',
          studyId: 'pmid:888111',
          doi: '10.1136/bjsm Paciente Juan Perez',
          rating: 'issue_reported',
        }),
      })
    );
    expect(freeTextDoiRes.status).toBe(400);

    // studyId con formato sintáctico válido pero ajeno a esta búsqueda -> 400 INVALID_STUDY_ID
    const foreignStudyRes = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: searchIdA,
          targetType: 'study',
          studyId: 'pmid:999999',
          rating: 'issue_reported',
        }),
      })
    );
    expect(foreignStudyRes.status).toBe(400);
    const foreignStudyJson = (await foreignStudyRes.json()) as { code?: string };
    expect(foreignStudyJson.code).toBe('INVALID_STUDY_ID');

    // studyId manipulado con texto identificativo -> 400
    const injectedStudyRes = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: searchIdA,
          targetType: 'study',
          studyId: 'paciente: Juan Perez',
          rating: 'issue_reported',
        }),
      })
    );
    expect(injectedStudyRes.status).toBe(400);

    // Sesión efímera expirada perteneciente a OTRO usuario (verificado vía beta_telemetry_events) -> 403
    const expiredCrossRes = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: expiredOtherSearchId,
          rating: 'helpful',
        }),
      })
    );
    expect(expiredCrossRes.status).toBe(403);

    // Sesión efímera expirada del mismo usuario: con studyId -> 400 STUDY_MEMBERSHIP_UNVERIFIABLE; sin studyId -> 201
    const expiredWithStudyRes = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: expiredOwnerSearchId,
          targetType: 'study',
          studyId: 'pmid:888111',
          rating: 'issue_reported',
        }),
      })
    );
    expect(expiredWithStudyRes.status).toBe(400);
    const expiredWithStudyJson = (await expiredWithStudyRes.json()) as { code?: string };
    expect(expiredWithStudyJson.code).toBe('STUDY_MEMBERSHIP_UNVERIFIABLE');

    const expiredGeneralRes = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: expiredOwnerSearchId,
          targetType: 'search',
          rating: 'partially_helpful',
        }),
      })
    );
    expect(expiredGeneralRes.status).toBe(201);
    expect(storedFeedback).toHaveLength(2);
  });

  it('P2: resiste fallos de OpenAlex logs, síntesis, ausencia de service_role y no altera el ranking clínico', async () => {
    process.env.CLOSED_BETA_ENABLED = 'true';
    process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
    process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es';
    process.env.BETA_TELEMETRY_SALT = STRONG_SALT_A;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    // 1. Ausencia de SUPABASE_SERVICE_ROLE_KEY: recordSearchTelemetrySafe y recordSynthesisTelemetrySafe no rompen
    vi.doMock('@/lib/supabase/config', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseConfig: () => ({ url: 'https://example.supabase.co', anonKey: 'anon' }),
    }));
    vi.doMock('@/lib/supabase/server', () => ({
      getOptionalAuthenticatedUserId: async () => 'uid-g1',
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
      createSupabaseAdminClient: () => null,
    }));

    const guestAccess = {
      ...resolveBetaPolicy(
        { id: 'uid-g1', email: 'fisio1@clinica.es', email_confirmed_at: '2026-12-18T10:00:00Z' },
        getBetaAllowlistConfig()
      ),
      closedBetaEnabled: true,
      supabaseConfigured: true,
      internalUserId: computePseudonymousUserId('uid-g1'),
    };
    const sampleObs = observeOpenAlexOnlyFilter([makeStudy('oa:1')], makeStrategy(), 'initial');

    await expect(
      recordSearchTelemetrySafe({
        access: guestAccess,
        correlationId: 'corr-no-srk',
        searchId: '55555555-5555-4555-8555-555555555555',
        question: 'tendinopatia rotuliana',
        status: 'success',
        httpStatus: 200,
        durationMs: 15,
        openAlexObservations: [sampleObs],
      })
    ).resolves.toBeUndefined();

    // Participante bloqueado en DELETE /api/beta/admin/records
    const { DELETE: deleteAdmin } = await import('@/app/api/beta/admin/records/route');
    const guestDeleteRes = await deleteAdmin(
      new Request('http://localhost/api/beta/admin/records', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'DELETE_BETA_RECORDS', scope: 'all' }),
      })
    );
    expect(guestDeleteRes.status).toBe(403);

    // 2. Error explícito en beta_openalex_filter_logs y en recordSynthesisTelemetrySafe no rompe
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role';
    vi.resetModules();
    vi.doMock('@/lib/supabase/server', () => ({
      createSupabaseAdminClient: () => ({
        from: (table: string) => {
          if (table === 'beta_telemetry_events') {
            return {
              insert: (row: Record<string, unknown>) => {
                if (row.event_type === 'synthesis') {
                  return Promise.resolve({ error: { message: 'Synthesis DB write failed' } });
                }
                return {
                  select: () => ({
                    single: async () => ({ data: { id: 'evt-ok' }, error: null }),
                  }),
                };
              },
            };
          }
          if (table === 'beta_openalex_filter_logs') {
            return {
              insert: async () => ({ error: { message: 'OpenAlex log insert failed' } }),
            };
          }
          return { insert: async () => ({ error: null }) };
        },
      }),
    }));

    const {
      recordSearchTelemetrySafe: recordSearchDbErr,
      recordSynthesisTelemetrySafe: recordSynthDbErr,
    } = await import('@/lib/beta/telemetry');

    await expect(
      recordSearchDbErr({
        access: guestAccess,
        correlationId: 'corr-oa-err',
        searchId: '66666666-6666-4666-8666-666666666666',
        question: 'tendinopatia rotuliana',
        status: 'success',
        httpStatus: 200,
        durationMs: 15,
        openAlexObservations: [sampleObs],
      })
    ).resolves.toBeUndefined();

    await expect(
      recordSynthDbErr({
        access: guestAccess,
        correlationId: 'corr-syn-err',
        searchId: '66666666-6666-4666-8666-666666666666',
        status: 'success',
        httpStatus: 200,
        durationMs: 30,
        studiesSelectedCount: 1,
      })
    ).resolves.toBeUndefined();

    // 3. No-regresión de filtro OpenAlex y ranking con y sin telemetría/sal
    const s1 = makeStudy('pmid:1001');
    const s2: NormalizedStudy = {
      ...makeStudy('oa:relevant'),
      sources: ['openalex'],
      pmid: null,
      doi: '10.1000/oa-rel',
      title: 'Patellar tendinopathy eccentric rehabilitation randomized controlled trial',
      abstract: 'Patellar tendinopathy eccentric exercise randomized controlled trial outcomes.',
      meshTerms: [],
    };
    const s3: NormalizedStudy = {
      ...makeStudy('oa:offtopic'),
      sources: ['openalex'],
      pmid: null,
      doi: '10.1000/oa-off',
      title: 'Solar panel inverter thermal efficiency',
      abstract: 'Photovoltaic grid modulation.',
      meshTerms: [],
    };
    const strategy = makeStrategy();
    const candidates = [s1, s2, s3];

    const baselineFiltered = filterIrrelevantOpenAlexOnlyStudies(candidates, strategy);
    const baselineRanked = rankRetrievedStudies(baselineFiltered, strategy);

    delete process.env.BETA_TELEMETRY_SALT;
    observeOpenAlexOnlyFilter(candidates, strategy, 'initial');
    const noSaltRanked = rankRetrievedStudies(
      filterIrrelevantOpenAlexOnlyStudies(candidates, strategy),
      strategy
    );

    process.env.BETA_TELEMETRY_SALT = STRONG_SALT_A;
    observeOpenAlexOnlyFilter(candidates, strategy, 'initial');
    const withSaltRanked = rankRetrievedStudies(
      filterIrrelevantOpenAlexOnlyStudies(candidates, strategy),
      strategy
    );

    expect(noSaltRanked).toEqual(baselineRanked);
    expect(withSaltRanked).toEqual(baselineRanked);
    for (const call of warnSpy.mock.calls) {
      expect(String(call[0])).not.toContain(STRONG_SALT_A);
    }
  });

  it('0008 hardening: telemetría y feedback escriben solo vía service_role sin fallback a authenticated ni confiar en actor_role/user_id del cliente', async () => {
    process.env.CLOSED_BETA_ENABLED = 'true';
    process.env.BETA_OWNER_EMAIL = 'owner@clinica.es';
    process.env.BETA_INVITED_EMAILS = 'fisio1@clinica.es,fisio2@clinica.es';
    process.env.BETA_TELEMETRY_SALT = STRONG_SALT_A;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    let authClientFromCalls = 0;
    const adminTelemetryInserts: Array<Record<string, unknown>> = [];
    const adminFeedbackInserts: Array<Record<string, unknown>> = [];
    let hasServiceRole = false;

    const currentUser = {
      id: 'uid-participant-1',
      email: 'fisio1@clinica.es',
      email_confirmed_at: '2026-12-18T10:00:00Z',
    };

    const searchId = saveServerSearchSession(
      {
        strategy: makeStrategy(),
        audit: {
          executedAt: '2026-12-18T18:00:00.000Z',
          sources: [],
          deduplication: {
            rawTotal: 1,
            deduplicatedTotal: 1,
            duplicatesRemoved: 0,
            matchedByDoi: 0,
            matchedByPmid: 0,
          },
        },
        studies: [makeStudy('pmid:888111')],
      },
      {},
      null,
      'uid-participant-1'
    );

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
        from: () => {
          authClientFromCalls += 1;
          throw new Error('authenticated client must not perform direct writes');
        },
      }),
      createSupabaseAdminClient: () => {
        if (!hasServiceRole) return null;
        return {
          rpc: async () => ({
            data: [{ allowed: true, remaining: 19, retry_after_seconds: 60 }],
            error: null,
          }),
          from: (table: string) => {
            if (table === 'beta_telemetry_events') {
              return {
                insert: (row: Record<string, unknown>) => {
                  adminTelemetryInserts.push(row);
                  return {
                    error: null,
                    select: () => ({
                      single: async () => ({ data: { id: 'evt-srv-1' }, error: null }),
                    }),
                  };
                },
              };
            }
            if (table === 'beta_feedback') {
              return {
                insert: (row: Record<string, unknown>) => {
                  adminFeedbackInserts.push(row);
                  return {
                    select: () => ({
                      single: async () => ({ data: { id: 'fb-srv-1', ...row }, error: null }),
                    }),
                  };
                },
              };
            }
            return { insert: async () => ({ error: null }) };
          },
        };
      },
    }));

    const { recordSearchTelemetrySafe: recordNoAdmin } = await import('@/lib/beta/telemetry');
    const { POST: postFeedback } = await import('@/app/api/beta/feedback/route');

    // 1. Sin service_role: recordSearchTelemetrySafe NO hace fallback al cliente autenticado normal
    await expect(
      recordNoAdmin({
        access: {
          authenticated: true,
          userId: 'uid-participant-1',
          role: 'participant',
          allowedInApp: true,
          canAccessValidation: false,
          canAccessBetaAdmin: false,
          closedBetaEnabled: true,
          supabaseConfigured: true,
          internalUserId: 'spoofed-ignored',
        },
        correlationId: 'corr-no-fallback',
        searchId,
        question: 'tendinopatia rotuliana',
        status: 'success',
        httpStatus: 200,
        durationMs: 25,
      })
    ).resolves.toBeUndefined();
    expect(authClientFromCalls).toBe(0);

    // 2. Sin service_role: POST /api/beta/feedback rechaza con 503 controlado y NO usa el cliente autenticado
    const fbNoServiceRole = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId,
          rating: 'helpful',
        }),
      })
    );
    expect(fbNoServiceRole.status).toBe(503);
    const fbNoSrJson = (await fbNoServiceRole.json()) as { code?: string };
    expect(fbNoSrJson.code).toBe('MISSING_SERVICE_ROLE_KEY');
    expect(authClientFromCalls).toBe(0);

    // 3. Con service_role: ignora campos suplantados del cliente (user_id, internal_user_id, actor_role)
    hasServiceRole = true;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role';

    const forgedFeedbackRes = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId,
          targetType: 'study',
          studyId: 'pmid:888111',
          pmid: '888111',
          rating: 'helpful',
          user_id: 'uid-owner-victim',
          userId: 'uid-owner-victim',
          internal_user_id: 'beta-owner',
          internalUserId: 'beta-owner',
          actor_role: 'owner',
          actorRole: 'owner',
        }),
      })
    );
    expect(forgedFeedbackRes.status).toBe(201);
    expect(authClientFromCalls).toBe(0);
    expect(adminFeedbackInserts).toHaveLength(1);
    expect(adminFeedbackInserts[0].user_id).toBe('uid-participant-1');
    expect(adminFeedbackInserts[0].actor_role).toBe('participant');
    expect(adminFeedbackInserts[0].internal_user_id).toBe(
      computePseudonymousUserId('uid-participant-1')
    );

    // 4. PMID inválido rechazado en POST /api/beta/feedback (400)
    const invalidPmidRes = await postFeedback(
      new Request('http://localhost/api/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId,
          targetType: 'study',
          studyId: 'pmid:888111',
          pmid: 'not-a-pmid',
          rating: 'issue_reported',
        }),
      })
    );
    expect(invalidPmidRes.status).toBe(400);

    // 5. Telemetría siempre recalcula internal_user_id desde userId + HMAC y respeta actor_role del servidor
    await recordNoAdmin({
      access: {
        authenticated: true,
        userId: 'uid-participant-1',
        role: 'participant',
        allowedInApp: true,
        canAccessValidation: false,
        canAccessBetaAdmin: false,
        closedBetaEnabled: true,
        supabaseConfigured: true,
        internalUserId: 'forged-client-id',
      },
      correlationId: 'corr-srv-id',
      searchId,
      question: 'tendinopatia rotuliana',
      status: 'success',
      httpStatus: 200,
      durationMs: 30,
    });
    expect(adminTelemetryInserts).toHaveLength(1);
    expect(adminTelemetryInserts[0].user_id).toBe('uid-participant-1');
    expect(adminTelemetryInserts[0].actor_role).toBe('participant');
    expect(adminTelemetryInserts[0].internal_user_id).toBe(
      computePseudonymousUserId('uid-participant-1')
    );
  });

  it('Contrato SQL estático de 0008 (no sustituye prueba RLS en Supabase remoto): privilegios mínimos, RLS y purge_beta_telemetry_data', () => {
    const sql0001 = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/0001_phase4_schema.sql'),
      'utf8'
    );
    const sql0008 = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/0008_closed_beta_telemetry.sql'),
      'utf8'
    );

    // Dependencia public.set_updated_at() existente en 0001 y usada en 0008
    expect(sql0001).toMatch(/create\s+or\s+replace\s+function\s+public\.set_updated_at\s*\(/i);
    expect(sql0008).toMatch(/execute\s+function\s+public\.set_updated_at\s*\(\)/i);

    // RLS habilitado y revoke all en las tres tablas
    for (const table of [
      'public.beta_telemetry_events',
      'public.beta_openalex_filter_logs',
      'public.beta_feedback',
    ]) {
      expect(sql0008).toContain(`alter table ${table} enable row level security;`);
      expect(sql0008).toContain(`revoke all on ${table} from public, anon, authenticated;`);
      expect(sql0008).toContain(
        `grant select, insert, update, delete on ${table} to service_role;`
      );
    }

    // Sin políticas activas ni grants para authenticated/anon/public en telemetría y logs OpenAlex
    expect(sql0008).not.toMatch(/create\s+policy[^;]*\son\s+public\.beta_telemetry_events/i);
    expect(sql0008).not.toMatch(/create\s+policy[^;]*\son\s+public\.beta_openalex_filter_logs/i);
    expect(sql0008).not.toMatch(
      /grant\s+[^;]*on\s+public\.beta_telemetry_events\s+to\s+(?:authenticated|anon|public)/i
    );
    expect(sql0008).not.toMatch(
      /grant\s+[^;]*on\s+public\.beta_openalex_filter_logs\s+to\s+(?:authenticated|anon|public)/i
    );

    // En beta_feedback: solo SELECT propio para authenticated, nunca INSERT/UPDATE/DELETE directos
    expect(sql0008).toMatch(
      /create\s+policy\s+"beta_feedback_select_own"\s+on\s+public\.beta_feedback\s+for\s+select\s+to\s+authenticated/i
    );
    expect(sql0008).not.toMatch(
      /create\s+policy[^;]*\son\s+public\.beta_feedback\s+for\s+(?:insert|update|delete|all)/i
    );
    expect(sql0008).toContain('grant select on public.beta_feedback to authenticated;');
    expect(sql0008).not.toMatch(
      /grant\s+[^;]*(?:insert|update|delete|all)[^;]*on\s+public\.beta_feedback\s+to\s+(?:authenticated|anon|public)/i
    );

    // purge_beta_telemetry_data endurecida
    expect(sql0008).toMatch(/security\s+definer/i);
    expect(sql0008).toMatch(/set\s+search_path\s*=\s*''/i);
    expect(sql0008).toMatch(/p_scope\s+is\s+null\s+or\s+p_scope\s+not\s+in\s*\(\s*'all'\s*,\s*'telemetry'\s*,\s*'feedback'\s*\)/i);
    expect(sql0008).toContain('delete from public.beta_openalex_filter_logs where true;');
    expect(sql0008).toContain('delete from public.beta_telemetry_events where true;');
    expect(sql0008).toContain('delete from public.beta_feedback where true;');
    expect(sql0008).toContain(
      'revoke all on function public.purge_beta_telemetry_data(text) from public, anon, authenticated;'
    );
    expect(sql0008).toContain(
      'grant execute on function public.purge_beta_telemetry_data(text) to service_role;'
    );
  });
});
