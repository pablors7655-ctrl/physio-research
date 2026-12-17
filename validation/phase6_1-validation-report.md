# PhysioResearch — Informe Comparativo Fase 6.1 (Módulos A–F)

> **Aviso de rigor científico:** Los indicadores automáticos de este informe (relevancia léxica, tasa de recuperación XML, latencia y auditoría estadística por reglas) **no sustituyen la validación clínica humana** ni demuestran precisión clínica definitiva. La relevancia léxica mide presencia de palabras clave esperadas en títulos/abstracts, no validez metodológica ni pertinencia clínica real.

---

## 1. Búsqueda Científica — Comparativa Fase 5 vs. Fase 6 vs. Fase 6.1

Las **20 preguntas clínicas originales** ([benchmark-questions.ts](../lib/validation/benchmark-questions.ts)) se ejecutaron íntegramente sin modificar su texto, orden ni criterios de evaluación, conservando intactos los baselines de Fase 5 ([phase5-validation-report.json](./phase5-validation-report.json)) y Fase 6 ([phase6-validation-report.json](./phase6-validation-report.json)).

| Métrica de Búsqueda y Síntesis | Fase 5 (Baseline) | Fase 6 | Fase 6.1 |
|---|---:|---:|---:|
| Preguntas evaluadas | 20 | 20 | **20** |
| Síntesis completadas sin error | 20 / 20 (100%) | 20 / 20 (100%) | **20 / 20 (100%)** |
| Media de estudios únicos deduplicados | 29 | 26 | **27** |
| Relevancia léxica media Top-5 *(no es precisión clínica)* | 91% (Q05 = 0%) | 94% (Q05 = 100%) | **95% (Q05 = 100%)** |
| Relevancia léxica media Top-10 *(no es precisión clínica)* | N/D | 95% | **96%** |
| Fallos de traducción clínica Gemini | 1 (Q05) | 0 | **0** |
| Consultas con reparación controlada aplicada | N/D | 3 | **3** |
| Fallos por proveedor en búsqueda (`PubMed` / `Europe PMC` / `OpenAlex`) | `0 / 0 / —` | `0 / 0 / 2` (HTTP 429) | **`0 / 0 / 0` (60/60 OK)** |
| Errores HTTP 429 en búsqueda científica | 0 | 2 (OpenAlex Q04, Q06) | **0** |
| Latencia media búsqueda / texto completo / síntesis / total | — | — / ~7.1s / — | **2.41 s / 19.08 s / 4.97 s / 26.47 s** |

### Distribución agregada de tipos de estudio en el Top-10 (20 preguntas = 200 estudios Top-10)
- **Revisiones sistemáticas / meta-análisis (`systematic_review`):** 84 (42.0%)
- **Ensayos clínicos aleatorizados (`randomized_controlled_trial`):** 72 (36.0%)
- **Ensayos clínicos no especificados como ECA (`clinical_trial`):** 10 (5.0%)
- **Guías clínicas (`clinical_guideline`):** 4 (2.0%)
- **Estudios observacionales (`observational`):** 3 (1.5%)
- **No clasificados por metadatos (`unknown`):** 27 (13.5%)

---

## 2. Recuperación de Texto Completo Open Access (Módulo B)

La Fase 6 dejó un cuello de botella crítico: solo **1 de 37** intentos con PMCID Open Access (`2.7%`, únicamente en `Q12`) logró descargarse en Europe PMC por timeouts (>10s) y errores HTTP `500`/`503`, obligando a que 19 de las 20 síntesis operaran solo con abstracts (`abstract_only`).

En la Fase 6.1 se separó estrictamente la mera detección OA de la recuperación XML JATS real verificada con `verifyJatsDocumentIdentity`:

