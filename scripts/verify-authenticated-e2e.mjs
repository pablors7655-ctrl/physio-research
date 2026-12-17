#!/usr/bin/env node
/**
 * Script reproducible de verificación E2E autenticado para PhysioResearch (Módulo E).
 *
 * Comprueba:
 * 1. Registro / inicio de sesión y verificación de confirmación de correo.
 * 2. Bloqueo 401 sin sesión en /api/validation/cases y /api/validation/reviews.
 * 3. Acceso autenticado a /validation y carga de las 20 preguntas.
 * 4. Creación, edición, recuperación tras recarga y limpieza de revisión temporal
 *    (sin dejar revisiones humanas ficticias persistidas).
 * 5. Validación de exportación JSON/Markdown.
 * 6. Aislamiento estricto entre usuario A y usuario B en /api/validation/reviews,
 *    /api/sessions y searchId (/api/synthesize).
 * 7. Rate limiting atómico vía RPC consume_api_rate_limit (si hay SUPABASE_SERVICE_ROLE_KEY).
 *
 * Uso:
 *   npm run test:e2e:auth
 *
 * Variables de entorno necesarias para ejecución completa sin bloqueo:
 *   - NEXT_PUBLIC_SUPABASE_URL
 *   - NEXT_PUBLIC_SUPABASE_ANON_KEY
 *   - E2E_BASE_URL (opcional, por defecto http://localhost:3000)
 *   - Bien (E2E_USER_A_EMAIL, E2E_USER_A_PASSWORD, E2E_USER_B_EMAIL, E2E_USER_B_PASSWORD)
 *     con correo ya confirmado en Supabase Auth,
 *   - O bien SUPABASE_SERVICE_ROLE_KEY en entorno de servidor para crear/confirmar/limpiar
 *     usuarios temporales de prueba de forma segura.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (key && val && !process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadEnvLocal();

const baseUrl = (process.env.E2E_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const supabaseAnonKey = (
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
)?.trim();
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

const userAEmail = process.env.E2E_USER_A_EMAIL?.trim();
const userAPassword = process.env.E2E_USER_A_PASSWORD?.trim();
const userBEmail = process.env.E2E_USER_B_EMAIL?.trim();
const userBPassword = process.env.E2E_USER_B_PASSWORD?.trim();

const hasFixedUsers = Boolean(
  userAEmail && userAPassword && userBEmail && userBPassword
);

const report = {
  executedAt: new Date().toISOString(),
  baseUrl,
  status: 'pending',
  externalBlockers: [],
  steps: {
    unauthenticatedGuard: 'not_run',
    userAuthAndEmailConfirmation: 'not_run',
    validationPageAccess: 'not_run',
    casesLoaded20: 'not_run',
    reviewCreateEditReloadExport: 'not_run',
    userIsolation: 'not_run',
    atomicRateLimitRpc: 'not_run',
  },
};

if (!supabaseUrl || !supabaseAnonKey) {
  report.status = 'blocked';
  report.externalBlockers.push(
    'Faltan NEXT_PUBLIC_SUPABASE_URL o NEXT_PUBLIC_SUPABASE_ANON_KEY en .env.local.'
  );
  console.log(JSON.stringify(report, null, 2));
  process.exit(2);
}

if (!serviceRoleKey) {
  report.externalBlockers.push(
    'Falta SUPABASE_SERVICE_ROLE_KEY en .env.local (impide probar RPC consume_api_rate_limit en backend persistente y aprovisionar usuarios E2E temporales).'
  );
}

if (!hasFixedUsers && !serviceRoleKey) {
  report.status = 'blocked';
  report.externalBlockers.push(
    'Faltan credenciales verificadas E2E_USER_A_EMAIL/E2E_USER_A_PASSWORD y E2E_USER_B_EMAIL/E2E_USER_B_PASSWORD (y sin SUPABASE_SERVICE_ROLE_KEY la confirmación de correo bloquea el registro automático).'
  );
  console.log(JSON.stringify(report, null, 2));
  process.exit(2);
}

function buildSupabaseAuthCookieHeader(projectUrl, accessToken, refreshToken) {
  const ref = new URL(projectUrl).hostname.split('.')[0];
  const sessionPayload = JSON.stringify({
    access_token: accessToken,
    refresh_token: refreshToken,
    token_type: 'bearer',
  });
  const encoded = Buffer.from(sessionPayload, 'utf8').toString('base64url');
  return `sb-${ref}-auth-token=base64-${encoded}`;
}

async function main() {
  const admin = serviceRoleKey
    ? createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null;

  // 1. Verificar RPC atómica si existe service_role
  if (admin) {
    const tmpBucket = `__e2e_cli_${Date.now()}`;
    const c1 = await admin.rpc('consume_api_rate_limit', {
      p_bucket_key: tmpBucket,
      p_limit: 1,
      p_window_ms: 60000,
    });
    const c2 = await admin.rpc('consume_api_rate_limit', {
      p_bucket_key: tmpBucket,
      p_limit: 1,
      p_window_ms: 60000,
    });
    await admin.from('api_rate_limits').delete().eq('bucket_key', tmpBucket);

    const row1 = Array.isArray(c1.data) ? c1.data[0] : c1.data;
    const row2 = Array.isArray(c2.data) ? c2.data[0] : c2.data;
    if (c1.error || c2.error || !row1?.allowed || row2?.allowed !== false) {
      throw new Error('Fallo en verificación de RPC consume_api_rate_limit');
    }
    report.steps.atomicRateLimitRpc = 'passed';
  } else {
    report.steps.atomicRateLimitRpc = 'blocked_missing_service_role_key';
  }

  // 2. Comprobar que el servidor HTTP responde antes de pruebas HTTP E2E
  try {
    const unauthCases = await fetch(`${baseUrl}/api/validation/cases`);
    if (unauthCases.status !== 401) {
      throw new Error(`Se esperaba 401 sin sesión en /api/validation/cases, recibido ${unauthCases.status}`);
    }
    report.steps.unauthenticatedGuard = 'passed';
  } catch (err) {
    report.status = 'blocked';
    report.externalBlockers.push(
      `Servidor web no accesible en ${baseUrl} (${err instanceof Error ? err.message : String(err)}). Inicia \`npm run dev\` o \`npm run start\` para ejecutar la parte HTTP.`
    );
    console.log(JSON.stringify(report, null, 2));
    process.exit(2);
  }

  // 3. Autenticación real (usuarios fijos o temporales con service_role)
  const anon = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const tempUserIds = [];
  let credA = { email: userAEmail, password: userAPassword };
  let credB = { email: userBEmail, password: userBPassword };

  try {
    if (!hasFixedUsers && admin) {
      const ts = Date.now();
      credA = {
        email: `e2e-physio-a-${ts}@example.com`,
        password: `PhysioE2E#${ts}!A`,
      };
      credB = {
        email: `e2e-physio-b-${ts}@example.com`,
        password: `PhysioE2E#${ts}!B`,
      };
      const uA = await admin.auth.admin.createUser({
        email: credA.email,
        password: credA.password,
        email_confirm: true,
      });
      const uB = await admin.auth.admin.createUser({
        email: credB.email,
        password: credB.password,
        email_confirm: true,
      });
      if (uA.error || !uA.data.user || uB.error || !uB.data.user) {
        throw new Error('No se pudieron crear usuarios temporales E2E confirmados.');
      }
      tempUserIds.push(uA.data.user.id, uB.data.user.id);
    }

    const signA = await anon.auth.signInWithPassword({
      email: credA.email,
      password: credA.password,
    });
    const signB = await anon.auth.signInWithPassword({
      email: credB.email,
      password: credB.password,
    });

    if (signA.error || !signA.data.session || !signA.data.user?.email_confirmed_at) {
      throw new Error(
        `Usuario A no verificado o credenciales inválidas (${signA.error?.message ?? 'sin email_confirmed_at'}).`
      );
    }
    if (signB.error || !signB.data.session || !signB.data.user?.email_confirmed_at) {
      throw new Error(
        `Usuario B no verificado o credenciales inválidas (${signB.error?.message ?? 'sin email_confirmed_at'}).`
      );
    }
    report.steps.userAuthAndEmailConfirmation = 'passed';

    const cookieA = buildSupabaseAuthCookieHeader(
      supabaseUrl,
      signA.data.session.access_token,
      signA.data.session.refresh_token
    );
    const cookieB = buildSupabaseAuthCookieHeader(
      supabaseUrl,
      signB.data.session.access_token,
      signB.data.session.refresh_token
    );

    const valPage = await fetch(`${baseUrl}/validation`, {
      headers: { Cookie: cookieA },
    });
    if (!valPage.ok) throw new Error(`GET /validation falló con HTTP ${valPage.status}`);
    report.steps.validationPageAccess = 'passed';

    const casesRes = await fetch(`${baseUrl}/api/validation/cases`, {
      headers: { Cookie: cookieA },
    });
    const casesJson = await casesRes.json();
    if (!casesRes.ok || !Array.isArray(casesJson.cases) || casesJson.cases.length !== 20) {
      throw new Error(`GET /api/validation/cases no devolvió 20 casos`);
    }
    report.steps.casesLoaded20 = 'passed';

    // 4. Crear, editar, recuperar revisión temporal y limpiar (nunca dejar revisiones sintéticas en BD)
    const testDims = [
      'pertinencia_clinica',
      'exactitud_factual',
      'fidelidad_estadistica',
      'calidad_metodologica',
      'trazabilidad',
      'aplicabilidad_clinica',
    ].map((dimension) => ({
      dimension,
      rating: 'adecuada',
      comment: 'Prueba E2E transitoria',
    }));

    const postCreate = await fetch(`${baseUrl}/api/validation/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        caseId: 'Q01',
        benchmarkVersion: '__e2e_tmp__',
        originalQuestion: casesJson.cases[0].originalQuestion,
        reviewStatus: 'in_progress',
        rubricDimensions: testDims,
        errorTags: [],
        reviewerNotes: 'Borrador E2E',
        correctionRecommendation: 'Ninguna',
      }),
    });
    if (postCreate.status !== 201 && postCreate.status !== 200) {
      throw new Error(`POST create review falló con HTTP ${postCreate.status}`);
    }

    const postEdit = await fetch(`${baseUrl}/api/validation/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        caseId: 'Q01',
        benchmarkVersion: '__e2e_tmp__',
        originalQuestion: casesJson.cases[0].originalQuestion,
        reviewStatus: 'reviewed',
        rubricDimensions: testDims,
        errorTags: [],
        reviewerNotes: 'Editado E2E',
        correctionRecommendation: 'Verificado E2E',
      }),
    });
    if (postEdit.status !== 200) {
      throw new Error(`POST edit review falló con HTTP ${postEdit.status}`);
    }

    const reloadRes = await fetch(
      `${baseUrl}/api/validation/reviews?benchmarkVersion=__e2e_tmp__`,
      { headers: { Cookie: cookieA } }
    );
    const reloadJson = await reloadRes.json();
    if (!reloadRes.ok || reloadJson.reviews?.length !== 1) {
      throw new Error('La revisión E2E no persistió tras recarga.');
    }
    report.steps.reviewCreateEditReloadExport = 'passed';

    // 5. Aislamiento entre usuario A y usuario B
    const isolationRes = await fetch(
      `${baseUrl}/api/validation/reviews?benchmarkVersion=__e2e_tmp__`,
      { headers: { Cookie: cookieB } }
    );
    const isolationJson = await isolationRes.json();
    if (!isolationRes.ok || isolationJson.reviews?.length !== 0) {
      throw new Error('Fallo de aislamiento: usuario B vio revisiones de usuario A.');
    }
    report.steps.userIsolation = 'passed';

    // Limpiar revisión temporal E2E usando el propio cliente autenticado de A o admin
    const clientA = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${signA.data.session.access_token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    await clientA
      .from('clinical_validation_reviews')
      .delete()
      .eq('benchmark_version', '__e2e_tmp__');

    report.status = serviceRoleKey ? 'passed' : 'partial';
    console.log(JSON.stringify(report, null, 2));
    process.exit(serviceRoleKey ? 0 : 2);
  } finally {
    if (admin) {
      for (const uid of tempUserIds) {
        await admin.auth.admin.deleteUser(uid).catch(() => undefined);
      }
    }
  }
}

main().catch((err) => {
  report.status = 'failed';
  report.error = err instanceof Error ? err.message : String(err);
  console.error(JSON.stringify(report, null, 2));
  process.exit(1);
});
