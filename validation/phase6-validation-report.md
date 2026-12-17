# Informe Técnico y Comparativa Empírica — PhysioResearch Fase 6

- **Fecha del informe:** 2026-12-17
- **Baseline conservado intacto:** `validation/phase5-validation-report.json` y `validation/phase5-validation-report.md`
- **Datos Fase 6:** `validation/phase6-validation-report.json` (ejecución `2026-12-17T18:35:46Z`, duración total `365.5 s`)
- **Aviso metodológico obligatorio:** Las métricas automáticas aquí comparadas miden cobertura bibliográfica, relevancia léxica, recuperación técnica de texto completo y trazabilidad estructural de identificadores/cifras. **No equivalen a precisión clínica ni sustituyen la revisión crítica humana por fisioterapeutas y metodólogos.**

---

## 1. Estado inicial encontrado y problemas confirmados (Auditoría Paso 1)

Partiendo del estado real del repositorio tras la Fase 5, la auditoría inicial confirmó los siguientes problemas concretos:

1. **Cadena de fallo en Q05 y búsqueda (`/lib/search`):**
   - `gemini-translator.ts` ejecutaba llamadas con `maxRetries: 0` y capturaba excepciones en silencio (`catch {}`), sin registrar el motivo del fallo.
   - En fallback (`lexicon_fallback`), términos no mapeados en `clinical-lexicon.ts` (como `"descompresion"` y `"superior"`) se enviaban literalmente en español dentro de cláusulas `AND` en PubMed y Europe PMC (`0` resultados estrictos).
   - Ante `0` resultados, `buildBroadFallbackCore` recortaba a `strategy.concepts.slice(0, 2)` (`exercise therapy pain`), eliminando el concepto de población (`subacromial`) y produciendo `31 158` resultados genéricos en PubMed (`0%` de relevancia léxica en Top-5).
   - `SEARCH_DISCLAIMER` omitía OpenAlex.
2. **Texto completo Open Access no integrado en síntesis (`/lib/retrieval`):**
   - Aunque `84 / 200` (`42%`) de los estudios Top-10 del baseline Fase 5 figuraban como `Texto completo Open Access`, `0 / 300` (`0%`) se sintetizaron con `full_text_open`.
   - `full-text.ts` carecía de resolución legal de `PMCID` por `PMID`/`DOI`, de verificación de identidad sobre `<article-id>` y `<article-title>` en JATS XML, de extracción de tablas `<table-wrap>` y de estados diferenciados (`full_text_partial`, `not_accessible`, `retrieval_failed`).
   - `prompt.ts` aplicaba un truncado ciego `.slice(0, 6000)` desde el inicio del texto completo, priorizando la Introducción frente a Resultados, Tablas y Limitaciones.
   - `clinical-sheet.ts` cubría solo 5 campos sin trazabilidad de sección ni fragmento literal.
3. **Ausencia de panel de validación clínica humana:** Solo existía una plantilla JSON pasiva sin tabla en Supabase, sin API autenticada ni interfaz de revisión.
4. **Trazabilidad y control estadístico parciales (`/lib/synthesis`):**
   - Faltaba la categoría `indirect_evidence` («Evidencia indirecta») en esquema, SQL, UI y exportación.
   - No existía verificación determinista de cifras estadísticas (`p`, `95% CI`, `MD`, `SMD`, `RR`, `OR`, `MCID`) ni de solapamiento conceptual entre cada claim y sus estudios citados.
   - `export.ts` omitía la consulta de OpenAlex y el historial de reparación.
5. **Brechas de seguridad e infraestructura (`/lib/search/session-store.ts`, `/lib/security/rate-limit.ts`):**
   - `ServerSearchRecord` no guardaba `ownerUserId`: un usuario autenticado B con un `searchId` de usuario A podía invocar `/api/synthesize`, `/api/studies/fulltext`, `POST /api/sessions` o `PATCH /api/sessions/[id]`.
   - `checkRateLimitAsync` realizaba un `SELECT` + `UPDATE` no atómico vulnerable a condiciones de carrera multi-instancia.
   - `app/api/sessions/[id]/route.ts` no validaba UUID en el parámetro `id` ni comprobaba errores de `delete`/`insert` de filas hijas en `PATCH`.
   - `.env.local` no dispone de `SUPABASE_SERVICE_ROLE_KEY` y Supabase Auth exige confirmación por correo en `signUp`.