| Indicador de Texto Completo OA | Fase 6 | Fase 6.1 |
|---|---:|---:|
| Estudios con señal/PMCID detectada en resultados | — | 157 PMCID en total |
| Peticiones innecesarias evitadas (estudios sin señal OA ni PMCID) | 0 | **250 omitidos** |
| Documentos evaluados/intentados (`attempted`) | 100 | **100** |
| Candidatos con PMCID OA confirmado intentados | 37 | **79** *(95 PMCIDs únicos totales incluyendo 21 confirmados `not_accessible`)* |
| **Recuperados `full_text_open` (total intentos OA)** | **1 / 37 (2.7%)** | **74 / 79 (93.7%)** *(73/95 PMCIDs únicos = 77%)* |
| Recuperados vía **Europe PMC** (`/fullTextXML`) | 1 | **3** |
| Recuperados vía **fallback legal NCBI PMC E-utilities** (`efetch`) | 0 | **71** |
| Recuperaciones parciales (`full_text_partial`, NO promocionadas) | 0 | **0** |
| Documentos confirmados no accesibles (`not_accessible`) | 63 | **21** |
| Errores transitorios (`retrieval_failed`: timeout / HTTP 503 / 429 en HTTP) | 36 | **5** *(3 timeouts, 1 HTTP 503, 1 fallo Europe PMC/fallback)* |
| Aciertos de caché por PMCID (`cacheHit`) | 0 | **1** *(Q17, caché en proceso limpiado al inicio)* |
| **Documentos `full_text_open` integrados realmente en síntesis** | **1** | **65** |
| **Preguntas sintetizadas con texto completo verificado** | **1 / 20 (5%)** | **20 / 20 (100%)** |
| Preguntas sintetizadas exclusivamente con abstract | 19 / 20 (95%) | **0 / 20 (0%)** |

> **Observación técnica de latencia:** Aunque el fallback legal a NCBI PMC E-utilities rescató **71 documentos en ~300–450 ms** por documento, la latencia media del paso de texto completo subió a `19.08 s` porque Europe PMC agotó dos intentos de `12 s` antes de activar el fallback en varios artículos. Optimizar el *timeout* primario de Europe PMC XML o aplicar *circuit-breaker* tras timeouts consecutivos queda como mejora recomendada para la Fase 7.

---

## 3. Auditoría Estadística y Trazabilidad (Módulo D)

- **Claims estructurados (`claims`):**
  - Se generaron afirmaciones vinculadas al conjunto elegible en el 100% de las preguntas (`0` referencias fuera de búsqueda, `0` degradaciones por bajo solapamiento temático, `0` claims con cifras estadísticas no verificables en `Phase 6.1`).
- **Bloques narrativos de `clinical_synthesis`:**
  - La extensión de `auditStatisticalGrounding` a los 4 bloques narrativos detectó y neutralizó/anotó **4 incidencias reales** en vivo donde el LLM introdujo cifras o atribuciones de escala sin respaldo literal en los estudios citados:
    - **Q01, Q02, Q10 (`statistical_vs_clinical_relevance`):** neutralización de menciones genéricas a `p < 0.05` no presentes literalmente en los estudios citados (`neutralized_quantitative_value`), conservando intactas otras cifras sí respaldadas en el mismo bloque (como `SMD -0.25` en Q02).
    - **Q10 y Q15:** detección de atribución de escalas (`VAS/EVA`, `PRTEE`) no localizadas literalmente en el subconjunto citado (`neutralized_quantitative_value` / `annotated_ungrounded`).

### Análisis expreso de Q05 (`MCID = 15 VAS`)
- **Pregunta Q05:** *«¿Es superior el ejercicio terapéutico a la descompresión subacromial quirúrgica en el síndrome de dolor subacromial?»*
- **Recuperación en Fase 6.1:** PubMed (`15`), Europe PMC (`10`) y OpenAlex (`10`) respondieron sin errores (`29` únicos, Top-5 `100%`, Top-10 `100%`).
- **Texto completo y `MCID = 15 VAS`:**
  1. En **Fase 6**, Europe PMC devolvió `HTTP 503` en los ensayos FIMPACT (`PMC6052435` BMJ 2018, `PMC7788208` BJSM 2021, etc.), por lo que la cifra `15 puntos en la escala VAS` **no estaba presente en el contexto abstract-only** y constituía conocimiento paramétrico sin auditar en narrativa.
  2. En **Fase 6.1**, el fallback NCBI PMC recuperó en **texto completo abierto verificable (`full_text_open`) los 5/5 estudios prioritarios de Q05**, incluyendo `pmid:30026230` (`PMC6052435`, 28 secciones) y `pmid:33020137` (`PMC7788208`), donde el texto completo sí declara literalmente: *"the mean difference between the groups did not exceed the pre-specified minimal clinically important difference of 15"* (`VAS`).
  3. Por ello, en la ejecución en vivo de Q05 con texto completo, el guardrail **conservó** `15 puntos en la escala VAS` porque **sí constaba literalmente en `[2]` y `[3]`** (`unverifiedNarrativeStatsCount = 0`).
  4. Adicionalmente, la prueba unitaria de regresión obligatoria en [phase6-module-d-synthesis.test.ts](../lib/__tests__/phase6-module-d-synthesis.test.ts) verifica que cuando `[1, 2, 3]` carecen de ese respaldo (incluso existiendo `"15 months"` como trampa numérica), el guardrail **elimina `15 puntos`**, registra `unverifiedNarrativeStatsCount = 2` y conserva tanto la explicación clínica como `MD = 3.2` y `p = 0.14`.

