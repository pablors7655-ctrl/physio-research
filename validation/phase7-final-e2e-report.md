# PhysioResearch — Fase 7 (Cierre Módulo E): Informe Final de E2E, Seguridad y Cobertura

- **Fecha:** 2026-12-18
- **Base de partida:** Commit `d1db568` (Paso 1 de Fase 7 sobre `40ffc9c` de Fase 6.1)
- **Entorno Supabase:** `slscrdytmmzyicfvdbgz` (`PhysioResearch`, PostgreSQL `17.12.0.009`, `eu-west-1`)

---

## 1. Resultados Reales de Pruebas y Checks

| Comprobación | Comando / Mecanismo | Resultado real | Detalle verificado |
|---|---|---|---|
| E2E autenticado en vivo | `npm run test:e2e:auth` (`node scripts/verify-authenticated-e2e.mjs`) | **PASSED (`exit 0`, 7/7)** | `2026-12-18T10:43:40.020Z` contra `http://localhost:3000`: `unauthenticatedGuard`, `userAuthAndEmailConfirmation`, `validationPageAccess`, `casesLoaded20`, `reviewCreateEditReloadExport`, `userIsolation` y `atomicRateLimitRpc` todos en `passed`. |
| Limpieza de datos temporales E2E | Bloque `finally` + consulta SQL directa en Supabase | **PASSED (`0` residuos)** | `tempUsersCreated: 2`, `tempUsersDeleted: 2`, `cleanupErrors: []`. Confirmado en PostgreSQL: `auth.users = 0`, `public.profiles = 0`, `public.clinical_validation_reviews = 0`, `api_rate_limits (__e2e_cli_*) = 0`. |
| Suite unitaria y de integración | `npm test` (`vitest run`) | **14 / 14 archivos activos (`77 / 77` tests)** | `14 passed \| 3 skipped (17)` (`3` benchmarks en vivo omitidos al no activar `RUN_LIVE_BENCHMARK=1`). Incluye [`phase7-module-e-strict-and-routes.test.ts`](../lib/__tests__/phase7-module-e-strict-and-routes.test.ts). |
| Verificación de tipos | `npx tsc --noEmit` | **PASSED (`exit 0`)** | Sin errores de TypeScript tras añadir los nuevos tests de Fase 7. |
| Linter | `npm run lint` (`eslint`) | **PASSED (`exit 0`)** | Sin errores ni advertencias bloqueantes. |
| Build de producción | `npm run build` (`next build`) | **PASSED (`exit 0`)** | Ejecutado sobre Next.js 16.5.3 (Turbopack) tras la corrección de [`scripts/verify-authenticated-e2e.mjs`](../scripts/verify-authenticated-e2e.mjs) *(anterior a añadir el archivo de test `*.test.ts`, excluido del bundle de app)*. |

---

## 2. Inspección de `git diff scripts/verify-authenticated-e2e.mjs` y Causa Raíz Resuelta

La revisión del diff de [`scripts/verify-authenticated-e2e.mjs`](../scripts/verify-authenticated-e2e.mjs) confirma tres cambios acotados y sin alteración de la seguridad ni de los endpoints de producción:

1. **Transmisión real de cookies `@supabase/ssr` (`signInWithSsrCookies`):**
   - Se eliminó `buildSupabaseAuthCookieHeader`, que construía manualmente un JSON incompleto (`{ access_token, refresh_token, token_type: 'bearer' }`) rechazado por `@supabase/ssr` / `@supabase/auth-js` con `"Auth session missing!"` y HTTP `401` en `GET /api/validation/cases` (causa raíz de `casesLoaded20: failed`).
   - Se reemplazó por `createServerClient` de `@supabase/ssr` con jar de cookies en memoria (`getAll` / `setAll`), generando exactamente las cookies esperadas por `createSupabaseServerClient()`.
2. **Diagnóstico explícito en `casesLoaded20`:**
   - En lugar de un mensaje genérico, reporta `HTTP status`, cantidad de casos y campo `error` devuelto por el servidor.
3. **Limpieza garantizada en éxito y fallo (`finally`):**
   - Se retiró `process.exit(...)` del bloque `try` (que antes saltaba el `finally` al finalizar en éxito) y se retornó el código de salida tras completar `finally`.
   - Cada `uid` de usuario temporal se registra en `tempUserIds` inmediatamente después de su `createUser` individual (evitando fugas si falla la creación del segundo usuario).
   - Se añadieron limpiezas en `finally` para `api_rate_limits` (`__e2e_cli_*`) y `clinical_validation_reviews` (`__e2e_tmp__`), registrando `report.cleanup`.

---

## 3. Verificación del Modo Estricto `REQUIRE_PERSISTENT_RATE_LIMIT=true`

Comprobado en un entorno de prueba controlado en [`lib/__tests__/phase7-module-e-strict-and-routes.test.ts`](../lib/__tests__/phase7-module-e-strict-and-routes.test.ts) (y [`lib/__tests__/phase6-module-e-security.test.ts`](../lib/__tests__/phase6-module-e-security.test.ts)):
- **Sin fallback silencioso a memoria:** Con `REQUIRE_PERSISTENT_RATE_LIMIT='true'`, si falta `SUPABASE_SERVICE_ROLE_KEY`, si `consume_api_rate_limit` devuelve error PostgreSQL o si lanza una excepción de red, `checkRateLimitAsync` devuelve siempre `{ allowed: false, remaining: 0, retryAfterSeconds: 60, backend: 'memory_fallback', fallbackReason: 'strict_persistence_blocked' }`.
- **Bloqueo HTTP efectivo en rutas:** En las mismas condiciones controladas, `POST /api/search`, `POST /api/synthesize` y `POST /api/studies/fulltext` responden HTTP **`429`** con cabecera `Retry-After: 60` antes de ejecutar búsquedas externas o llamadas a Gemini.