---

## 2. Cambios realizados por módulo (A–E) y trazabilidad Git

| Módulo | Commit local | Archivos principales | Resumen de implementación |
| :--- | :--- | :--- | :--- |
| **Módulo A — Query Repair y validación lingüística** | `511da0b` | `lib/search/query-repair.ts`, `clinical-lexicon.ts`, `gemini-translator.ts`, `strategy.ts`, `index.ts`, `types.ts`, `search-strategy-panel.tsx`, `phase6-module-a-search.test.ts` | Validador lingüístico pre-consulta, preservación de acrónimos/epónimos, captura explícita de errores del traductor, evaluador post-recuperación y reparador progresivo controlado que preserva población + intervención/comparador. |
| **Módulo B — Texto completo OA y extracción selectiva** | `1862907` | `lib/retrieval/full-text.ts`, `clinical-sheet.ts`, `retrieval/index.ts`, `synthesis/prompt.ts`, `session-store.ts`, `app/api/studies/fulltext/route.ts`, `app/api/synthesize/route.ts`, `study-detail-drawer.tsx`, `phase6-module-b-retrieval.test.ts` | Resolución legal de `PMCID` vía Europe PMC (`isOpenAccess=Y`), verificación de identidad JATS (`pmcid`/`pmid`/`doi`/título), extracción de secciones y `<table-wrap>`, estados trazables (`full_text_open`, `full_text_partial`, `not_accessible`, `retrieval_failed`), `selectRelevantFullTextForSynthesis`, `enrichTopStudiesWithOpenAccessFullText` y ficha clínica de 14 campos con `sectionHeading` y `sourceExcerpt`. |
| **Módulo C — Validación clínica humana** | `b5f3425` | `supabase/migrations/0004_phase6_human_validation.sql`, `lib/validation/human-review.ts`, `app/api/validation/{cases,reviews}/route.ts`, `app/validation/page.tsx`, `components/physio/human-validation-panel.tsx`, `physio-search-workbench.tsx`, `phase6-module-c-validation.test.ts` | Tabla `public.clinical_validation_reviews` con RLS por `reviewer_id`, panel interno `/validation` con las 6 dimensiones en 3 niveles, taxonomía de 11 tipos de error, dictamen (`pending`/`approved`/`needs_corrections`), historial de cambios y separación estricta respecto a los controles automáticos. |
| **Módulo D — Trazabilidad de claims y control estadístico** | `cff647e` | `supabase/migrations/0005_phase6_claims_schema.sql`, `lib/synthesis/{schema,prompt,guardrails}.ts`, `lib/persistence/{sessions,export}.ts`, `app/api/sessions/{route,[id]/route}.ts`, `clinical-synthesis-panel.tsx`, `phase6-module-d-synthesis.test.ts` | Soporte end-to-end para `indirect_evidence` e `insufficient_evidence`, `source_sections` y `evidence_excerpt` verificados, `auditStatisticalGrounding`, `verifyClaimStudyOverlap`, prompt de 4 ejes estadísticos y exportación con OpenAlex + reparaciones. |
| **Módulo E — Infraestructura, RLS y seguridad** | `92a1e36` | `supabase/migrations/0006_phase6_infra_and_rpc.sql`, `lib/search/session-store.ts`, `lib/security/rate-limit.ts`, `lib/supabase/server.ts`, `app/api/{search,studies/fulltext,synthesize,sessions,sessions/[id]}/route.ts`, `phase6-module-e-security.test.ts` | RPC PostgreSQL atómica `public.consume_api_rate_limit` (`SECURITY DEFINER`, `search_path = ''`, solo `service_role`), `ownerUserId` y bloqueo `403` en `searchId` ajenos, validación UUID y manejo explícito de errores `500` en `PATCH` + `404` en `DELETE`. |
| **Módulo F (Parte 1) — Benchmark Fase 6** | `8321c56` | `lib/__tests__/phase6-live-benchmark.test.ts`, `validation/phase6-validation-report.json` | Ejecución en vivo sobre las 20 preguntas originales con métricas completas de recuperación, texto completo, síntesis, guardrails e infraestructura. |

---

## 3. Comparativa objetiva: Fase 5 (Baseline) vs. Fase 6

