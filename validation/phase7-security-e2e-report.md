# PhysioResearch — Fase 7 (Paso 1): Informe de Seguridad, Infraestructura y E2E (Módulo E)

- **Fecha de auditoría:** 2026-12-18
- **Proyecto Supabase auditado:** `slscrdytmmzyicfvdbgz` (`PhysioResearch`, PostgreSQL `17.12.0.009`, región `eu-west-1`)
- **Alcance:** Parche de cognados médicos en `lib/search/query-repair.ts` + auditoría real del Módulo E (variables de entorno, aislamiento de `service_role`, políticas RLS en PostgreSQL vivo, RPC `consume_api_rate_limit`, modo estricto `REQUIRE_PERSISTENT_RATE_LIMIT=true` y ejecución real de `npm run test:e2e:auth`).

---

## 1. Resumen Ejecutivo: Verificado vs. Bloqueado

| Área | Estado | Resultado real observado |
|---|---|---|
| Parche de cognados médicos (`query-repair.ts`) | **VERIFICADO** | Cognados válidos EN/ES (`cervicalgia`, `lumbalgia`, `neuralgia`, `tendinitis`, `bursitis`, `fasciitis`, `arthritis`, `radiculopathy`, `capsulitis`) y sufijos grecolatinos válidos (`-algia`, `-itis`, `-osis`, `-oma`) excluidos de falsos positivos en `validateEnglishSearchTerms`, preservando la detección de grafías españolas exclusivas (`artrosis`, `epicondilitis`, `fibromialgia`, etc.). |
| Variables de entorno en `.env.local` | **VERIFICADO (PARCIAL)** | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` y `GOOGLE_GENERATIVE_AI_API_KEY` presentes; `SUPABASE_SERVICE_ROLE_KEY` ausente. |
| Aislamiento servidor de `SUPABASE_SERVICE_ROLE_KEY` | **VERIFICADO** | Solo referenciada en servidor (`lib/supabase/server.ts`, `lib/supabase/config.ts` booleano sin exponer valor, `scripts/verify-authenticated-e2e.mjs`); cero exposición en `components/**`, `lib/supabase/client.ts` o `NEXT_PUBLIC_*`. |
| RLS en 7 tablas públicas (PostgreSQL vivo) | **VERIFICADO** | `rls_enabled = true` en las 7 tablas y 22 políticas RLS verificadas en `pg_policies` (`api_rate_limits` con deny-all para clientes). |
| RPC `consume_api_rate_limit` | **VERIFICADO** | `SECURITY DEFINER`, `search_path = ""`, ejecución concedida exclusivamente a `service_role` (y propietario `postgres`), `anon`/`authenticated` denegados, `INSERT ... ON CONFLICT DO UPDATE` atómico. |
| Modo estricto `REQUIRE_PERSISTENT_RATE_LIMIT=true` | **VERIFICADO** | Bloquea con `allowed: false` (`strict_persistence_blocked`) y HTTP `429` sin caer a `memory_fallback` cuando falta `SUPABASE_SERVICE_ROLE_KEY` o falla la RPC. |
| Prueba E2E autenticada (`npm run test:e2e:auth`) | **BLOCKED** | Bloqueada por ausencia de `SUPABASE_SERVICE_ROLE_KEY` y de dos cuentas verificadas (`E2E_USER_A_*`, `E2E_USER_B_*`) en `.env.local` (sin mocks). |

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

| Variable | Estado en `.env.local` | Observación |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | **Presente** | Requerida en cliente/servidor |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | **Presente** | Clave pública anon para SSR/browser con RLS |
| `GOOGLE_GENERATIVE_AI_API_KEY` | **Presente** | Usada únicamente en servidor (`lib/search/gemini-translator.ts`, `lib/synthesis/index.ts`) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Ausente (`BLOCKED`)** | Impide ejecutar el backend persistente `supabase_rpc` y aprovisionar usuarios temporales E2E |
| `REQUIRE_PERSISTENT_RATE_LIMIT` | Ausente (no obligatoria en dev) | En `true` exige backend persistente en producción |
| `E2E_USER_A_EMAIL` / `E2E_USER_B_EMAIL` | **Ausentes (`BLOCKED`)** | Sin cuentas fijas preconfirmadas en `.env.local` |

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

- **Security Advisor (`get_advisors`):** Reportó únicamente 1 hallazgo de nivel `INFO` (`rls_enabled_no_policy` sobre `public.api_rate_limits`), que corresponde al diseño intencional *deny-all* para clientes en PostgREST. No se detectaron políticas permisivas inseguras ni alertas de `auth.role()`.

---

## 5. Verificación de `consume_api_rate_limit` y `REQUIRE_PERSISTENT_RATE_LIMIT=true`

### Función PostgreSQL `public.consume_api_rate_limit(text, integer, integer)`
Verificada mediante `pg_proc`, `pg_get_functiondef` y `has_function_privilege` en `slscrdytmmzyicfvdbgz`:
- **`SECURITY DEFINER`:** `prosecdef = true`.
- **`search_path` vacío:** `proconfig = ["search_path=\"\""]` (`SET search_path TO ''`), con referencias totalmente cualificadas (`public.api_rate_limits`, `pg_catalog.now()`, `pg_catalog.ceil()`, `pg_catalog.date_part()`).
- **Privilegios `EXECUTE`:**
  - `has_function_privilege('anon', ..., 'EXECUTE')` → `false`
  - `has_function_privilege('authenticated', ..., 'EXECUTE')` → `false`
  - `has_function_privilege('service_role', ..., 'EXECUTE')` → `true`
- **Actualización atómica:** Usa una única sentencia `INSERT INTO public.api_rate_limits (bucket_key, count, reset_at) ... ON CONFLICT (bucket_key) DO UPDATE SET count = CASE WHEN reset_at <= v_now THEN 1 ELSE least(count + 1, p_limit + 1) END ... RETURNING count, reset_at`, evitando condiciones de carrera sin lecturas previas fuera de la transacción. Además bloquea explícitamente si `p_limit <= 0`.

### Comportamiento controlado con `REQUIRE_PERSISTENT_RATE_LIMIT=true`
Verificado en [`lib/security/rate-limit.ts`](../lib/security/rate-limit.ts) y en la suite [`lib/__tests__/phase6-module-e-security.test.ts`](../lib/__tests__/phase6-module-e-security.test.ts):
- Cuando `REQUIRE_PERSISTENT_RATE_LIMIT === 'true'` y `createSupabaseAdminClient()` devuelve `null` (falta `SUPABASE_SERVICE_ROLE_KEY`) o la RPC falla/devuelve error:
  - `checkRateLimitAsync` **no permite** el fallback silencioso en memoria; devuelve `{ allowed: false, remaining: 0, retryAfterSeconds: 60, backend: 'memory_fallback', fallbackReason: 'strict_persistence_blocked' }`.
  - Los endpoints protegidos ([`app/api/search/route.ts`](../app/api/search/route.ts), [`app/api/synthesize/route.ts`](../app/api/synthesize/route.ts), [`app/api/studies/fulltext/route.ts`](../app/api/studies/fulltext/route.ts)) responden con HTTP `429` y cabecera `Retry-After: 60`.
- Cuando `REQUIRE_PERSISTENT_RATE_LIMIT` no es `'true'` (desarrollo local sin `service_role`), `checkRateLimitAsync` cae explícitamente a `memory_fallback` registrando advertencia única en consola (`warnOnceOnFallback`).

---

## 6. Resultado de `npm run test:e2e:auth` (`BLOCKED`)

Ejecutado `npm run test:e2e:auth` (`node scripts/verify-authenticated-e2e.mjs`) sin mocks:
- **Estado reportado:** **`BLOCKED`** (`status: "blocked"`, salida del script con código `2`).
- **Timestamp:** `2026-12-18T10:18:35.190Z` (`baseUrl: "http://localhost:3000"`).
- **Bloqueadores externos reales:**
  1. Falta `SUPABASE_SERVICE_ROLE_KEY` en `.env.local` (impide invocar en vivo la RPC `consume_api_rate_limit` desde Node/CLI y aprovisionar/limpiar usuarios E2E temporales con correo confirmado).
  2. Faltan credenciales verificadas `E2E_USER_A_EMAIL`/`E2E_USER_A_PASSWORD` y `E2E_USER_B_EMAIL`/`E2E_USER_B_PASSWORD` (y sin `SUPABASE_SERVICE_ROLE_KEY`, la confirmación obligatoria por correo en Supabase Auth bloquea el registro automático).
- **Pasos en `not_run` por bloqueo:** `unauthenticatedGuard`, `userAuthAndEmailConfirmation`, `validationPageAccess`, `casesLoaded20`, `reviewCreateEditReloadExport`, `userIsolation`, `atomicRateLimitRpc`.

---

## 7. Próximos Requisitos Externos para Desbloquear el E2E Completo en Vivo

1. Definir en `.env.local` (o en el entorno CI seguro del servidor, nunca con prefijo `NEXT_PUBLIC_`):
   - `SUPABASE_SERVICE_ROLE_KEY`, **o bien**
   - Dos cuentas de prueba preconfirmadas en Supabase Auth (`E2E_USER_A_EMAIL`, `E2E_USER_A_PASSWORD`, `E2E_USER_B_EMAIL`, `E2E_USER_B_PASSWORD`) más `SUPABASE_SERVICE_ROLE_KEY` si se desea validar también `atomicRateLimitRpc` en vivo desde Node.
2. En despliegues multi-instancia de producción, activar `REQUIRE_PERSISTENT_RATE_LIMIT=true` junto con `SUPABASE_SERVICE_ROLE_KEY` y `REQUIRE_AUTH_FOR_SYNTHESIS=true`.
