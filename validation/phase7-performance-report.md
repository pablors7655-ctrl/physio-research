# PhysioResearch — Fase 7 (Módulo I): Informe de Rendimiento y Optimización de Recuperación Open Access

- **Fecha de evaluación:** 2026-12-18
- **Objetivo:** Reducir la latencia de recuperación de texto completo Open Access (`19.08 s` de media en Fase 6.1) **sin perder cobertura** ni relajar la **verificación documental JATS** (`verifyJatsDocumentIdentity`).
- **Metodología de medición:** Comparativa directa sobre el conjunto de las **20 preguntas clínicas (`Q01`–`Q20`)** de [`validation/phase6_1-validation-report.json`](./phase6_1-validation-report.json) ejecutando [`enrichTopStudiesWithOpenAccessFullText`](../lib/retrieval/full-text.ts) en vivo contra Europe PMC REST y NCBI PMC E-utilities (`efetch.fcgi`), con caché limpia al inicio de la serie y sin `NCBI_API_KEY` (mismas condiciones de red que Fase 6.1).

---

## 1. Comparativa Antes vs. Después (Fase 6.1 → Fase 7 Módulo I)

| Métrica de Recuperación OA (20 preguntas en vivo) | Fase 6.1 (Antes) | Fase 7 Módulo I (Después) | Variación |
|---|---:|---:|---|
| **Latencia media (`avg`) por pregunta** | **19,084 ms (19.08 s)** | **3,011 ms (3.01 s)** | **-84.2% (6.3× más rápido)** |
| **Mediana (`p50`) por pregunta** | **6,004 ms (6.00 s)** | **2,856 ms (2.86 s)** | **-52.4%** |
| **Percentil 95 (`p95`) por pregunta** | **68,643 ms (68.64 s)** | **5,109 ms (5.11 s)** | **-92.6% (13.4× más rápido)** |
| **Latencia mínima / máxima** | `1,098 ms` / `74,772 ms` | `320 ms` / `7,511 ms` | Pico máximo reducido **-90.0%** |
| **Preguntas con texto completo abierto verificado** | **20 / 20 (100%)** | **20 / 20 (100%)** | **Mantenida (100%)** |
| **Documentos `full_text_open` recuperados** | `74 / 79` OA (`93.7%`) | `70 / 74` OA (`94.6%`) *(4 sin señal OA previa)* | Tasa de éxito sobre OA accesibles **+0.9 pp** |
| **Documentos `full_text_open` coincidentes en set de síntesis** | `65` *(de 100 intentos)* | `62` *(de 96 intentos; `70` totales recuperados)* | Cobertura equivalente preservada |
| **Recuperados vía Europe PMC (`/fullTextXML`)** | `3` | `0` *(Europe PMC devolvió HTTP 500 en Q01)* | — |
| **Recuperados vía fallback legal NCBI PMC (`efetch`)** | `71` | `70` | Fallback rápido (`~213–605 ms` por XML) |
| **Omissiones rápidas por Circuit Breaker (`circuit_open`)** | `0` *(154 intentos XML; 45 timeouts + 106 HTTP 503)* | **`70` bypasses** *(solo 2 intentos XML fallidos al inicio)* | **152 peticiones XML lentas/fallidas evitadas** |
| **Fallos transitorios (`retrieval_failed`)** | `5` | **`4`** | **-1 fallo transitorio** |
| **Confirmados inaccesibles (`not_accessible`)** | `21` | `22` | Detección determinista preservada |
| **Aciertos de caché por PMCID (`cacheHit`)** | `1` *(Q17 `PMC8910692`)* | `1` *(Q17 `PMC8910692`, `0 ms`)* | Reutilización verificada con identidad JATS |
| **Omitidos por presupuesto máximo (`skippedByBudget`)** | N/A | `0` *(todas terminaron bajo 10 s)* | Presupuesto de `10,000 ms` respetado sin cortes |

> **Nota transparente de muestreo:** En la serie de Fase 6.1 se evaluaron `100` candidatos (`79` con PMCID OA confirmado + `21` no accesibles); en la re-ejecución sobre los metadatos reconstruidos del informe de Fase 6.1 se intentaron `96` candidatos Tier 1/2 (`4` registros sin PMCID ni señal OA explícita en el resumen quedaron fuera de Tier 1/2 al mantener `maxUnflaggedResolution = 0`, no por pérdida del recuperador). Todas las identidades JATS (`PMCID`, `PMID`, `DOI` y similitud de título) siguieron verificándose estrictamente.

---

## 2. Desglose por Pregunta (`Q01`–`Q20`)

