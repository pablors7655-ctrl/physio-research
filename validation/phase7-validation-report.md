# PhysioResearch — Informe Final de Validación y Benchmark (Fase 7)

- **Fecha del informe:** 2026-12-18
- **Benchmark JSON generado:** [`validation/phase7-validation-report.json`](./phase7-validation-report.json) (`executedAt`: `2026-12-18T11:49:05Z` / suite `392.85 s`)
- **Commits de Fase 7 incluidos:** `d1db568` → `d905f5e` → `080eca0` → `709d7e3` → `db44bae` → `0d3b535` → `0982d1f` *(todos locales; sin `git push` y sin alterar baselines `phase5-*`, `phase6-*`, `phase6_1-*`)*
- **Aviso de rigor científico y clínico:** Los indicadores automáticos de este informe (relevancia léxica, tasa de recuperación XML, latencia y auditoría estadística por reglas) **no equivalen a precisión clínica ni sustituyen la validación humana ni el juicio profesional del fisioterapeuta**.

---

## 1. Resumen Ejecutivo y Estado Inicial vs. Final

Al cierre de la Fase 6.1 (`40ffc9c`), *PhysioResearch* ya alcanzaba un `100%` de preguntas con texto completo abierto (`65` documentos), pero presentaba cinco frentes prioritarios para la Fase 7:
1. Ausencia de `SUPABASE_SERVICE_ROLE_KEY` en `.env.local` y fallo/bloqueo en el E2E autenticado (`npm run test:e2e:auth`), junto al falso positivo lingüístico de `cervicalgia`.
2. Incidencias estadísticas narrativas detectadas en `Q01`, `Q02`, `Q10` y `Q15`, necesidad de regresión sobre `MCID = 15 VAS` (`Q05`) y preparación de un esquema revisable sin juicios fabricados para `RoB 2`, `ROBINS-I`, `AMSTAR 2` y `GRADE`.
3. Cobertura léxica parcial en `Q16` (`60%` Top-5) y `Q19` (`60%` Top-10).
4. Latencia media de recuperación OA de **`19.08 s`** (`p95 = 68.64 s`) debida a reintentos lentos sobre Europe PMC XML antes del fallback legal a NCBI PMC.
5. Necesidad de adaptar `/validation` a los 20 casos reales de Fase 6.1 (mostrando alertas de *Statistical Grounding*, estado OA y estudios de síntesis), auditar usabilidad/accesibilidad/avisos clínicos y medir un benchmark completo extremo a extremo de Fase 7.

Al cierre de la Fase 7:
- **Infraestructura y seguridad:** `npm run test:e2e:auth` ejecutado en vivo con resultado **`7/7 PASSED`** y limpieza verificada (`0` usuarios residuales en `auth.users` ni revisiones sintéticas). Rate limiter operando sobre PostgreSQL (`supabase_rpc`) y modo estricto `REQUIRE_PERSISTENT_RATE_LIMIT=true` probado sin fallback silencioso a memoria.
- **Calidad de búsqueda (`Q16` y `Q19`):** `Q16` subió a **`100%` Top-5 / `100%` Top-10** y `Q19` a **`100%` Top-5 / `100%` Top-10**, elevando la media global de relevancia léxica Top-5 de `95%` a **`99%`** y Top-10 de `96%` a **`98%`**.
- **Rendimiento Open Access:** la latencia media del paso de texto completo bajó de **`19,084 ms` (`19.08 s`)** en Fase 6.1 a **`3,448 ms` (`3.45 s`)** en el benchmark completo (`-81.9%`, mediana `2,906 ms`, `p95 = 7,563 ms`), con **`76/80` (`95.0%`)** intentos OA exitosos (`82%` de `93` PMCIDs únicos) y **`71` textos completos integrados** en síntesis (`72` *bypasses* por *circuit breaker*, `0` cortes por presupuesto `10 s`).
- **Incidencia externa observada en vivo:** durante la ráfaga final de búsqueda (`Q14`–`Q20`), **OpenAlex devolvió `7` respuestas `HTTP 429`** (sin `OPENALEX_API_KEY`) y **Europe PMC falló `3` veces (`HTTP 503` en `Q02`, `Q04`, `Q14`)**, lo que elevó la latencia media de búsqueda a `9.82 s` y dejó únicamente a `Q14` en modo `abstract_only` (`1` candidato OA inaccesible; `19/20` preguntas integraron texto completo).
- **Validación clínica humana:** existen **`0 / 20`** revisiones humanas reales guardadas en `public.clinical_validation_reviews`; los **`20` casos permanecen en `pending_human_review`**, tal como exige la regla de no generar evaluaciones simuladas con IA.