---

## 4. Desglose por Pregunta (Fase 5 → Fase 6 → Fase 6.1)

| ID | Top-5 (F5) | Top-5 (F6) | Top-5 (F6.1) | FT Recuperado F6 | FT Recuperado F6.1 (EPMC+NCBI) | FT en Síntesis F6.1 | Alertas Estad. Narrativa | Latencia Total F6.1 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Q01 | 100% | 100% | 100% | 0/5 | 5/5 (E0+N5) | 2 | 1 | 22.9 s |
| Q02 | 100% | 100% | 100% | 0/5 | 3/5 (E0+N3) | 3 | 1 | 10.2 s |
| Q03 | 100% | 80% | 100% | 0/5 | 2/5 (E0+N2) | 2 | 0 | 8.1 s |
| Q04 | 100% | 100% | 100% | 0/5 | 3/5 (E0+N3) | 2 | 0 | 33.1 s |
| **Q05** | **0%** | **100%** | **100%** | **0/5** | **5/5 (E0+N5)** | **5** | **0** | **46.5 s** |
| Q06 | 80% | 80% | 80% | 0/5 | 2/5 (E0+N2) | 2 | 0 | 8.6 s |
| Q07 | 100% | 100% | 100% | 0/5 | 5/5 (E0+N5) | 5 | 0 | 9.4 s |
| Q08 | 100% | 100% | 100% | 0/5 | 4/5 (E0+N4) | 3 | 0 | 9.6 s |
| Q09 | 100% | 100% | 100% | 0/5 | 5/5 (E0+N5) | 5 | 0 | 8.9 s |
| Q10 | 100% | 100% | 100% | 0/5 | 2/5 (E0+N2) | 1 | 1 | 57.5 s |
| Q11 | 100% | 100% | 100% | 0/5 | 3/5 (E0+N3) | 3 | 0 | 81.5 s |
| Q12 | 100% | 100% | 100% | 1/5 | 5/5 (E0+N5) | 3 | 0 | 21.6 s |
| Q13 | 100% | 100% | 100% | 0/5 | 2/5 (E0+N2) | 2 | 0 | 15.5 s |
| Q14 | 100% | 100% | 100% | 0/5 | 3/5 (E0+N3) | 3 | 0 | 12.4 s |
| Q15 | 80% | 80% | 80% | 0/5 | 3/5 (E0+N3) | 3 | 1 | 12.7 s |
| Q16 | 80% | 60% | 60% | 0/5 | 4/5 (E0+N4) | 4 | 0 | 9.6 s |
| Q17 | 100% | 100% | 100% | 0/5 | 5/5 (E3+N2) | 5 | 0 | 19.1 s |
| Q18 | 100% | 100% | 100% | 0/5 | 4/5 (E0+N4) | 3 | 0 | 56.3 s |
| Q19 | 80% | 80% | 80% | 0/5 | 5/5 (E0+N5) | 5 | 0 | 75.8 s |
| Q20 | 100% | 100% | 100% | 0/5 | 4/5 (E0+N4) | 4 | 0 | 10.1 s |

---

## 5. Estado de Validación Clínica Humana y de Infraestructura

### Validación Clínica Humana (`public.clinical_validation_reviews`)
- **Revisiones humanas reales guardadas en BD:** **`0`**
- **Casos revisados:** **`0 / 20`** (`0%`)
- **Casos pendientes de revisión humana:** **`20 / 20`**
- **Errores críticos registrados por humanos:** **N/D (pendiente de revisión humana)**
- **Puntuaciones humanas por dimensión:** **N/D (pendiente de revisión humana)**
- El panel operativo `/validation` ([human-validation-panel.tsx](../components/physio/human-validation-panel.tsx)) está implementado y probado con mocks/API/build, pero **la validación clínica real de las 20 respuestas permanece pendiente**.