| Pregunta | Antes (Fase 6.1) | Después (Fase 7 I) | Mejora latencia | Recuperados `full_text_open` (Después) | Bypasses Circuit Breaker | Fallos |
|---|---:|---:|---:|---:|---:|---:|
| Q01 | 15,350 ms | 7,511 ms *(abre CB)* | -51.1% | 5 / 5 | 2 | 0 |
| Q02 | 2,135 ms | 2,883 ms | +35.0% | 3 / 5 *(2 not_acc)* | 3 | 0 |
| Q03 | 1,100 ms | 320 ms | -70.9% | 2 / 5 *(3 not_acc)* | 2 | 0 |
| Q04 | 25,997 ms | 2,485 ms | -90.4% | 1 / 3 *(2 not_acc)* | 1 | 0 |
| **Q05** | **38,784 ms** | **2,863 ms** | **-92.6%** | **5 / 5** | 5 | 0 |
| Q06 | 1,098 ms | 2,756 ms | +151.0% | 2 / 5 *(3 not_acc)* | 2 | 0 |
| Q07 | 2,840 ms | 2,967 ms | +4.5% | 5 / 5 | 5 | 0 |
| Q08 | 2,195 ms | 2,824 ms | +28.7% | 4 / 5 *(1 not_acc)* | 4 | 0 |
| Q09 | 2,765 ms | 2,624 ms | -5.1% | 5 / 5 | 5 | 0 |
| **Q10** | **49,951 ms** | **2,848 ms** | **-94.3%** | 2 / 5 *(2 not_acc)* | 3 | 1 |
| **Q11** | **74,772 ms** | **2,890 ms** | **-96.1%** | 3 / 5 | 5 | 2 |
| Q12 | 14,670 ms | 5,102 ms | -65.2% | 4 / 5 *(1 not_acc)* | 4 | 0 |
| Q13 | 7,957 ms | 409 ms | -94.9% | 2 / 4 *(2 not_acc)* | 2 | 0 |
| Q14 | 3,056 ms | 2,728 ms | -10.7% | 3 / 5 *(2 not_acc)* | 3 | 0 |
| Q15 | 4,050 ms | 5,109 ms | +26.1% | 3 / 5 *(1 not_acc)* | 4 | 1 |
| Q16 | 2,314 ms | 2,977 ms | +28.7% | 4 / 5 *(1 not_acc)* | 4 | 0 |
| Q17 | 11,952 ms | 2,607 ms | -78.2% | 4 / 4 *(1 cacheHit)* | 3 | 0 |
| **Q18** | **49,788 ms** | **2,947 ms** | **-94.1%** | 4 / 5 *(1 not_acc)* | 4 | 0 |
| **Q19** | **68,643 ms** | **2,482 ms** | **-96.4%** | **5 / 5** | 5 | 0 |
| Q20 | 2,259 ms | 2,887 ms | +27.8% | 4 / 5 *(1 not_acc)* | 4 | 0 |

---

## 3. Optimizaciones Implementadas y Decisiones Técnicas

1. **Timeout adaptativo + fail-fast en `europe_pmc_xml` ([`lib/retrieval/full-text.ts`](../lib/retrieval/full-text.ts)):**
   - Reducido el tope primario de `europe_pmc_xml` de `12,000 ms` (`×2` intentos = `24 s` por estudio) a **`4,000 ms`** con circuito sano y **`2,500 ms`** tras el primer fallo o en estado `half_open`.
   - Activado `failFastOnTimeoutOr5xx: true` en `europe_pmc_xml` para saltar de inmediato a NCBI PMC tras timeout o `HTTP >= 500` sin malgastar un segundo intento lento en Europe PMC (conservando el reintento con `Retry-After` únicamente ante `HTTP 429`).
2. **Circuit breaker temporal en Europe PMC XML ([`lib/retrieval/full-text-cache.ts`](../lib/retrieval/full-text-cache.ts)):**
   - Umbral de **`2` fallos transitorios consecutivos** (`timeout`, `5xx`, error de red) con ventana de enfriamiento de **`120 s`** (`state: 'open'`) antes de probar recuperación en `half_open`.
   - En vivo eliminó los **45 timeouts de 10–12 s** que penalizaban el `p95` (`68.64 s → 5.11 s`).
3. **Reutilización temprana de caché por PMCID y deduplicación in-flight ([`lib/retrieval/full-text.ts`](../lib/retrieval/full-text.ts)):**
   - Si el estudio ya aporta un `PMCID` presente en caché verificada (`full_text_open`, `full_text_partial` o `not_accessible`), se reutiliza **antes** de consultar metadatos REST en Europe PMC (conservando `verifyJatsDocumentIdentity`).
   - Añadido `inFlightXmlByPmcid` para deduplicar peticiones concurrentes sobre el mismo PMCID, manteniendo la verificación de identidad independiente para cada estudio solicitante.
4. **Concurrencia controlada y presupuesto máximo por pregunta ([`app/api/synthesize/route.ts`](../app/api/synthesize/route.ts), [`lib/retrieval/full-text.ts`](../lib/retrieval/full-text.ts)):**
   - Ajustado en `/api/synthesize` a `concurrency: 3`, `timeoutMs: 4500`, `maxTotalBudgetMs: 10000`.
   - Si se agota `maxTotalBudgetMs`, los candidatos restantes se omiten limpiamente (`skippedByBudget`) sin bloquear la síntesis clínica.
   - Se mantuvo `concurrency = 3` (y no mayor) para respetar el límite público de NCBI E-utilities sin `NCBI_API_KEY` (`3 req/s`), evitando picos de `HTTP 429`.
5. **Logs estructurados de decisión (`FullTextDecisionLog`):**
   - Cada decisión (`cache_hit`, `inflight_dedup`, `europe_pmc_primary`, `circuit_breaker_opened`, `circuit_breaker_bypass`, `ncbi_fallback`, `skipped_no_oa_signal`, `skipped_budget_exceeded`, `not_accessible`, `failed`) queda registrada en `decisionLogs` y emitida en logs estructurados de servidor (`[PhysioResearch][RetrievalOA]`).