---

## 2. Estado Real por Módulo (Clasificación Obligatoria)

| Módulo | Alcance ejecutado (commit) | Estado oficial | Evidencia real observada |
|---|---|---|---|
| **Módulo E — Infraestructura y Seguridad** | Parche cognados (`cervicalgia`), verificación de variables de entorno, RLS en 7 tablas, RPC `consume_api_rate_limit`, modo estricto `REQUIRE_PERSISTENT_RATE_LIMIT=true` y `npm run test:e2e:auth` (`d1db568`, `d905f5e`) | `completed_verified` | `npm run test:e2e:auth` **`7/7 PASSED`** (`0` residuos en Supabase); tests de rutas y modo estricto (`429` + `401`) en verde ([`phase7-final-e2e-report.md`](./phase7-final-e2e-report.md), [`phase7-security-e2e-report.md`](./phase7-security-e2e-report.md)). *Limitación:* el script E2E CLI no ejercita aún el flujo HTTP vivo completo de `/api/sessions` y `/api/synthesize` (cubierto en tests de integración con mocks). |
| **Módulo H — Trazabilidad y Fidelidad Estadística** | Auditoría de `Q01`, `Q02`, `Q10`, `Q15` y `Q05`, reglas de *grounding* cuantitativo y *scaffold* revisable (`RoB 2`, `ROBINS-I`, `AMSTAR 2`, `GRADE`) con fuente, indicios, incertidumbre y estado humano (`080eca0`) | `completed_verified` | Tests de regresión en `phase7-module-h-grounding.test.ts` en verde; en el benchmark en vivo `Q01`, `Q05`, `Q10` y `Q15` registraron `0` alertas narrativas no verificadas (`Q02` y `Q08` neutralizaron `p < 0.05`; `Q16` detectó `C4: tamaño muestral (16) no verificado`). *La validez clínica final queda sujeta a auditoría humana.* |
| **Módulo J — Calidad de Búsqueda (`Q16` y `Q19`)** | Refinamiento de traducción, sinónimos clínicos, mapeo MeSH y especificidad por fuente sin sobreajuste (`709d7e3`) | `completed_verified` | `Q16`: Top-5 `60% → 100%`, Top-10 `80% → 100%`; `Q19`: Top-5 `80% → 100%`, Top-10 `60% → 100%`; regresiones preservando `Q05` y cognados como `cervicalgia` en `phase7-module-j-q16-q19.test.ts`. |
| **Módulo I — Optimización de Recuperación OA** | Timeout adaptativo en `europe_pmc_xml`, *circuit breaker* temporal + fallback anticipado a NCBI PMC, caché temprana por PMCID, deduplicación *in-flight*, `maxTotalBudgetMs = 10000` y logs estructurados (`db44bae`) | `completed_verified` | Latencia OA media **`19.08 s → 3.45 s`** (`p95: 68.64 s → 7.56 s`) en el benchmark completo de Fase 7 (`3.01 s` en serie OA aislada de [`phase7-performance-report.md`](./phase7-performance-report.md)); `76/80` (`95%`) recuperados en abierto, `71` integrados, `0` cortes por presupuesto. |
| **Módulo G — Validación Clínica Humana en `/validation`** | Carga de los 20 casos de `phase6_1-validation-report.json` (`phase61Cases`), visualización de alertas de *Statistical Grounding*, estado OA, estudios de síntesis y limitaciones; revisión de flujo `0/1/2`, severidades, exportaciones pseudonimizadas y [`phase7-clinical-audit-template.md`](./phase7-clinical-audit-template.md) (`0d3b535`) | `pending_human_review` | Funcionalidad técnica, reglas de esquema y exportaciones verificadas en `phase7-module-g-validation.test.ts`; comprobación directa en `public.clinical_validation_reviews` = **`0` filas (`20 / 20` casos pendientes)**. |
| **Módulo K — Revisión UX, Accesibilidad y Avisos** | Avisos explícitos de no sustitución del juicio clínico, eliminación de controles interactivos anidados en *claims*, confirmación de borrado e historial, fix de años personalizados en filtros, reset de estado entre estudios y ajustes *responsive* (`0982d1f`) | `completed_verified` | Inspección en navegador real (`http://localhost:3000` y `/validation`) en `1440×900` y `390×844` con consulta en vivo (`34` estudios), `0` errores de consola y sin desbordamiento horizontal. |