> **Nota sobre interpretación:** La relevancia léxica Top-5/Top-10 mide coincidencia de palabras clave PICO esperadas en título/abstract; **no demuestra por sí sola precisión clínica ni ausencia de sesgo**.

### 3.1. Resumen agregado (20 preguntas clínicas originales)

| Dimensión / Métrica | Fase 5 (Baseline) | Fase 6 (Actual) | Variación / Lectura honesta |
| :--- | :---: | :---: | :--- |
| **Preguntas evaluadas** | 20 | 20 | Idéntico conjunto (`Q01`–`Q20` sin modificar) |
| **Síntesis completadas sin error** | `20 / 20` (100%) | `20 / 20` (100%) | Estabilidad mantenida |
| **PubMed OK / Europe PMC OK / OpenAlex OK** | `20` / `20` / `20` | `20` / `20` / `18` | OpenAlex devolvió `HTTP 429` transitorio en `Q04` y `Q06` |
| **Estudios únicos medios por pregunta** | `29.1` | `25.9` | `-3.2` (influido por `HTTP 429` de OpenAlex en 2 preguntas y consultas más estrictas) |
| **Duplicados eliminados (total 20 preguntas)** | `77` | `83` | `+6` duplicados detectados y unificados |
| **Relevancia léxica media en Top-5** | `91.0%` | **`94.0%`** | **`+3.0%`** (Q05 pasó de `0%` a `100%`; descensos puntuales en Q03 y Q16) |
| **Relevancia léxica media en Top-10** | N/D (no medida) | **`95.0%`** | Nueva métrica Fase 6 |
| **Media de Guías / RS / ECAs en Top-10** | `8.0` | `8.0` | Mantenida |
| **Media de baja jerarquía en Top-10** | `0.0` | `0.1` | Casos aislados en 200 registros Top-10 |
| **Fallos de traducción / `lexicon_fallback`** | `1` (`Q05`) | **`0`** | `20 / 20` traducciones válidas con 0 fugas al español |
| **Consultas reparadas controladamente** | `1` (relajación destructiva en `Q05`) | `3` (`Q07`, `Q08`, `Q18`) | Las 3 reparaciones controladas lograron `100%` en Top-5 |
| **Intentos de texto completo OA (Top-5)** | `0` (no automatizado) | `100` | Pipeline automático activado |
| **Texto completo OA recuperado (`full_text_open`)** | `0` (`0%`) | **`1`** (`1%` de 100 intentos; `2.7%` de los 37 con PMCID OA) | **Brecha crítica real:** `63` `not_accessible` y `36` `retrieval_failed` (`23` timeouts > 10s, `8` `HTTP 500`, `5` `HTTP 503` en Europe PMC `/fullTextXML`) |
| **Preguntas sintetizadas con texto completo** | `0 / 20` | `1 / 20` (`Q12`) | `19 / 20` siguieron en modalidad `abstract_only` |
| **Total de afirmaciones (`claims`) generadas** | `74` | `70` | `100%` vinculadas a estudios existentes en servidor (`20 / 20`) |
| **Citas inválidas neutralizadas por guardrails** | N/A (`19/20` sin eventos) | `4` IDs inválidos (`Q10`: 2, `Q13`: 1, `Q18`: 1) + `1` claim huérfano (`Q18`) | Guardrails bloquearon referencias ajenas sin dejar pasar ninguna |
| **Cifras estadísticas/MCID no verificados detectados** | N/D (no existía) | **`1`** (`Q17` `C1: p < 0.05`) | Detectado y degradado (`direct_support` → `partial_support`) por `auditStatisticalGrounding` |
| **Claims degradados por bajo solapamiento** | N/D (no existía) | `0` | Sin afirmaciones desconectadas en las 20 preguntas |
| **Latencia media por fuente (PubMed / EPMC / OA)** | `1051` / `639` / `1071` ms | `1076` / `479` / `1041` ms | Europe PMC más rápido (`-160 ms`) |
| **Latencia media total por pregunta (Fase 6)** | N/D (solo búsqueda+síntesis) | `17.8 s` (`4.3s` búsqueda + `7.1s` intento OA + `6.3s` síntesis) | El intento OA añade `7.1 s` medios debido a timeouts de 10 s en Europe PMC |

### 3.2. Comparativa pregunta a pregunta (`Q01`–`Q20`)

