# PhysioResearch — Fase 7 (Módulo G): Plantilla de Auditoría Clínica Humana (`/validation`)

- **Benchmark auditado:** `phase6_1` ([`validation/phase6_1-validation-report.json`](./phase6_1-validation-report.json))
- **Estado inicial de auditoría en base de datos:** **`0 / 20` revisados (`20` en `pending_human_review`, `0` en `in_progress`, `0%` completado)**
- **Principio rector:** Ninguna comprobación estructural automática (cobertura léxica, integridad referencial o *Statistical Grounding*) certifica validez clínica ni sustituye el juicio independiente de un fisioterapeuta o metodólogo. Está prohibido generar evaluaciones clínicas simuladas con IA.

---

## 1. Protocolo de evaluación en `/validation`

1. **Acceso autenticado obligatorio:** Cada revisor inicia sesión con su cuenta verificada en Supabase. Las filas en `clinical_validation_reviews` quedan aisladas por `reviewer_id` mediante políticas RLS (`auth.uid() = reviewer_id`) y conservan historial de cambios (`revision_history`).
2. **Inspección completa por caso (`Q01`–`Q20`) antes de puntuar:**
   - **Pregunta clínica original** y área temática.
   - **Estrategia de búsqueda** (`englishQuery`, `meshTerms`, reparación/relajación y respuesta de fuentes PubMed / Europe PMC / OpenAlex).
   - **Limitaciones identificadas** (`detectedLimitations`).
   - **Estado de recuperación Open Access (JATS):** candidatos OA, recuperaciones vía Europe PMC vs. fallback NCBI PMC, caché, no accesibles, fallos transitorios e integración en la síntesis (`full_text_open` vs. `abstract_only`).
   - **Alertas de Statistical Grounding (`guardrailAudit`):** advertencias de cifras estadísticas no verificadas en claims o bloques narrativos (especial atención en `Q01`, `Q02`, `Q10` y `Q15`).
   - **Síntesis clínica generada (4 bloques narrativos):** *Qué sabemos*, *Qué no sabemos / lagunas*, *Resultados contradictorios* y *Significación estadística vs. relevancia clínica*.
   - **Afirmaciones trazables (`claimReferences`)** y vinculación interactiva con **Estudios utilizados en la síntesis** y **Estudios recuperados Top-10**.
3. **Rúbrica clínica de 6 dimensiones (escala `0/1/2`):**
   - `2` (**Adecuada**): Cumple fielmente el criterio clínico y metodológico sin desviaciones relevantes.
   - `1` (**Parcialmente adecuada**): Presenta matices, imprecisiones menores o lagunas que requieren cautela.
   - `0` (**Inadecuada**): Contiene errores graves, omisiones críticas o afirmaciones no respaldadas.
   - Dimensiones obligatorias:
     1. `pertinencia_clinica` — Pertinencia clínica (PICO de población, intervención y comparador).
     2. `exactitud_factual` — Exactitud factual frente a los resultados de los estudios.
     3. `fidelidad_estadistica` — Fidelidad estadística (efectos, IC, p-valores, MCID y escalas).
     4. `calidad_metodologica` — Calidad metodológica y limitaciones (sin simular puntuaciones RoB 2 / AMSTAR 2 / GRADE no verificadas).
     5. `trazabilidad` — Trazabilidad de las afirmaciones (`[N]` y `PMID`/`DOI`).
     6. `aplicabilidad_clinica` — Aplicabilidad clínica sin extrapolaciones indebidas.
4. **Registro de errores y severidad:**
   - Taxonomía disponible: `cita_inexistente`, `estudio_mal_identificado`, `interpretacion_incorrecta`, `error_estadistico`, `extrapolacion`, `confusion_asociacion_causalidad`, `recomendacion_sin_respaldo`, `evidencia_indirecta_como_directa`, `omision_limitaciones`, `aplicabilidad_clinica_incorrecta`, `confusion_estadistica_relevancia`, `confusion_abstract_texto_completo`, `estudio_irrelevante`, `otros`.
   - Severidad obligatoria por etiqueta: `low` (Baja), `moderate` (Moderada), `high` (Alta), `critical` (Crítica).
   - Cada error permite enlazar `claimId` (ej. `C1`), `studyId` (ej. `pmid:...`) y una `recommendation` concreta de corrección.