---

## 3. Comparativa Histórica (Fase 5 → Fase 6 → Fase 6.1 → Fase 7)

| Métrica agregada (20 preguntas originales) | Fase 5 (Baseline) | Fase 6 | Fase 6.1 | Fase 7 (En vivo) |
|---|---:|---:|---:|---:|
| Preguntas evaluadas / Síntesis completadas | `20` / `20` | `20` / `20` | `20` / `20` | **`20` / `20` (100%)** |
| Media de estudios únicos deduplicados | `29` | `26` | `27` | **`25`** |
| Relevancia léxica media Top-5 *(no es precisión clínica)* | `91%` (`Q05 = 0%`) | `94%` | `95%` (`Q16 = 60%`) | **`99%`** (`Q16 = 100%`, `Q19 = 100%`, `Q05 = 80%`) |
| Relevancia léxica media Top-10 *(no es precisión clínica)* | N/D | `95%` | `96%` (`Q19 = 60%`) | **`98%`** (`Q16 = 100%`, `Q19 = 100%`, `Q05 = 90%`) |
| Fallos por proveedor en búsqueda (`PubMed / Europe PMC / OpenAlex`) | `0 / 0 / —` | `0 / 0 / 2` | `0 / 0 / 0` | `0 / 3 (503) / 7 (429)` |
| Fallos de traducción clínica | `1` (`Q05`) | `0` | `0` | **`0`** |
| Consultas con reparación controlada aplicada | N/D | `3` | `3` | **`2`** |
| Intentos OA totales / con señal PMCID OA | — / — | `100` / `37` | `100` / `79` | `94` / `80` |
| Recuperados `full_text_open` (tasa sobre OA) | — | `1 / 37` (`2.7%`) | `74 / 79` (`93.7%`) | **`76 / 80` (`95.0%`)** (`82%` de `93` PMCIDs únicos) |
| Europe PMC XML / Fallback NCBI PMC | — | `1 / 0` | `3 / 71` | `0 / 76` *(CB abrió `72` bypasses)* |
| Documentos `full_text_open` integrados en síntesis | — | `1` | `65` | **`71`** |
| Preguntas con texto completo / solo abstract | — | `1` / `19` | `20` / `0` | **`19` / `1`** *(`Q14` sin OA accesible)* |
| Latencia media recuperación OA (`fullText`) | — | ~`7.1 s` | `19,084 ms` (`19.08 s`) | **`3,448 ms` (`3.45 s`)** *(mediana `2.91 s`, `p95 = 7.56 s`)* |
| Latencia media búsqueda / síntesis / total | — | — | `2.41 s / 4.97 s / 26.47 s` | `9.82 s / 5.93 s / 19.20 s` |
| Alertas de *Statistical Grounding* (`claims` / `narrativa`) | — | `1` / — | `0` / `4` | **`1`** (`Q16 C4`) / **`2`** (`Q02`, `Q08`) |
| Revisiones clínicas humanas reales en BD | `0` | `0` | `0` | **`0 / 20`** *(pendientes en `/validation`)* |

---

## 4. Desglose por Pregunta en Vivo (Fase 7)