### Infraestructura, Seguridad y E2E (Módulo E)
- **Variables presentes en `.env.local`:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`.
- **Variable ausente (bloqueo externo):** `SUPABASE_SERVICE_ROLE_KEY` (uso exclusivo en servidor; nunca expuesta en `NEXT_PUBLIC_*` ni en cliente).
- **RLS verificada en PostgreSQL (`slscrdytmmzyicfvdbgz`):** `rls_enabled = true` en las 7 tablas públicas (`research_sessions`, `session_studies`, `session_claims`, `ephemeral_search_sessions`, `profiles`, `clinical_validation_reviews` y `api_rate_limits` con política deny-all para clientes).
- **RPC `consume_api_rate_limit`:** verificada directamente en PostgreSQL (`SECURITY DEFINER`, `search_path = ""`, ejecución restringida a `service_role`; `call 1 = allowed`, `call 2 = allowed`, `call 3 = blocked`, fila temporal eliminada tras la prueba).
- **Modo activo en runtime local:** `rateLimitBackend = 'memory_fallback'` (`missing_service_role_key`) y `ephemeralSessionsBackend = 'supabase_authenticated_rls_plus_memory_fallback'` (avisos explícitos en consola y soporte estricto `REQUIRE_PERSISTENT_RATE_LIMIT=true` para producción).
- **Prueba E2E autenticada ([scripts/verify-authenticated-e2e.mjs](../scripts/verify-authenticated-e2e.mjs)):** preparada y ejecutable mediante `npm run test:e2e:auth`; actualmente **bloqueada** (`exit 2`) por falta de `SUPABASE_SERVICE_ROLE_KEY` y de dos cuentas de prueba con correo confirmado en Supabase Auth.

---

## 6. Interpretación Honesta: Qué Queda Demostrado vs. Qué No

1. **Mejoras técnicas demostradas:**
   - Resiliencia de OpenAlex (`0` errores `429`/red en las 20 consultas reales frente a `2` en Fase 6).
   - Resiliencia de recuperación XML JATS con fallback legal NCBI PMC y caché por PMCID (`74/79` intentos OA exitosos = `93.7%`, frente a `1/37` = `2.7%` en Fase 6; `250` consultas cerradas innecesarias evitadas).
   - Cierre de brecha en auditoría estadística sobre bloques narrativos (`auditStatisticalGrounding` extendido a los 4 bloques de `clinical_synthesis`, detectando `4` imprecisiones en vivo y protegiendo la regresión `MCID = 15 VAS`).
   - Transparencia total de infraestructura (`memory_fallback` vs `supabase_rpc`) y aislamiento RLS + `searchId` verificados.
2. **Mejoras de recuperación bibliográfica y trazabilidad:**
   - El **100% de las preguntas (20/20)** integraron secciones reales de texto completo abierto en la síntesis (`65` documentos frente a `1` en Fase 6), manteniendo explícito el origen (`europe_pmc`, `ncbi_pmc`, `abstract_only`).
   - La relevancia léxica Top-5 alcanzó `95%` (y Top-10 `96%`), con `Q05` en `100%` en Top-5 y Top-10 y los 4 ensayos pivotales FIMPACT recuperados en texto completo.
3. **Lo que TODAVÍA NO está demostrado:**
   - **Precisión clínica ni validez médica de las síntesis:** existen `0` revisiones humanas guardadas en `clinical_validation_reviews`; hasta que fisioterapeutas/metodólogos evalúen los 20 casos en `/validation`, no puede declararse validez clínica.
   - **Comportamiento multi-instancia en vivo ni E2E autenticado con correo verificado:** bloqueados por ausencia de `SUPABASE_SERVICE_ROLE_KEY` y cuentas E2E confirmadas en `.env.local`.
   - **Casos con cobertura léxica parcial persistente (`Q16` 60% Top-5, `Q19` 60% Top-10) y latencia de fallback XML (`19.08 s` media):** requieren ajuste en Fase 7 (timeout adaptativo / *circuit-breaker* para Europe PMC XML y refinamiento de ranking/queries para `Q16`/`Q19`).