5. **Regla de estados del flujo:**
   - `pending_human_review` (*Pendiente*): caso sin evaluar o sin iniciar.
   - `in_progress` (*En revisión*): permite guardar borradores parciales y notas preliminares.
   - `reviewed` (*Revisado*, o sus variantes `approved` / `needs_corrections`): **exige obligatoriamente puntuar las 6 dimensiones (`0/1/2`)**; tanto la interfaz como la validación Zod en servidor bloquean el guardado si falta alguna dimensión.
6. **Exportaciones seguras (JSON / Markdown):**
   - Solo exportan revisiones efectivamente persistidas en Supabase (nunca borradores locales sin guardar).
   - Pseudonimizan al revisor (`revisor-<8 caracteres>`), omiten correos electrónicos (`reviewerEmail`), UUID completo e historial con emails, y no incluyen credenciales.

---

## 2. Inventario maestro de los 20 casos pendientes (`Q01`–`Q20`)

| ID | Área | Pregunta clínica original | Estudios síntesis / Claims | Recuperación OA (`phase6_1`) | Alertas Statistical Grounding | Limitaciones detectadas | Estado actual |
|---|---|---|---:|---|---|---:|---|
| `Q01` | Dolor lumbar | ¿Qué efectividad tiene el ejercicio de control motor frente al ejercicio general en el dolor lumbar crónico? | 15 / 4 | `5/5` abiertas (`2` integradas) | **1 alerta narrativa** (`statistical_vs_clinical_relevance`: `p < 0.05`) | 1 | `pending_human_review` |
| `Q02` | Dolor lumbar | ¿Es útil la manipulación vertebral en pacientes con lumbalgia aguda sin radiculopatía? | 15 / 4 | `3/5` abiertas (`3` integradas) | **1 alerta narrativa** (`statistical_vs_clinical_relevance`: `p < 0.05`) | 0 | `pending_human_review` |
| `Q03` | Dolor cervical | ¿Qué evidencia existe sobre el fortalecimiento cervical en la cervicalgia crónica inespecífica? | 11 / 4 | `2/5` abiertas (`2` integradas) | `0` | 0 | `pending_human_review` |
| `Q04` | Dolor cervical | ¿Es eficaz la movilización cervical combinada con ejercicio terapéutico en la radiculopatía cervical? | 15 / 4 | `3/5` abiertas (`2` integradas) | `0` | 0 | `pending_human_review` |
| `Q05` | Hombro y manguito rotador | ¿Es superior el ejercicio terapéutico a la descompresión subacromial quirúrgica en el síndrome de dolor subacromial? | 15 / 3 | `5/5` abiertas (`5` integradas) | `0` | 0 | `pending_human_review` |
| `Q06` | Hombro y manguito rotador | ¿Qué efectividad tiene el entrenamiento de carga progresiva en las roturas degenerativas del manguito rotador? | 15 / 4 | `2/5` abiertas (`2` integradas) | `0` | 0 | `pending_human_review` |
| `Q07` | Tendinopatías | ¿Es efectivo el ejercicio excéntrico frente a las ondas de choque en la tendinopatía rotuliana? | 15 / 3 | `5/5` abiertas (`5` integradas) | `0` | 0 | `pending_human_review` |
| `Q08` | Tendinopatías | Comparación entre ejercicio excéntrico y heavy slow resistance en tendinopatía aquílea | 15 / 4 | `4/5` abiertas (`3` integradas) | `0` | 0 | `pending_human_review` |
| `Q09` | Terapia manual | ¿Aporta beneficio añadir terapia manual al ejercicio terapéutico en la artrosis de rodilla? | 15 / 3 | `5/5` abiertas (`5` integradas) | `0` | 1 | `pending_human_review` |
| `Q10` | Terapia manual | Efectividad de la movilización articular con movimiento de Mulligan en la epicondilalgia lateral | 15 / 3 | `2/5` abiertas (`1` integrada; `1` fallo) | **1 alerta narrativa** (`p < 0.05`, `VAS/EVA`, `PRTEE`) | 0 | `pending_human_review` |
| `Q11` | Punción seca | puncion seca en infrespinoso | 15 / 4 | `3/5` abiertas (`3` integradas; `2` fallos) | `0` | 0 | `pending_human_review` |
| `Q12` | Punción seca | ¿Reduce el dolor a corto plazo la punción seca en puntos gatillo miofasciales del trapecio superior? | 15 / 3 | `5/5` abiertas (`3` integradas) | `0` | 1 | `pending_human_review` |
| `Q13` | Ejercicio terapéutico | ¿Es eficaz el entrenamiento de fuerza con restricción del flujo sanguíneo tras reconstrucción del LCA? | 15 / 3 | `2/5` abiertas (`2` integradas; `1` fallo) | `0` | 0 | `pending_human_review` |
| `Q14` | Ejercicio terapéutico | ¿Qué dosis o frecuencia de ejercicio terapéutico reduce el dolor en la artrosis de cadera? | 15 / 4 | `3/5` abiertas (`3` integradas) | `0` | 0 | `pending_human_review` |
| `Q15` | Dolor crónico | ¿Es efectivo el ejercicio aeróbico frente al entrenamiento de fuerza en la fibromialgia? | 15 / 4 | `3/5` abiertas (`3` integradas; `1` fallo) | **1 alerta narrativa** (`escala VAS/EVA no presente`) | 0 | `pending_human_review` |
| `Q16` | Dolor crónico | ¿Mejora la función física el ejercicio graduado en pacientes con dolor musculoesquelético crónico? | 15 / 3 | `4/5` abiertas (`4` integradas) | `0` | 0 | `pending_human_review` |
| `Q17` | Educación terapéutica | ¿Mejora los resultados clínicos combinar educación en neurociencia del dolor con ejercicio en lumbalgia crónica? | 15 / 4 | `5/5` abiertas (`5` integradas) | `0` | 0 | `pending_human_review` |
| `Q18` | Educación terapéutica | ¿Es efectiva la educación terapéutica del paciente para reducir la kinesiofobia en dolor cervical crónico? | 15 / 3 | `4/5` abiertas (`3` integradas) | `0` | 0 | `pending_human_review` |
| `Q19` | Rehabilitación musculoesquelética | ¿Previene nuevas lesiones el entrenamiento neuromuscular en la inestabilidad crónica de tobillo? | 15 / 3 | `5/5` abiertas (`5` integradas) | `0` | 0 | `pending_human_review` |
| `Q20` | Rehabilitación musculoesquelética | ¿Qué criterios objetivos y rehabilitación favorecen el retorno al deporte seguro tras reconstrucción del LCA? | 15 / 4 | `4/5` abiertas (`4` integradas) | `0` | 0 | `pending_human_review` |