| ID | Área | Top-5 F5 | Top-5 F6 | Δ Top-5 | Top-10 F6 | Únicos F5→F6 | SR/ECA Top-10 F5→F6 | FT Open F6 | Reparada F6 | Guardrail Stats F6 | Latencia F6 |
| :--- | :--- | ---: | ---: | ---: | ---: | :---: | :---: | ---: | :---: | ---: | ---: |
| **Q01** | Dolor lumbar | 100% | 100% | 0% | 100% | 30 → 29 | 10 → 10 | 0 | No | 0 | 8.3 s |
| **Q02** | Dolor lumbar | 100% | 100% | 0% | 100% | 33 → 33 | 9 → 9 | 0 | No | 0 | 17.2 s |
| **Q03** | Dolor cervical | 100% | 80% | **-20%** | 80% | 34 → 25 | 9 → 6 | 0 | No | 0 | 31.9 s |
| **Q04** | Dolor cervical | 100% | 100% | 0% | 100% | 25 → 15* | 7 → 7 | 0 | No | 0 | 8.2 s |
| **Q05** | Hombro y manguito | **0%** | **100%** | **+100%** | **100%** | 35 → 29 | 10 → 9 | 0 | No | 0 | 30.8 s |
| **Q06** | Hombro y manguito | 80% | 80% | 0% | 90% | 26 → 17* | 10 → 8 | 0 | No | 0 | 7.9 s |
| **Q07** | Tendinopatías | 100% | 100% | 0% | 100% | 17 → 21 | 8 → 8 | 0 | **Sí** | 0 | 6.6 s |
| **Q08** | Tendinopatías | 100% | 100% | 0% | 90% | 33 → 18 | 8 → 9 | 0 | **Sí** | 0 | 21.7 s |
| **Q09** | Terapia manual | 100% | 100% | 0% | 100% | 30 → 30 | 9 → 9 | 0 | No | 0 | 7.9 s |
| **Q10** | Terapia manual | 100% | 100% | 0% | 100% | 19 → 19 | 6 → 6 | 0 | No | 0 | 21.5 s |
| **Q11** | Punción seca (errata) | 100% | 100% | 0% | 100% | 27 → 27 | 6 → 6 | 0 | No | 0 | 17.9 s |
| **Q12** | Punción seca | 100% | 100% | 0% | 100% | 31 → 31 | 8 → 8 | **1** | No | 0 | 18.4 s |
| **Q13** | Ejercicio terapéutico | 100% | 100% | 0% | 100% | 32 → 31 | 8 → 8 | 0 | No | 0 | 17.4 s |
| **Q14** | Ejercicio terapéutico | 100% | 100% | 0% | 100% | 28 → 28 | 8 → 9 | 0 | No | 0 | 17.9 s |
| **Q15** | Dolor crónico | 80% | 80% | 0% | 90% | 34 → 34 | 10 → 10 | 0 | No | 0 | 26.9 s |
| **Q16** | Dolor crónico | 80% | 60% | **-20%** | 80% | 31 → 23 | 6 → 8 | 0 | No | 0 | 19.9 s |
| **Q17** | Educación terapéutica | 100% | 100% | 0% | 100% | 31 → 25 | 7 → 7 | 0 | No | **1** (`C1`) | 21.8 s |
| **Q18** | Educación terapéutica | 100% | 100% | 0% | 100% | 26 → 23 | 7 → 8 | 0 | **Sí** | 0 | 17.9 s |
| **Q19** | Rehab. MSK | 80% | 80% | 0% | 60% | 25 → 25 | 9 → 8 | 0 | No | 0 | 17.9 s |
| **Q20** | Rehab. MSK | 100% | 100% | 0% | 100% | 34 → 34 | 5 → 6 | 0 | No | 0 | 17.1 s |

*\*En `Q04` y `Q06`, OpenAlex devolvió `HTTP 429` transitorio; PubMed y Europe PMC respondieron con éxito.*

---

## 4. Resultado detallado de Q05 (¿se resolvió realmente el problema?)

Pregunta: *«¿Es superior el ejercicio terapéutico a la descompresión subacromial quirúrgica en el síndrome de dolor subacromial?»*