---

## 4. Auditoría de Cobertura E2E para `/api/synthesize` y `/api/sessions`

### Lo cubierto actualmente
- **Pruebas unitarias / de integración (con mocks de Supabase):**
  - [`phase6-module-e-security.test.ts`](../lib/__tests__/phase6-module-e-security.test.ts): aislamiento `403 SEARCH_SESSION_FORBIDDEN` entre `user-A` y `user-B` en `/api/synthesize`, `/api/studies/fulltext`, `/api/sessions` y `PATCH /api/sessions/[id]`; validación UUID `400` en `GET`/`DELETE /api/sessions/[id]`; propagación `500` si falla borrado de `session_studies`.
  - [`security-validation.test.ts`](../lib/__tests__/security-validation.test.ts): rechazo `400` de estudios/abstracts forjados por el cliente, `404` por `searchId` inexistente y `400 INVALID_STUDY_IDS` por `studyIds` ajenos en `/api/synthesize`.
  - [`phase7-module-e-strict-and-routes.test.ts`](../lib/__tests__/phase7-module-e-strict-and-routes.test.ts): rechazo `401` sin sesión en `GET`/`POST /api/sessions`, `GET`/`PATCH`/`DELETE /api/sessions/[id]` y `POST /api/synthesize` (con `REQUIRE_AUTH_FOR_SYNTHESIS=true`), además de `429` en modo estricto `REQUIRE_PERSISTENT_RATE_LIMIT=true`.

### Brechas reales pendientes en E2E en vivo (`scripts/verify-authenticated-e2e.mjs`)
Aunque el comentario de cabecera de `verify-authenticated-e2e.mjs` menciona `/api/sessions` y `/api/synthesize`, el script en vivo **solo ejercita actualmente** `/validation`, `/api/validation/cases`, `/api/validation/reviews` y la RPC `consume_api_rate_limit`. Quedan fuera del E2E en vivo contra servidor HTTP + PostgreSQL:
1. **Ciclo completo de persistencia de sesiones en vivo:** `POST /api/sessions` → `GET /api/sessions` → `GET /api/sessions/[id]` (rehidratación y nuevo `searchId`) → `PATCH /api/sessions/[id]` → `DELETE /api/sessions/[id]` contra las tablas `research_sessions`, `session_studies` y `session_claims` con RLS real.
2. **Aislamiento RLS en vivo para sesiones y `ephemeral_search_sessions`:** comprobación HTTP real con dos cuentas temporales (`userA` vs `userB`) recibiendo `404` en `/api/sessions/[id]` y `403 SEARCH_SESSION_FORBIDDEN` en `/api/synthesize` y `/api/sessions` con un `searchId` persistido en PostgreSQL.
3. **Flujo completo `POST /api/search` → `POST /api/synthesize` en vivo:** dependiente de APIs externas (PubMed, Europe PMC, OpenAlex, Gemini) y cuota, no incluido en `test:e2e:auth` para mantener la ejecución rápida y determinista.
4. **Verificación UI en navegador (DOM / descargas):** apertura de `AuthSheet`, guardado visual desde historial y descarga real de archivos JSON/Markdown en navegador (requeriría Playwright o equivalente, no instalado).

---

## 5. Estado de Seguridad Actual

- **Secrets & claves:** `.env.local` contiene `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY` y `SUPABASE_SERVICE_ROLE_KEY`. Esta última solo se utiliza en servidor ([`lib/supabase/server.ts`](../lib/supabase/server.ts) y CLI [`scripts/verify-authenticated-e2e.mjs`](../scripts/verify-authenticated-e2e.mjs)), sin exposición a cliente ni commits en el repositorio.
- **RLS y PostgreSQL (`slscrdytmmzyicfvdbgz`):** RLS habilitado (`true`) en las 7 tablas públicas (`profiles`, `research_sessions`, `session_studies`, `session_claims`, `ephemeral_search_sessions`, `clinical_validation_reviews`, `api_rate_limits`), con `api_rate_limits` cerrada a `anon`/`authenticated`.
- **RPC atómica:** `public.consume_api_rate_limit` (`SECURITY DEFINER`, `search_path = ""`, solo `service_role`) verificada en vivo y sin filas residuales.
- **Configuración recomendada para producción:** definir explícitamente `REQUIRE_PERSISTENT_RATE_LIMIT=true` y `REQUIRE_AUTH_FOR_SYNTHESIS=true` en el entorno de despliegue (actualmente no fijadas en `.env.local` de desarrollo local).
- **Validación clínica humana:** `0` revisiones humanas guardadas en `public.clinical_validation_reviews`; la validez clínica médica de las 20 respuestas del benchmark sigue pendiente de evaluación humana.

---

## 6. Archivos Modificados / Añadidos en el Árbol de Trabajo (Sin Commit)

- Modificado: [`scripts/verify-authenticated-e2e.mjs`](../scripts/verify-authenticated-e2e.mjs)
- Modificado: [`validation/phase7-security-e2e-report.md`](./phase7-security-e2e-report.md)
- Nuevo: [`lib/__tests__/phase7-module-e-strict-and-routes.test.ts`](../lib/__tests__/phase7-module-e-strict-and-routes.test.ts)
- Nuevo: [`validation/phase7-final-e2e-report.md`](./phase7-final-e2e-report.md)