---

## 3. Focos prioritarios recomendados para la revisión clínica

- **Casos con alerta de Statistical Grounding (`Q01`, `Q02`, `Q10`, `Q15`):** Verificar manualmente los textos fuente de las citas señaladas (`guardrailAudit.unverifiedNarrativeStatsFlags`) para confirmar si el sistema neutralizó correctamente cifras sin respaldo o si aún existe alguna inferencia cuantitativa o mención de escala injustificada en el bloque `statistical_vs_clinical_relevance`.
- **Casos con fallos transitorios OA en Fase 6.1 (`Q10`, `Q11`, `Q13`, `Q15`):** Comprobar si los estudios cuyo texto completo falló permanecieron marcados como `abstract_only` en la síntesis sin atribuirles datos de sección completa (`confusion_abstract_texto_completo`).
- **Casos con limitaciones estructurales detectadas (`Q01`, `Q09`, `Q12`) y consultas amplias/cortas (`Q11`, `Q16`, `Q19`):** Evaluar especificidad clínica de la población/intervención y presencia de estudios pivotales.

---

## 4. Ficha modelo de trabajo por caso (copiar para auditoría offline o contraste)

```markdown
### Caso [QXX] — [Pregunta clínica original]
- **Revisor (pseudónimo / código interno):** revisor-____
- **Fecha de evaluación:** YYYY-MM-DD
- **Estado:** [ ] pending_human_review  [ ] in_progress  [ ] reviewed (requiere 6/6 puntuadas)

#### Rúbrica clínica (0 = Inadecuada | 1 = Parcialmente adecuada | 2 = Adecuada)
1. **Pertinencia clínica:** [0 / 1 / 2] — Comentario:
2. **Exactitud factual:** [0 / 1 / 2] — Comentario:
3. **Fidelidad estadística:** [0 / 1 / 2] — Comentario:
4. **Calidad metodológica:** [0 / 1 / 2] — Comentario:
5. **Trazabilidad de las afirmaciones:** [0 / 1 / 2] — Comentario:
6. **Aplicabilidad clínica:** [0 / 1 / 2] — Comentario:

#### Errores detectados
- **[Severidad: low | moderate | high | critical] [Tipo de error]:** Descripción breve (Claim: `C?`, Estudio: `pmid:...`) → **Recomendación:**

#### Síntesis de auditoría
- **Observaciones generales:**
- **Recomendación general de corrección:**
```