| ID | Estudios únicos | Top-5 (F6.1 → F7) | Top-10 (F6.1 → F7) | OA Recuperados (Intentos) | Integrados en síntesis | Bypasses CB | Alertas Estad. (`claims` / `narr`) | Latencias `Búsq / OA / Sínt / Total` | Errores de fuente |
|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| Q01 | 35 | 100% → 100% | 100% → 100% | 3/5 (N3, NA2) | 3 | 1 | 0 / 0 | 6.8 s / 0.7 s / 4.6 s / 12.1 s | — |
| Q02 | 24 | 100% → 100% | 100% → 90% | 2/5 (N2, NA3) | 2 | 2 | 0 / 1 | 15.6 s / 7.6 s / 4.0 s / 27.2 s | EPMC 503 |
| Q03 | 34 | 100% → 100% | 100% → 100% | 5/5 (N5) | 5 | 5 | 0 / 0 | 6.0 s / 3.3 s / 5.8 s / 15.1 s | — |
| Q04 | 25 | 100% → 100% | 100% → 100% | 3/5 (N3, NA1, F1) | 2 | 4 | 0 / 0 | 15.4 s / 12.7 s / 4.6 s / 32.7 s | EPMC 503 |
| Q05 | 33 | 100% → 80% | 100% → 90% | 5/5 (N5) | 5 | 5 | 0 / 0 | 8.8 s / 1.8 s / 4.4 s / 15.1 s | — |
| Q06 | 26 | 80% → 100% | 90% → 100% | 3/5 (N3, NA2) | 3 | 3 | 0 / 0 | 8.9 s / 0.7 s / 5.5 s / 15.2 s | — |
| Q07 | 22 | 100% → 100% | 100% → 100% | 5/5 (N5) | 5 | 5 | 0 / 0 | 3.2 s / 2.9 s / 12.8 s / 18.9 s | — |
| Q08 | 17 | 100% → 100% | 100% → 100% | 4/5 (N4, NA1) | 4 | 1 | 0 / 1 | 3.5 s / 5.5 s / 5.4 s / 14.3 s | — |
| Q09 | 30 | 100% → 100% | 100% → 100% | 5/5 (N5) | 5 | 5 | 0 / 0 | 4.3 s / 2.8 s / 4.9 s / 12.0 s | — |
| Q10 | 26 | 100% → 100% | 100% → 100% | 3/5 (N3, NA1, F1) | 2 | 4 | 0 / 0 | 6.5 s / 2.8 s / 5.1 s / 14.4 s | — |
| Q11 | 30 | 100% → 100% | 100% → 100% | 3/5 (N3, F2) | 1 | 5 | 0 / 0 | 3.8 s / 2.9 s / 5.2 s / 11.9 s | — |
| Q12 | 30 | 100% → 100% | 100% → 100% | 5/5 (N5) | 5 | 5 | 0 / 0 | 5.3 s / 2.9 s / 5.1 s / 13.3 s | — |
| Q13 | 31 | 100% → 100% | 100% → 100% | 5/5 (N5) | 5 | 5 | 0 / 0 | 11.4 s / 3.2 s / 5.1 s / 19.7 s | — |
| Q14 | 9 | 100% → 100% | 100% → 89% | 0/1 (NA1) | 0 | 0 | 0 / 0 | 15.2 s / 0.2 s / 4.1 s / 19.5 s | EPMC 503 + OA 429 |
| Q15 | 23 | 80% → 100% | 90% → 100% | 4/5 (N4, NA1) | 4 | 4 | 0 / 0 | 11.8 s / 3.0 s / 5.0 s / 19.8 s | OA 429 |
| **Q16** | **14** | **60% → 100%** | **80% → 100%** | **5/5 (N5)** | **5** | 2 | **1** (`C4`) / 0 | 11.7 s / 5.5 s / 5.0 s / 22.2 s | OA 429 |
| Q17 | 24 | 100% → 100% | 100% → 100% | 5/5 (N5) | 5 | 5 | 0 / 0 | 12.2 s / 4.1 s / 5.1 s / 21.5 s | OA 429 |
| Q18 | 23 | 100% → 100% | 100% → 100% | 4/4 (N4) | 3 | 4 | 0 / 0 | 11.9 s / 2.8 s / 4.5 s / 19.1 s | OA 429 |
| **Q19** | **11** | **80% → 100%** | **60% → 100%** | **4/4 (N4)** | **4** | 4 | 0 / 0 | 12.1 s / 2.8 s / 15.7 s / 30.6 s | OA 429 |
| Q20 | 25 | 100% → 100% | 100% → 100% | 3/5 (N3, NA2) | 3 | 3 | 0 / 0 | 22.0 s / 0.7 s / 6.7 s / 29.3 s | OA 429 |

---

## 5. Evidencia de Verificación Técnica (Antes de Commit Final)

