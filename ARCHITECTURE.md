# ARCHITECTURE.md — PhysioResearch

> Documento rector de arquitectura, rigor científico y desarrollo iterativo para **PhysioResearch**, un asistente de investigación clínica basado en evidencia diseñado para fisioterapeutas.

---

## 1. Propósito y Principios Rectores

**PhysioResearch** asiste a fisioterapeutas en la formulación de preguntas clínicas, la recuperación de literatura científica mediante fuentes abiertas legales y la elaboración de síntesis clínicas trazables.

Principios irrenunciables del sistema:
1. **Rigor sobre volumen:** Priorizar la síntesis clínica accionable y transparente frente a listas interminables de referencias.
2. **Trazabilidad verificable:** Cada afirmación clínica generada por IA debe vincularse explícitamente a los estudios recuperados y al alcance real de lectura (*metadatos*, *abstract* o *texto completo abierto*).
3. **Cero alucinaciones bibliográficas o metodológicas:** Está estrictamente prohibido inventar identificadores, autores, métricas, resultados o puntuaciones de calidad.
4. **Cumplimiento legal y ético:** Uso exclusivo de APIs científicas abiertas y legítimas, respetando sus términos de servicio, cuotas y licencias de contenido.
5. **Desacoplamiento modular:** Toda la lógica de dominio reside en `/lib` como módulos independientes en TypeScript puro, separados de la capa de presentación (App Router / React).

---

## 2. Stack Tecnológico

| Capa | Tecnología | Uso y Criterios |
| :--- | :--- | :--- |
| **Framework Web** | **Next.js (App Router)** | Renderizado híbrido (Server Components para cargas y Route Handlers / Server Actions para orquestación de búsqueda y síntesis). |
| **Lenguaje** | **TypeScript (strict)** | Contratos tipados estrictos entre búsqueda, recuperación, evaluación y síntesis; validación en tiempo de ejecución (p. ej. Zod) para respuestas externas e IA. |
| **Estilos y UI** | **Tailwind CSS + shadcn/ui** | Sistema de diseño accesible, legible y optimizado para lectura clínica prolongada (tablas comparativas, insignias de evidencia, paneles laterales de trazabilidad). |
| **Capa de IA** | **Vercel AI SDK + Google Gemini** | Orquestación de interpretación de consulta clínica y síntesis estructurada (`generateObject` / `streamObject` / `streamText` con esquemas estrictos y *grounding* exclusivo en los documentos recuperados). |
| **Base de Datos y Auth** | **Supabase (PostgreSQL + Auth)** | Reservado para fases posteriores (Fase 4): autenticación de clínicos, historial de consultas, auditorías de búsqueda y guardado de síntesis con Row Level Security (RLS). |

### Reglas de Uso del Stack
- **Validación en bordes:** Toda respuesta de APIs externas (PubMed, Europe PMC, OpenAlex) y toda salida estructurada de Gemini debe validarse antes de propagarse al cliente o almacenarse.
- **Claves en servidor:** Las llamadas a Gemini, API keys de NCBI (si se usan para mayor cuota) y claves privadas de Supabase se ejecutan únicamente en el servidor (`Route Handlers` / `Server Actions`), nunca expuestas al cliente.
- **Sin dependencias circulares:** Los componentes de UI (`app/`, `components/`) consumen contratos de `/lib`, nunca al revés.

---

## 3. Fuentes Científicas Legales y Gratuitas

**PhysioResearch** consulta exclusivamente APIs abiertas oficiales y gratuitas:

1. **PubMed E-utilities (NCBI)**
   - **Rol:** Fuente primaria biomédica, mapeo y consulta con términos **MeSH**, recuperación de `PMID`, metadatos bibliográficos y abstracts XML/JSON (`esearch`, `efetch`, `esummary`).
   - **Buenas prácticas:** Incluir parámetros identificativos (`tool`, `email` y opcionalmente `api_key`), respetar límites de peticiones por segundo y manejar reintentos con *backoff*.
2. **Europe PMC API**
   - **Rol:** Búsqueda complementaria, enlaces a texto completo abierto (PMC Open Access / manuscritos aceptados), detección de disponibilidad Open Access y recuperación de texto completo estructurado (JATS XML) cuando la licencia lo permita.