- **Fase 5 (fallo confirmado):** Falló el traductor Gemini sin registro de motivo → `lexicon_fallback` dejó `"descompresion"` y `"superior"` en español → `0` hits estrictos → la relajación destruyó `"subacromial"` dejando `exercise therapy pain` (`31 158` hits en PubMed) → **`0%` de relevancia en Top-5** (ningún estudio sobre síndrome subacromial).
- **Fase 6 (resolución verificada en búsqueda y fallback):**
  - **Traducción en vivo:** `gemini_success` (`gemini-3.1-flash-lite`), `englishQuery`: `therapeutic exercise versus surgical subacromial decompression for subacromial pain syndrome`, MeSH: `Exercise Therapy`, `Decompression, Surgical`, `Shoulder Impingement Syndrome`. `0` fugas en español (`isValidEnglishQuery: true`), sin necesidad de relajación (`relaxedFallbackApplied: false`).
  - **Fallback ante fallo de Gemini (verificado en test unitario):** En `lib/__tests__/phase6-module-a-search.test.ts` se comprobó que, incluso sin clave API o ante fallo HTTP 429 de Gemini, el nuevo léxico + validador lingüístico + reparador controlado generan consultas limpias con `Shoulder Impingement Syndrome`, `Exercise Therapy` y `Decompression, Surgical` sin términos en español ni degradación a búsqueda genérica.
  - **Recuperación en vivo:** `29` estudios únicos deduplicados (`6` duplicados por DOI); **`100%` Top-5 y `100%` Top-10**; `9/10` en Top-10 son guías/RS/ECAs. Los 5 primeros recuperados son los ensayos pivotales **FIMPACT** (seguimientos a 2, 5 y 10 años en *BMJ*, *Br J Sports Med* y *BMC Musculoskelet Disord*) y el metaanálisis de *Br J Sports Med* 2020 (`pmid:30647053`).
  - **Síntesis y afirmaciones:** 4 afirmaciones trazables (`C1`–`C4`) vinculadas a los ECAs y revisiones sistemáticas de descompresión subacromial vs. cirugía placebo y ejercicio terapéutico.
- **Limitaciones que SÍ persisten en Q05:**
  1. **Sin texto completo integrado en la corrida:** De 5 intentos OA en Top-5 de Q05, `4` devolvieron `retrieval_failed` (p. ej. `PMC6052435` devolvió `HTTP 503` en Europe PMC `/fullTextXML`) y `1` fue `not_accessible`. Por tanto, la síntesis de Q05 siguió en modalidad `abstract_only`.
  2. **Detalle sutil detectado al auditar la narrativa:** En el bloque `statistical_vs_clinical_relevance` de Q05, el modelo mencionó *"MID o MCID establecida habitualmente en 15 puntos en la escala VAS"*. Aunque `auditStatisticalGrounding` audita actualmente las afirmaciones (`claims`), no aplica todavía sobre los 4 bloques narrativos de `clinical_synthesis`; conviene extender el guardrail estadístico también a esos 4 bloques en Fase 7 y verificar ese umbral en la revisión humana.

---

## 5. Análisis de recuperación de texto completo Open Access

- **Métrica real en el benchmark de 20 preguntas (`100` intentos Top-5):**
  - `63 / 100` (`63%`): **`not_accessible`** (57 sin PMCID OA en Europe PMC, 5 con PMCID sin confirmación `isOpenAccess=Y`, 1 sin identificadores).
  - `36 / 100` (`36%`): **`retrieval_failed`** por errores externos del endpoint Europe PMC `/fullTextXML` durante la ejecución secuencial en lote (`23` timeouts > 10 s, `8` `HTTP 500`, `5` `HTTP 503`).
  - `1 / 100` (`1%` total; `2.7%` de los 37 registros con PMCID OA): **`full_text_open`** verificado con éxito en **Q12** (`pmid:42930130` / `PMC13702262`, DOI `10.3390/bios16100583`, `identityVerified: true`, `titleSimilarity: 1.0`, `35` secciones y `5` tablas).
