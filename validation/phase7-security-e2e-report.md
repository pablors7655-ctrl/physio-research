# PhysioResearch — Fase 7 (Paso 1 y Cierre Módulo E): Informe de Seguridad, Infraestructura y E2E

- **Fecha de actualización:** 2026-12-18
- **Proyecto Supabase auditado:** `slscrdytmmzyicfvdbgz` (`PhysioResearch`, PostgreSQL `17.12.0.009`, región `eu-west-1`)
- **Alcance:** Parche de cognados médicos en `lib/search/query-repair.ts` + auditoría real del Módulo E (variables de entorno, aislamiento de `service_role`, políticas RLS en PostgreSQL vivo, RPC `consume_api_rate_limit`, modo estricto `REQUIRE_PERSISTENT_RATE_LIMIT=true` y ejecución real de `npm run test:e2e:auth`).

---

## 1. Resumen Ejecutivo: Verificado vs. Pendiente

| Área | Estado | Resultado real observado |
|---|---|---|
| Parche de cognados médicos (`query-repair.ts`) | **VERIFICADO** | Cognados válidos EN/ES (`cervicalgia`, `lumbalgia`, `neuralgia`, `tendinitis`, `bursitis`, `fasciitis`, `arthritis`, `radiculopathy`, `capsulitis`) y sufijos grecolatinos válidos (`-algia`, `-itis`, `-osis`, `-oma`) excluidos de falsos positivos en `validateEnglishSearchTerms`, preservando la detección de grafías españolas exclusivas (`artrosis`, `epicondilitis`, `fibromialgia`, etc.). |
| Variables de entorno en `.env.local` | **VERIFICADO** | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY` y `SUPABASE_SERVICE_ROLE_KEY` presentes en `.env.local` (tras desbloquear el entorno local). |
| Aislamiento servidor de `SUPABASE_SERVICE_ROLE_KEY` | **VERIFICADO** | Solo referenciada en servidor (`lib/supabase/server.ts`, `lib/supabase/config.ts` booleano sin exponer valor, `scripts/verify-authenticated-e2e.mjs`); cero exposición en `components/**`, `lib/supabase/client.ts` o `NEXT_PUBLIC_*`. |
| RLS en 7 tablas públicas (PostgreSQL vivo) | **VERIFICADO** | `rls_enabled = true` en las 7 tablas y 22 políticas RLS verificadas en `pg_policies` (`api_rate_limits` con deny-all para clientes). |
| RPC `consume_api_rate_limit` | **VERIFICADO** | `SECURITY DEFINER`, `search_path = ""`, ejecución concedida exclusivamente a `service_role` (y propietario `postgres`), `anon`/`authenticated` denegados, `INSERT ... ON CONFLICT DO UPDATE` atómico, verificada en vivo desde Node (`atomicRateLimitRpc: passed`). |
| Modo estricto `REQUIRE_PERSISTENT_RATE_LIMIT=true` | **VERIFICADO** | Bloquea sin fallback silencioso a memoria ante ausencia de `SUPABASE_SERVICE_ROLE_KEY`, error de RPC o excepción de red (`strict_persistence_blocked`), devolviendo HTTP `429` + `Retry-After: 60` en `/api/search`, `/api/synthesize` y `/api/studies/fulltext`. |
| Prueba E2E autenticada (`npm run test:e2e:auth`) | **PASSED (7/7)** | Ejecución completa contra `http://localhost:3000` y Supabase real (`2026-12-18T10:43:40.020Z`, `exit 0`), creando y limpiando 2 usuarios temporales (`tempUsersCreated: 2`, `tempUsersDeleted: 2`, `cleanupErrors: []`) y dejando `auth.users = 0`. |

---

## 2. Parche en `lib/search/query-repair.ts` (Paso 1.1)

- **Problema observado en Fase 6.1:** En consultas sobre dolor cervical, el sinónimo válido `cervicalgia` disparaba `flaggedSpanishTokens: ["cervicalgia"]` en `validateEnglishSearchTerms`, generando advertencias innecesarias de fuga lingüística.
- **Cambio aplicado en [`lib/search/query-repair.ts`](../lib/search/query-repair.ts):**
  - Añadidos a `ENGLISH_OVERLAP_ALLOWLIST`: `cervicalgia`, `lumbalgia`, `neuralgia`, `tendinitis`, `bursitis`, `fasciitis`, `arthritis`, `radiculopathy`, `capsulitis`.
  - Retirados de `UNAMBIGUOUS_SPANISH_TOKENS`: `cervicalgia`, `lumbalgia`, `tendinitis`, `capsulitis`.
  - Añadida en `isLikelySpanishToken` la regla explícita para sufijos grecolatinos compartidos `/(?:algia|itis|osis|oma)$/i` cuando el token no presenta tildes/ñ ni corresponde a una grafía castellana exclusiva (`artrosis`, `coxartrosis`, `gonartrosis`, `epicondilitis`, `fibromialgia`, `osteoartritis`, `radiculopatia`, `tendinopatia`).
- **Test unitario añadido en [`lib/__tests__/phase6-module-a-search.test.ts`](../lib/__tests__/phase6-module-a-search.test.ts):**
  - Verifica que `validateEnglishSearchTerms` acepta `cervicalgia` y el resto de cognados (`lumbalgia`, `neuralgia`, `tendinitis`, `bursitis`, `fasciitis`, `arthritis`, `radiculopathy`, `tendinosis`, `neuroma`) con `hasSpanishLeakage = false` e `isValidEnglishQuery = true`, mientras sigue detectando grafías españolas como `artrosis` y `epicondilitis`.

---

## 3. Verificación de Variables de Entorno y Aislamiento `service_role`

Comprobación directa sobre `.env.local` (solo existencia booleana, sin leer ni registrar valores):

| Variable | Estado actual en `.env.local` | Observación |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | **Presente** | Requerida en cliente/servidor |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | **Presente** | Clave pública anon para SSR/browser con RLS |
| `GOOGLE_GENERATIVE_AI_API_KEY` | **Presente** | Usada únicamente en servidor (`lib/search/gemini-translator.ts`, `lib/synthesis/index.ts`) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Presente** *(antes ausente)* | Desbloqueó la ejecución en vivo de `consume_api_rate_limit` y el ciclo E2E con usuarios temporales confirmados |
| `REQUIRE_PERSISTENT_RATE_LIMIT` | Ausente en `.env.local` (dev) | Recomendado `true` en producción; verificado en entorno de prueba controlado |
| `REQUIRE_AUTH_FOR_SYNTHESIS` | Ausente en `.env.local` (dev) | Recomendado `true` en producción; guardia `401` verificada en tests unitarios |
| `E2E_USER_A_EMAIL` / `E2E_USER_B_EMAIL` | Ausentes | El script aprovisiona, confirma y elimina 2 usuarios temporales por ejecución usando `SUPABASE_SERVICE_ROLE_KEY` |

### Auditoría de uso en código fuente
- [`lib/supabase/server.ts`](../lib/supabase/server.ts): único punto de creación del cliente admin (`createSupabaseAdminClient()`) usando `process.env.SUPABASE_SERVICE_ROLE_KEY`.
- [`lib/supabase/config.ts`](../lib/supabase/config.ts): `getInfrastructurePersistenceStatus()` solo evalúa un booleano (`Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())`) para diagnóstico de servidor, nunca devuelve la clave; `getSupabaseConfig()` (usado por [`lib/supabase/client.ts`](../lib/supabase/client.ts)) únicamente lee `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
- [`lib/search/session-store.ts`](../lib/search/session-store.ts) y [`lib/security/rate-limit.ts`](../lib/security/rate-limit.ts): módulos estrictamente de servidor que invocan `createSupabaseAdminClient()`.
- Ningún archivo bajo `components/**` ni `app/**/page.tsx` referencia `SUPABASE_SERVICE_ROLE_KEY`.

---

## 4. Auditoría de Políticas RLS en PostgreSQL Vivo (`slscrdytmmzyicfvdbgz`)

Consultadas directamente `pg_class` y `pg_policies` en el esquema `public` (además de `supabase/migrations/0001`–`0007` y el advisor de seguridad de Supabase):

| Tabla (`public.*`) | `rls_enabled` | Políticas activas verificadas (`pg_policies`) | Aislamiento aplicado |
|---|---|---|---|
| `profiles` | `true` | `profiles_select_own` (`SELECT`), `profiles_update_own` (`UPDATE`) | Rol `authenticated`; `(SELECT auth.uid()) = id` en `USING` y `WITH CHECK`. |
| `research_sessions` | `true` | `research_sessions_select_own`, `_insert_own`, `_update_own`, `_delete_own` | Rol `authenticated`; `(SELECT auth.uid()) = user_id` en `USING` y `WITH CHECK`. |
| `session_studies` | `true` | `session_studies_select_own`, `_insert_own`, `_update_own`, `_delete_own` | Rol `authenticated`; `(SELECT auth.uid()) = user_id`, y en `INSERT` valida además `EXISTS (SELECT 1 FROM research_sessions rs WHERE rs.id = session_id AND rs.user_id = (SELECT auth.uid()))`. |
| `session_claims` | `true` | `session_claims_select_own`, `_insert_own`, `_update_own`, `_delete_own` | Rol `authenticated`; `(SELECT auth.uid()) = user_id`, y en `INSERT` valida además pertenencia del `session_id` en `research_sessions`. |
| `ephemeral_search_sessions` | `true` | `ephemeral_search_select_own`, `_insert_own`, `_update_own`, `_delete_own` | Rol `authenticated`; `(SELECT auth.uid()) = user_id` en `USING` y `WITH CHECK`. |
| `clinical_validation_reviews` | `true` | `clinical_validation_reviews_select_own`, `_insert_own`, `_update_own`, `_delete_own` | Rol `authenticated`; `(SELECT auth.uid()) = reviewer_id` en `USING` y `WITH CHECK`. |
| `api_rate_limits` | `true` | Ninguna política para clientes (`0` políticas) | Denegación total (deny-all) para `anon` y `authenticated`; solo accesible vía `service_role` y la función `SECURITY DEFINER` `consume_api_rate_limit`. |

- **Security Advisor (`get_advisors`):** Reportó únicamente 1 hallazgo de nivel `INFO` (`rls_enabled_no_policy` sobre `public.api_rate_limits`), correspondiente al diseño *deny-all* intencional para clientes en PostgREST.

---

## 5. Verificación de `consume_api_rate_limit` y `REQUIRE_PERSISTENT_RATE_LIMIT=true`

### Función PostgreSQL `public.consume_api_rate_limit(text, integer, integer)`
Verificada mediante `pg_proc`, `pg_get_functiondef` y `has_function_privilege` en `slscrdytmmzyicfvdbgz`:
- **`SECURITY DEFINER`:** `prosecdef = true`.
- **`search_path` vacío:** `proconfig = ["search_path=\"\""]` (`SET search_path TO ''`), con referencias totalmente cualificadas (`public.api_rate_limits`, `pg_catalog.now()`, `pg_catalog.ceil()`, `pg_catalog.date_part()`).
- **Privilegios `EXECUTE`:** `anon = false`, `authenticated = false`, `service_role = true`.
- **Actualización atómica:** `INSERT INTO public.api_rate_limits ... ON CONFLICT (bucket_key) DO UPDATE ... RETURNING`, sin lecturas previas fuera de transacción y con rechazo explícito para `p_limit <= 0`.

### Comportamiento controlado con `REQUIRE_PERSISTENT_RATE_LIMIT=true`
Verificado en [`lib/security/rate-limit.ts`](../lib/security/rate-limit.ts), [`lib/__tests__/phase6-module-e-security.test.ts`](../lib/__tests__/phase6-module-e-security.test.ts) y [`lib/__tests__/phase7-module-e-strict-and-routes.test.ts`](../lib/__tests__/phase7-module-e-strict-and-routes.test.ts):
- Con `REQUIRE_PERSISTENT_RATE_LIMIT === 'true'`, tanto ante ausencia de `SUPABASE_SERVICE_ROLE_KEY` como ante error o excepción de la RPC `consume_api_rate_limit`:
  - `checkRateLimitAsync` devuelve `{ allowed: false, remaining: 0, retryAfterSeconds: 60, backend: 'memory_fallback', fallbackReason: 'strict_persistence_blocked' }` sin permitir fallback silencioso a memoria.
  - Los endpoints [`app/api/search/route.ts`](../app/api/search/route.ts), [`app/api/synthesize/route.ts`](../app/api/synthesize/route.ts) y [`app/api/studies/fulltext/route.ts`](../app/api/studies/fulltext/route.ts) responden inmediatamente con HTTP `429` y cabecera `Retry-After: 60`.

---

## 6. Historial de Bloqueo, Causa Raíz de `casesLoaded20` y Resultado Final de `npm run test:e2e:auth` (`PASSED`, 7/7)

### Historial de ejecución
1. **Primera ejecución (`2026-12-18T10:18:35.190Z`) — `BLOCKED` (`exit 2`):**
   - Bloqueada externamente por ausencia de `SUPABASE_SERVICE_ROLE_KEY` y de credenciales `E2E_USER_A_*` / `E2E_USER_B_*` en `.env.local` (los 7 pasos quedaron en `not_run`).
2. **Segunda fase tras añadir `SUPABASE_SERVICE_ROLE_KEY` — Diagnóstico de `casesLoaded20`:**
   - Una vez configurada `SUPABASE_SERVICE_ROLE_KEY`, pasaron `atomicRateLimitRpc`, `unauthenticatedGuard`, `userAuthAndEmailConfirmation` y `validationPageAccess`, pero falló `casesLoaded20` con `"GET /api/validation/cases no devolvió 20 casos"`.
   - **Causa raíz real verificada:** [`app/api/validation/cases/route.ts`](../app/api/validation/cases/route.ts) obtiene los 20 casos desde [`validation/phase6-validation-report.json`](../validation/phase6-validation-report.json) (`phase6Cases`, no de una tabla BD) previa verificación obligatoria de `supabase.auth.getUser()`. En pruebas directas contra `http://localhost:3000/api/validation/cases`, el endpoint devolvía **HTTP `401`** (`{"error":"Debes iniciar sesión para acceder a los casos de validación clínica."}`) porque `buildSupabaseAuthCookieHeader` en [`scripts/verify-authenticated-e2e.mjs`](../scripts/verify-authenticated-e2e.mjs) fabricaba un JSON truncado (`{ access_token, refresh_token, token_type: 'bearer' }`) sin campos obligatorios de sesión (`expires_at`, `user`) ni serialización/fragmentación oficial de `@supabase/ssr`.
   - **Corrección aplicada en [`scripts/verify-authenticated-e2e.mjs`](../scripts/verify-authenticated-e2e.mjs):** Se sustituyó `buildSupabaseAuthCookieHeader` por `signInWithSsrCookies` usando `createServerClient` de `@supabase/ssr` para emitir exactamente las cookies de sesión válidas, y se endureció `finally` para garantizar la eliminación de usuarios temporales y filas transitorias ante cualquier éxito o fallo.
3. **Ejecución final (`2026-12-18T10:43:40.020Z`) — `PASSED` (`exit 0`, 7/7):**
   - `atomicRateLimitRpc`: **`passed`**
   - `unauthenticatedGuard`: **`passed`**
   - `userAuthAndEmailConfirmation`: **`passed`**
   - `validationPageAccess`: **`passed`**
   - `casesLoaded20`: **`passed`**
   - `reviewCreateEditReloadExport`: **`passed`**
   - `userIsolation`: **`passed`**
   - `cleanup`: `tempUsersCreated: 2`, `tempUsersDeleted: 2`, `cleanupErrors: []`
   - Verificación directa en PostgreSQL (`slscrdytmmzyicfvdbgz`) tras la ejecución: `auth.users = 0`, `public.profiles = 0`, `public.clinical_validation_reviews = 0`, `api_rate_limits (__e2e_cli_*) = 0`.