3. **OpenAlex API**
   - **Rol:** Grafo académico abierto para ampliar cobertura, normalización de `DOI`, metadatos de revistas/autores, conteo de citas contextual y localización de versiones abiertas legales (`open_access.oa_url`, repositorios institucionales).
   - **Buenas prácticas:** Usar *polite pool* mediante parámetro `mailto` o cabecera `User-Agent`.

### Prohibiciones Estrictas de Acceso a Fuentes
- **Prohibido el scraping:** No se permite hacer *web scraping*, *crawling* HTML ni automatización de navegador sobre editoriales, buscadores o bases de datos.
- **Prohibido conectar con APIs cerradas o no autorizadas:** Queda prohibida la integración directa con **PEDro**, **Cochrane Library** de forma directa o cualquier fuente propietaria/cerrada o de pago.
- **Cobertura indirecta legítima:** Los ensayos clínicos indexados en PEDro y las revisiones Cochrane indexadas en MEDLINE/PubMed ya se recuperan legalmente a través de **PubMed E-utilities** y **Europe PMC**, identificándolos por su fuente real de obtención sin atribuir puntuaciones propietarias (p. ej., no inventar ni extraer puntuaciones PEDro).

---

## 4. Arquitectura Modular (`/lib`)

Toda la lógica de negocio debe organizarse de forma estrictamente modular dentro de `/lib`, con fronteras claras y sin acoplamiento a React o Next.js UI.

```text
/lib
├── /search        # Interpretación clínica, expansión MeSH, construcción de queries y deduplicación
├── /retrieval     # Obtención de metadatos, abstracts y detección/obtención de texto completo abierto
├── /evaluation    # Clasificación de diseño de estudio y estructura preparada para marcos metodológicos
└── /synthesis     # Generación de síntesis estructurada con Gemini y trazabilidad por afirmaciones
```

### Flujo de Datos Entre Módulos

```text
Pregunta clínica del fisioterapeuta
        │
        ▼
  [ /lib/search ] ──► Estrategia PICO/clínica, términos MeSH, queries ejecutadas y resultados deduplicados
        │
        ▼
  [ /lib/retrieval ] ──► Registros normalizados con alcance explícito (metadatos / abstract / texto completo abierto)
        │
        ▼
  [ /lib/evaluation ] ──► Clasificación de diseño de estudio + slots vacíos/preparados para evaluación crítica
        │
        ▼
  [ /lib/synthesis ] ──► Síntesis clínica estructurada con citas verificadas y trazabilidad por afirmación
```

---

### 4.1. `/lib/search` — Búsqueda Clínica y Deduplicación