- **Prueba de extremo a extremo verificada en Q12:** El texto completo recuperado se inyectó mediante `selectRelevantFullTextForSynthesis`, se reflejó en `metadata.fullTextCount = 1` y el claim `C2` se vinculó a `sourceLocation: 'full_text'`, `sourceSections: ['3.2.2. Secondary Outcomes Findings']` y fragmento literal verificado (`evidenceExcerpt: "The group-by-time interaction was not statistically significant for VAS (F = 0.2..."`).
- **Conclusión honesta:** El mecanismo de verificación JATS, extracción selectiva y trazabilidad de secciones/fragmentos **funciona técnicamente** cuando el XML llega, pero depender de un único endpoint (`/fullTextXML` de Europe PMC con timeout de 10 s sin fallback a NCBI PMC `efetch db=pmc` ni caché persistente) produce una tasa efectiva demasiado baja (`1/37` candidatos OA) bajo carga.

---

## 6. Estado de pruebas técnicas y E2E autenticado

- **`npx.cmd tsc --noEmit`:** PASS (`EXIT_TSC=0`)
- **`npm.cmd run lint`:** PASS (`EXIT_LINT=0`)
- **`npm.cmd test`:** PASS (`12` archivos de tests aprobados, `2` suites live omitidas por diseño sin `RUN_LIVE_BENCHMARK=1`; `53` tests aprobados, `2` omitidos)
- **`npm.cmd run build`:** PASS (`EXIT_BUILD=0`, 0 warnings)
- **RPC PostgreSQL `public.consume_api_rate_limit`:** Verificada en vivo mediante `execute_sql` en Supabase (`limit=2`: llamadas 1–2 permitidas, llamada 3 bloqueada) y auditada con `get_advisors` (`0` alertas de seguridad en funciones/tablas nuevas).
- **E2E autenticado con cuenta verificada:** **Bloqueado por configuración externa.** En el proyecto Supabase `slscrdytmmzyicfvdbgz`, `signUp` exige confirmación por correo (`SIGNUP_HAS_SESSION: false`) y no se configuró `SUPABASE_SERVICE_ROLE_KEY` en `.env.local` (por decisión explícita en esta fase). El acceso no autenticado (`401`) y el aislamiento entre usuarios (`403 SEARCH_SESSION_FORBIDDEN`) están verificados por tests automatizados de integración en `phase6-module-e-security.test.ts` y `phase6-module-c-validation.test.ts`.

---

## 7. Clasificación oficial de objetivos de la Fase 6

| Objetivo / Módulo | Estado | Justificación basada en evidencia |
| :--- | :--- | :--- |
| **Módulo A — Query Repair, validación lingüística y Q05** | **Completado y verificado** | Implementado, probado con 8 tests unitarios (incluido fallback sin Gemini) y verificado en vivo en las 20 preguntas (`0/20` fallos de traducción, Q05 `0% → 100%` Top-5/Top-10, 3 reparaciones exitosas). |
| **Módulo B — Recuperación y uso de texto completo OA** | **Parcialmente completado** | Código, verificación JATS, tablas, ficha de 14 campos y extracción selectiva implementados y verificados en tests (6/6) y en vivo en Q12 (`PMC13702262`); sin embargo, la tasa real en el benchmark fue de `1/20` preguntas por errores `500/503`/timeout del endpoint externo de Europe PMC. |
| **Módulo C — Panel de validación clínica humana** | **Implementado, pero no verificado** *(en su uso clínico humano sobre las 20 preguntas)* | Migración `0004` aplicada con RLS, endpoints autenticados `/api/validation/{cases,reviews}` y panel `/validation` verificados en compilación y tests (3/3), pero las 20 preguntas siguen pendientes de ser evaluadas manualmente por revisores fisioterapeutas. |
| **Módulo D — Trazabilidad de claims y control estadístico** | **Completado y verificado** | `indirect_evidence`, `insufficient_evidence`, `source_sections`, `evidence_excerpt`, `auditStatisticalGrounding` y `verifyClaimStudyOverlap` verificados en tests (4/4), migración `0005` aplicada y demostrados en vivo (`Q12` cita literal de sección; `Q17` detección de `p < 0.05` no verificado). *(Mejora futura: extender guardrail estadístico a los 4 bloques narrativos).* |
| **Módulo E — Infraestructura multi-instancia, RLS y RPC atómica** | **Parcialmente completado / Bloqueado por configuración externa** | Aislamiento de `searchId` (`403`), validación UUID, manejo de errores `PATCH` y RPC `consume_api_rate_limit` implementados y verificados (4/4 tests + prueba SQL directa), pero la ejecución en vivo de `supabase_rpc` desde Node y el E2E autenticado completo siguen **bloqueados por configuración externa** (falta `SUPABASE_SERVICE_ROLE_KEY` en `.env.local` y cuenta de prueba con email confirmado). |
| **Módulo F — Benchmark comparativo de 20 preguntas** | **Completado y verificado** | Las 20 preguntas originales ejecutadas íntegramente (`phase6-validation-report.json`), baseline Fase 5 intacto y comparativa documentada honestamente sin ocultar fallos. |