| Comprobación | Comando | Resultado real observado |
|---|---|---|
| TypeScript | `npx tsc --noEmit` | **PASSED (`exit 0`)** |
| Linter | `npm run lint` (`eslint`) | **PASSED (`exit 0`)** |
| Suite unitaria / integración / seguridad | `npm test` (`vitest run`) | **PASSED (`exit 0`)** — `18 passed \| 4 skipped (22)` archivos, `91 passed \| 4 skipped (95)` tests (`4` benchmarks live omitidos sin `RUN_LIVE_BENCHMARK=1`). |
| Build de producción | `npm run build` (`next build`) | **PASSED (`exit 0`)** — Next.js 16.5.3 (Turbopack), 12 rutas compiladas sin errores. |
| Benchmark live Fase 7 | `$env:RUN_LIVE_BENCHMARK='1'; npx vitest run lib/__tests__/phase7-live-benchmark.test.ts` | **PASSED (`exit 0`, `392.85 s`)** — `20/20` preguntas ejecutadas contra PubMed, Europe PMC, OpenAlex, NCBI PMC, Gemini y Supabase; guardado [`validation/phase7-validation-report.json`](./phase7-validation-report.json). |
| E2E autenticado Supabase (`@supabase/ssr`) | `npm run test:e2e:auth` | **PASSED (`7/7`, `exit 0`)** el `2026-12-18` (Módulo E, commit `d905f5e`), con limpieza total (`0` usuarios residuales). |
| Revisión visual escritorio + móvil | Navegador en `/` y `/validation` (`1440×900` y `390×844`) | **PASSED** (Módulo K, commit `0982d1f`), `0` errores de consola y sin desbordamiento horizontal. |

---

## 6. Respuesta Directa a las 10 Preguntas del Informe Final

1. **¿Qué se implementó en la Fase 7?**
   Se completaron los cambios de los 6 módulos técnicos y documentales: parche de cognados médicos (`cervicalgia`, etc.) y cierre E2E/seguridad con modo estricto de rate limit (Módulo E); auditoría de trazabilidad estadística sobre `Q01/Q02/Q10/Q15/Q05` y estructura asistida revisable para `RoB 2`/`ROBINS-I`/`AMSTAR 2`/`GRADE` (Módulo H); mejora de especificidad MeSH y traducción en `Q16` y `Q19` (Módulo J); optimización OA con timeout adaptativo, *circuit breaker*, caché temprana por PMCID, deduplicación *in-flight* y presupuesto de `10 s` (Módulo I); carga de casos Fase 6.1 en `/validation` con alertas de grounding, estado OA, estudios de síntesis y plantilla clínica [`phase7-clinical-audit-template.md`](./phase7-clinical-audit-template.md) (Módulo G); y mejoras de usabilidad, accesibilidad, filtros, historial y avisos de no sustitución del juicio clínico (Módulo K).

2. **¿Qué se verificó en tests automatizados vs. entorno real en vivo?**
   - **En tests automatizados (`91` tests):** parches lingüísticos (`cervicalgia`), guardrails estadísticos y regresiones `MCID = 15 VAS`, especificidad de queries `Q16`/`Q19`/`Q05`, lógica de *circuit breaker* / caché / `maxTotalBudgetMs`, reglas `0/1/2` + `reviewed` + exportaciones pseudonimizadas en `/validation`, y aislamiento RLS/UUID/rate limit estricto con mocks de Supabase.
   - **En entorno real en vivo:** `npm run test:e2e:auth` (`7/7`) contra PostgreSQL/Auth de Supabase (`slscrdytmmzyicfvdbgz`), navegación desktop/móvil en servidor local con búsqueda en vivo, y el benchmark completo de `20` preguntas de Fase 7 contra PubMed, Europe PMC, OpenAlex, NCBI PMC y Gemini.

3. **¿Qué bloqueos externos o degradaciones de terceros se encontraron?**
   - Al inicio de Fase 7 existía bloqueo por ausencia de `SUPABASE_SERVICE_ROLE_KEY`, resuelto en el cierre del Módulo E.
   - En las pruebas en vivo actuales, **Europe PMC `/fullTextXML` devolvió `HTTP 500/503` de forma recurrente** (absorbido por el *circuit breaker* hacia NCBI PMC) y **Europe PMC Search devolvió `3` fallos `503`** (`Q02`, `Q04`, `Q14`).
   - **OpenAlex devolvió `7` errores transitorios `HTTP 429`** en la segunda mitad de la ráfaga (`Q14`–`Q20`) al ejecutarse sin `OPENALEX_API_KEY`, penalizando el tiempo de búsqueda.
   - En `.env.local` de desarrollo siguen sin fijarse `REQUIRE_PERSISTENT_RATE_LIMIT=true` ni `REQUIRE_AUTH_FOR_SYNTHESIS=true` (recomendadas explícitamente para despliegue en producción).