**Responsabilidades:**
- **Interpretación clínica:** Transformar la pregunta en lenguaje natural del fisioterapeuta en conceptos clínicos estructurados (p. ej., marco **PICO**: Población/Patología, Intervención/Exposición, Comparador, Desenlace/*Outcome*; o preguntas de diagnóstico/pronóstico).
- **Normalización y términos MeSH:** Identificar términos controlados MeSH relevantes (en inglés biomédico, aunque la pregunta original sea en español) y sinónimos clínicos de fisioterapia (p. ej., *exercise therapy*, *manual therapy*, *dry needling*, *pain*, *disability*, *range of motion*).
- **Generación de consultas específicas por fuente:** Adaptar la estrategia booleana a la sintaxis de PubMed (`[MeSH Terms]`, `[Title/Abstract]`), Europe PMC y OpenAlex.
- **Ejecución coordinada y deduplicación determinista:** Unificar resultados de las tres fuentes mediante jerarquía de claves canónicas:
  1. `DOI` normalizado (minúsculas, sin prefijo URL).
  2. `PMID` / `PMCID`.
  3. Coincidencia normalizada de título + año + primer autor (solo como último recurso y marcando la fusión para auditoría).
- **Auditoría de búsqueda:** Conservar el registro exacto de la consulta enviada a cada API, fecha/hora, filtros aplicados y conteos brutos vs. deduplicados.

**No pertenece a este módulo:** Descarga de textos completos, evaluación metodológica o redacción de síntesis clínica.

---

### 4.2. `/lib/retrieval` — Recuperación de Evidencia y Alcance de Acceso

**Responsabilidades:**
- **Obtención de metadatos y abstracts:** Recuperar título, autores reales, revista, año, identificadores (`PMID`, `PMCID`, `DOI`, `OpenAlex ID`), idioma, tipo de publicación indexado y abstract completo (respetando secciones estructuradas si existen).
- **Detección de texto completo abierto (Open Access):** Verificar mediante Europe PMC y OpenAlex si existe una versión legalmente abierta y accesible vía API (p. ej. PMC Open Access JATS XML).
- **Recuperación controlada de texto completo:** Cuando exista texto completo abierto vía API oficial y sea necesario para el nivel de profundidad solicitado (p. ej. Fase 3), extraer secciones relevantes (*Methods*, *Results*, tablas/datos textuales) registrando exactamente qué partes se consultaron.
- **Control estricto del nivel de acceso (`ConsultationScope`):** Etiquetar cada documento con su estado real verificado:
  - `metadata_only`: Solo título, revista, año e identificadores (sin abstract disponible).
  - `abstract_only`: Metadatos + abstract completo recuperado.
  - `full_text_open`: Metadatos + abstract + texto completo abierto efectivamente descargado y procesado.

**Regla crítica:** Si existe un enlace Open Access pero su texto completo no fue descargado o parseado en la sesión actual, el estudio debe permanecer marcado como `abstract_only` (o `metadata_only`), nunca como `full_text_open`.

---

### 4.3. `/lib/evaluation` — Clasificación de Diseño y Marcos de Evaluación

**Responsabilidades:**
- **Clasificación transparente del diseño de estudio:** Inferir o mapear el tipo de estudio a partir de metadatos oficiales (MeSH/Publication Types de PubMed/Europe PMC y patrones explícitos del abstract), distinguiendo entre:
  - Revisión sistemática / Meta-análisis
  - Ensayo clínico aleatorizado (ECA / RCT)
  - Estudio cuasi-experimental / no aleatorizado
  - Estudio observacional (cohorte, casos y controles, transversal)
  - Guía de práctica clínica
  - Reporte de caso / Serie de casos / Protocolo / Preprint (advertir explícitamente si es protocolo o preprint)
  - No clasificable con certeza (`unknown` / `indeterminate`)
- **Espacio preparado para evaluación crítica formal (sin simulación):** Definir tipos, interfaces y estados vacíos (`status: 'not_assessed' | 'requires_full_text' | 'assessed'`) para incorporar en iteraciones futuras herramientas estandarizadas:
  - **RoB 2** (ensayos aleatorizados)
  - **ROBINS-I** (estudios no aleatorizados de intervenciones)
  - **AMSTAR 2** (revisiones sistemáticas)
  - **GRADE** (certeza global del cuerpo de evidencia por desenlace)

**Regla crítica:** Está estrictamente prohibido generar puntuaciones numéricas ficticias, niveles de riesgo de sesgo inventados o calificaciones GRADE simuladas cuando no se ha ejecutado una evaluación metodológica validada sobre texto completo. Si solo se dispone de abstract, los marcos de evaluación deben mostrarse explícitamente como **no evaluados / requiere texto completo**.

---

### 4.4. `/lib/synthesis` — Síntesis Clínica con Gemini y Trazabilidad

**Responsabilidades:**
- **Generación de síntesis estructurada:** Utilizar Vercel AI SDK + Gemini consumiendo únicamente el conjunto cerrado de estudios recuperados y normalizados en la sesión.
- **Trazabilidad granular por afirmaciones (*Claim-level Traceability*):** Cada afirmación clínica de la respuesta debe estructurarse con:
  - Texto de la afirmación.
  - Lista de identificadores de estudios internos vinculados (`studyId` → `PMID`/`DOI` verificados).
  - Nivel de evidencia consultado para cada soporte (`abstract_only` vs. `full_text_open`).
  - Indicador de consenso o discrepancia.
- **Verificación post-generación (*Grounding Guardrail*):** Antes de entregar la síntesis a la UI, validar programáticamente que:
  1. Todo `studyId`, `PMID`, `DOI`, autor o cifra citada existe exactamente en el paquete de entrada enviado al modelo.
  2. Ninguna afirmación cite estudios marcados como `metadata_only` como si contuvieran resultados analizados.
  3. Cualquier referencia huérfana o no verificable sea bloqueada o descartada antes de renderizar.

---

## 5. Reglas de Rigor Científico

Estas reglas aplican a toda lógica de negocio, prompts de Gemini y componentes de interfaz:

### 5.1. Diferenciación Explícita de Fuente Consultada
La interfaz y las salidas de IA deben distinguir visual y semánticamente en todo momento entre:
- **Metadatos únicamente** (`metadata_only`)
- **Abstract leído** (`abstract_only`)
- **Texto completo abierto consultado** (`full_text_open`)

Nunca debe redactarse *"el estudio demostró en su análisis de subgrupos..."* si dicho dato no figura en el abstract y no se consultó el texto completo.

### 5.2. Prohibición Absoluta de Invención
- **Identificadores:** Prohibido inventar, completar o adivinar `DOI`, `PMID`, `PMCID` o URLs. Si un estudio carece de DOI en las APIs, se muestra `null` / "No disponible".
- **Autoría y metadatos:** Prohibido completar listas de autores, revistas o años de memoria del modelo.
- **Resultados y métricas:** Prohibido extrapolar tamaños muestrales, valores de *p*, intervalos de confianza, tamaños del efecto o tasas de abandono si no están literalmente presentes en el texto recuperado.
- **Puntuaciones metodológicas:** Prohibido inventar escalas PEDro, dominios de RoB 2 o niveles GRADE.

### 5.3. Estructura Obligatoria de la Síntesis Clínica
En lugar de resumir artículos uno por uno, toda síntesis en PhysioResearch debe organizarse en cuatro bloques clínicos obligatorios:

1. **Lo que sabemos (Evidencia consistente):** Hallazgos respaldados de forma coherente por los estudios recuperados, indicando población, intervención, comparador y desenlaces medidos.
2. **Lo que no sabemos (Lagunas de evidencia):** Subpoblaciones no estudiadas, falta de seguimiento a largo plazo, ausencia de comparadores activos o falta de acceso a texto completo necesario para confirmar parámetros de dosificación (carga, frecuencia, progresión).
3. **Discrepancias entre estudios:** Contradicciones en resultados o conclusiones entre trabajos y sus posibles causas observables (diferencias en dosis de ejercicio, fase aguda vs. crónica, instrumento de medida, diseño de estudio).
4. **Significación estadística vs. relevancia clínica:** Separar explícitamente si una diferencia es estadísticamente significativa (*p*, IC 95%) de si resulta clínicamente relevante para el paciente de fisioterapia (magnitud del efecto, diferencia mínima clínicamente importante —MCID— si el estudio la reporta, NNT, balance beneficio/riesgo y aplicabilidad práctica).

---

## 6. Contratos de Datos de Referencia (Conceptuales)

Los tipos exactos vivirán en TypeScript dentro de `/lib` (o `/lib/types`), siguiendo este modelo conceptual:

- `ClinicalQuery`: pregunta original, estructura PICO extraída, términos MeSH seleccionados y estrategia booleana por fuente.
- `SearchAudit`: consultas exactas enviadas a PubMed/Europe PMC/OpenAlex, marcas temporales, totales por fuente y registro de deduplicación.
- `RetrievedStudy`:
  - `id` interno único de sesión
  - `identifiers`: `{ pmid?: string; pmcid?: string; doi?: string; openAlexId?: string }`
  - `sources`: fuentes donde apareció (`pubmed` | `europe_pmc` | `openalex`)
  - `metadata`: título, autores, revista, año, tipo de publicación oficial
  - `abstract`: texto y secciones si existen
  - `consultationScope`: `'metadata_only' | 'abstract_only' | 'full_text_open'`
  - `openAccess`: disponibilidad legal y licencia detectada
- `StudyEvaluation`:
  - `studyDesign`: categoría normalizada + base de clasificación
  - `criticalAppraisal`: objeto reservado para `rob2`, `robinsI`, `amstar2` y `grade`, inicializado como no evaluado (`not_assessed` / `requires_full_text`)
- `ClinicalSynthesis`:
  - `whatWeKnow`: afirmaciones trazables
  - `whatWeDoNotKnow`: lagunas identificadas
  - `discrepancies`: conflictos entre estudios
  - `statisticalVsClinicalRelevance`: análisis de magnitud y aplicabilidad clínica
  - `claims`: mapa de cada afirmación a `studyIds` y su `consultationScope` real

---

## 7. Plan de Desarrollo Iterativo por Fases

El proyecto se desarrollará de forma incremental, validando cada capa antes de avanzar a la siguiente.

### Fase 1 — Búsqueda Inteligente y Fichas de Estudios
- **Objetivo:** Permitir al fisioterapeuta formular una pregunta clínica y obtener una lista limpia, deduplicada y transparente de estudios relevantes desde APIs abiertas.
- **Alcance técnico:**
  - Configuración base de Next.js (App Router), TypeScript, Tailwind CSS y shadcn/ui.
  - Implementación inicial de `/lib/search` (traducción clínica a términos MeSH/PICO asistida o estructurada, conectores a PubMed E-utilities, Europe PMC y OpenAlex, y deduplicación).
  - Implementación inicial de `/lib/retrieval` (metadatos, abstracts y detección de disponibilidad Open Access + etiquetado `consultationScope`).
  - Implementación inicial de `/lib/evaluation` (clasificación transparente del diseño de estudio a partir de metadatos/abstract, sin puntuaciones simuladas).
  - UI de búsqueda clínica y tarjetas/fichas de estudios mostrando claramente diseño, identificadores reales y si el alcance actual es *metadatos* o *abstract* (y si existe texto completo abierto disponible).

### Fase 2 — Síntesis IA y Trazabilidad por Afirmaciones
- **Objetivo:** Transformar los estudios recuperados en una síntesis clínica estructurada y auditable con Gemini.
- **Alcance técnico:**
  - Implementación de `/lib/synthesis` con Vercel AI SDK y Gemini.
  - Generación estructurada de los cuatro bloques clínicos (*Lo que sabemos*, *Lo que no sabemos*, *Discrepancias*, *Significación estadística vs. relevancia clínica*).
  - Trazabilidad interactiva en UI: cada afirmación muestra las citas verificadas y permite inspeccionar exactamente qué estudios la sostienen y con qué alcance (`abstract_only` vs. `full_text_open`).
  - Validación estricta post-generación para impedir citas o datos inventados.

### Fase 3 — Detalle Clínico Profundo de Estudios y Auditoría de Búsqueda
- **Objetivo:** Profundizar en el análisis de estudios individuales (especialmente textos completos abiertos) y ofrecer transparencia total del proceso de búsqueda y evaluación crítica.
- **Alcance técnico:**
  - Ampliación de `/lib/retrieval` para descargar y procesar texto completo abierto (JATS XML vía Europe PMC / fuentes abiertas legales) cuando el usuario solicite análisis profundo, actualizando el estado a `full_text_open`.
  - Vista de detalle clínico profundo por estudio: parámetros de intervención/dosificación en fisioterapia, población, desenlaces, limitaciones y alcance exacto de lectura.
  - Panel de **Auditoría de Búsqueda**: visualización de la pregunta PICO interpretada, términos MeSH, consultas booleanas exactas enviadas a cada API, conteos por fuente y log de deduplicación.
  - Activación progresiva y asistida en `/lib/evaluation` de estructuras preparadas para **RoB 2**, **ROBINS-I**, **AMSTAR 2** y **GRADE** (siempre condicionadas a disponer de texto completo y con validación explícita, nunca simuladas).

### Fase 4 — Autenticación e Historial en Supabase
- **Objetivo:** Convertir la herramienta en un espacio de trabajo persistente para fisioterapeutas.
- **Alcance técnico:**
  - Integración de **Supabase Auth** y **PostgreSQL**.
  - Diseño de esquema relacional con Row Level Security (RLS): usuarios, sesiones de investigación, auditorías de búsqueda, estudios recuperados/cacheados, síntesis generadas y notas clínicas.
  - Historial de consultas, guardado de colecciones por patología o caso clínico y exportación de reportes con trazabilidad completa.

---

## 8. Convenciones de Calidad y Verificación

Antes de dar por completada cualquier iteración o funcionalidad:
1. Verificar que los módulos dentro de `/lib` mantienen fronteras limpias y pueden probarse de forma unitaria sin levantar el servidor web.
2. Comprobar que toda llamada externa contempla fallos parciales (p. ej., si OpenAlex falla o supera cuota, PubMed y Europe PMC siguen operando y la auditoría reporta el fallo parcial con transparencia).
3. Validar con tests automatizados la deduplicación, la asignación de `consultationScope` y el validador anti-alucinación de citas en `/lib/synthesis`.
4. Confirmar tipado estricto (`tsc --noEmit`) y linting limpio en cada fase.