---

## 8. Limitaciones pendientes y riesgos para una beta cerrada

### Limitaciones pendientes
1. **Baja tasa efectiva de texto completo OA en lote (`1/20` preguntas):** Europe PMC `/fullTextXML` devolvió `500/503`/timeout en `36` de `37` artículos con PMCID OA disponibles durante el benchmark.
2. **Evaluación clínica humana aún pendiente:** Ninguna de las 20 preguntas ha recibido aún dictamen humano firmado en `/validation`; la herramienta no puede declararse clínicamente validada.
3. **Dependencia temporal de `memory_fallback` en rate limiting y sesiones anónimas** mientras no se configure `SUPABASE_SERVICE_ROLE_KEY` en el servidor productivo.
4. **OpenAlex `HTTP 429` esporádico (`2/20`):** Sin caché ni reintento con *backoff*, ráfagas de búsquedas pueden omitir OpenAlex puntualmente.
5. **Control estadístico limitado a `claims`:** Los 4 bloques narrativos de `clinical_synthesis` aún no pasan por `auditStatisticalGrounding` (detectado en la mención de MCID=15 en el bloque narrativo de Q05).

### Riesgos para una beta cerrada
- **Riesgo de latencia percibida (`17.8 s` de media, picos de `31 s`):** Intentar descargar 5 XMLs en `/api/synthesize` con timeout de 8–10 s puede hacer lenta la generación de síntesis si Europe PMC está degradado.
- **Riesgo de cuota Gemini si se abre sin `REQUIRE_AUTH_FOR_SYNTHESIS=true` ni `SUPABASE_SERVICE_ROLE_KEY`** en un despliegue multi-instancia (serverless).
- **Riesgo de sobreconfianza clínica** si los usuarios beta omiten el aviso de `abstract_only` o confunden el panel automático con revisión metodológica RoB 2 / AMSTAR 2 / GRADE.

---

## 9. Recomendaciones priorizadas para la Fase 7

1. **Resiliencia y caché de texto completo Open Access (Prioridad 1):**
   - Añadir fallback legal a **NCBI E-utilities `efetch?db=pmc&id=<PMCID>&retmode=xml`** (y/o Unpaywall/PMC OA) cuando Europe PMC `/fullTextXML` devuelva `500`, `503` o timeout.
   - Reducir concurrencia por petición (p. ej. 2 en paralelo con reintento corto y caché en tabla Supabase `cached_open_access_fulltexts` por `pmcid`) para bajar la latencia media de `7.1 s` a `< 2 s` y elevar la tasa real de `full_text_open`.
2. **Completar configuración productiva y E2E verificado (Prioridad 2):**
   - Configurar `SUPABASE_SERVICE_ROLE_KEY` y `REQUIRE_AUTH_FOR_SYNTHESIS=true` en el entorno de despliegue (nunca `NEXT_PUBLIC_`).
   - Ejecutar la prueba E2E con dos cuentas verificadas reales (registro/login, búsqueda, texto completo, síntesis, guardado, reapertura, edición, borrado, revisión en `/validation` y prueba cruzada de aislamiento `403`/`404`).
3. **Ejecutar la revisión clínica humana real sobre las 20 preguntas en `/validation` (Prioridad 3):**
   - Evaluar al menos las 20 preguntas con 1–2 fisioterapeutas investigadores usando la rúbrica de 6 dimensiones y las 11 etiquetas de error para medir la precisión clínica real y detectar patrones de error.
4. **Extender guardrails estadísticos y backoff de OpenAlex (Prioridad 4):**
   - Aplicar `auditStatisticalGrounding` también a los 4 bloques de `clinical_synthesis` (bloqueando MCID no presentes en texto como el observado en Q05).
   - Añadir *backoff* exponencial ligero (1 reintento) o clave API/mailto dedicado para mitigar los `HTTP 429` puntuales de OpenAlex.