4. **¿Cuántas revisiones clínicas humanas existen realmente guardadas?**
   **`0` de `20` (`0%`).** Verificado directamente mediante consulta a `public.clinical_validation_reviews` tras el benchmark: los `20` casos permanecen en `pending_human_review` y no se ha generado ninguna revisión sintética con IA.

5. **¿Qué evidencia existe de mejora en fidelidad científica y trazabilidad (Módulo H)?**
   Las incidencias narrativas detectadas en Fase 6.1 en `Q01`, `Q10` y `Q15` bajaron a `0` en la ejecución en vivo de Fase 7, preservando cifras legítimas como `MCID = 15 VAS` en `Q05` (respaldada en `5/5` textos completos) mientras las regresiones garantizan su neutralización si falta respaldo. Además, los guardrails siguieron interceptando desviaciones reales en vivo (`p < 0.05` en `Q02` y `Q08`, y `C4: tamaño muestral (16)` en `Q16`).

6. **¿Qué evidencia existe de mejora en búsqueda y latencia Open Access (Módulos J e I)?**
   - `Q16` pasó de `60% → 100%` Top-5 (`80% → 100%` Top-10) y `Q19` de `80% → 100%` Top-5 (`60% → 100%` Top-10), llevando el promedio Top-5 a **`99%`** y Top-10 a **`98%`**.
   - La latencia media del paso Open Access cayó de **`19.08 s` a `3.45 s`** (`-81.9%`, `p95` de `68.64 s → 7.56 s`), recuperando **`76/80` (`95.0%`)** de intentos OA e integrando **`71`** documentos `full_text_open`.

7. **¿Qué problemas abiertos permanecen?**
   1. **`0/20` casos validados clínicamente por humanos** (pendiente la auditoría real en `/validation`).
   2. **Sensibilidad a cuotas externas en ráfaga** (`OpenAlex 429` sin API key y `Europe PMC 503`), que afectó conjuntamente a `Q14` dejándola solo con abstracts en esta ejecución.
   3. **Cobertura E2E CLI en vivo parcial:** `verify-authenticated-e2e.mjs` todavía no ejercita `/api/sessions` ni `/api/synthesize` en vivo con PostgreSQL real ni pruebas UI automatizadas con Playwright.
   4. **Dependencia de proveedor IA en síntesis (`Q16 C4` / `Q02` / `Q08`):** los guardrails detectan y neutralizan cifras sin respaldo, pero no sustituyen la revisión clínica de matices semánticos ni de causalidad.

8. **¿Está preparado para una beta técnica cerrada?**
   **Sí, con requisitos previos de configuración:** cumple los criterios técnicos de seguridad, aislamiento RLS, tasa de recuperación OA, tiempos de respuesta (`~3.45 s` OA) y estabilidad (`tsc`, `lint`, `91` tests y `next build` en verde), siempre que en el entorno de beta cerrada se activen `REQUIRE_PERSISTENT_RATE_LIMIT=true` y `REQUIRE_AUTH_FOR_SYNTHESIS=true` y se contemple `OPENALEX_API_KEY` / `NCBI_API_KEY` si habrá concurrencia de usuarios.

9. **¿Está preparado para una beta clínica supervisada?**
   **Condicionado a iniciar la auditoría humana.** La interfaz, los avisos de no sustitución del juicio clínico, la diferenciación abstract vs. texto completo y las alertas estadísticas ya están preparadas para clínicos bajo supervisión, pero **antes de abrirla a un piloto clínico supervisado conviene completar primero la validación humana de los 20 casos del benchmark en `/validation`** para cuantificar tasa real de errores críticos humanos y ajustar umbrales o *prompts* si aparece algún fallo sistemático.

10. **¿Está preparado para lanzamiento público abierto y cuál es el siguiente paso obligatorio?**
    **No todavía.** El siguiente paso obligatorio es:
    1. Ejecutar la **validación clínica humana real de los 20 casos (`Q01`–`Q20`)** en `/validation` usando [`validation/phase7-clinical-audit-template.md`](./phase7-clinical-audit-template.md) por fisioterapeutas/metodólogos independientes y exportar el informe firmado de revisiones.
    2. Activar en producción `REQUIRE_PERSISTENT_RATE_LIMIT=true` y `REQUIRE_AUTH_FOR_SYNTHESIS=true` (más `NCBI_API_KEY`/`OPENALEX_API_KEY` para evitar `429`), y extender `verify-authenticated-e2e.mjs` al ciclo completo de `/api/sessions` y `/api/synthesize`.
