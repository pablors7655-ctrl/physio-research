import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { generateText, Output } from 'ai';
import { z } from 'zod';
import {
  buildQueriesFromConcepts,
  repairTranslatedConcepts,
  sanitizeOverBroadConceptMesh,
  validateEnglishSearchTerms,
} from '@/lib/search/query-repair';
import {
  applyFiltersToEuropePmcQuery,
  applyFiltersToPubMedQuery,
  buildClinicalSearchStrategy,
  SEARCH_DISCLAIMER,
} from '@/lib/search/strategy';
import type {
  ClinicalConcept,
  ClinicalSearchStrategy,
  SearchFilters,
  SearchRepairStep,
} from '@/lib/types';

export const GeminiSearchTranslationSchema = z.object({
  corrected_original: z
    .string()
    .min(2)
    .describe(
      'Pregunta o consulta original corregida ortográficamente (tildes, erratas anatómicas o clínicas) en el idioma del usuario.'
    ),
  detected_language: z.enum(['es', 'en', 'mixed']),
  english_query: z
    .string()
    .min(2)
    .describe(
      'Términos clínicos principales en inglés sin operadores booleanos complejos, útil como búsqueda amplia.'
    ),
  pubmed_query: z
    .string()
    .min(3)
    .describe(
      'Query booleana optimizada para PubMed usando [Title/Abstract] y términos [MeSH Terms] verificados.'
    ),
  europe_pmc_query: z
    .string()
    .min(3)
    .describe(
      'Query booleana equivalente para Europe PMC (evitando encadenar demasiadas frases exactas entrecomilladas para mantener velocidad).'
    ),
  concepts: z
    .array(
      z.object({
        original_term: z.string(),
        english_term: z.string(),
        mesh_term: z.string().nullable().optional(),
        synonyms: z.array(z.string()).default([]),
        role: z.enum([
          'population',
          'intervention',
          'comparator',
          'outcome',
          'general',
        ]),
      })
    )
    .min(1)
    .max(6),
});

export type GeminiSearchTranslation = z.infer<
  typeof GeminiSearchTranslationSchema
>;

const TRANSLATION_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
] as const;

const TRANSLATION_SYSTEM_PROMPT = `Eres un documentalista biomédico experto en fisioterapia, rehabilitación y recuperación de literatura en PubMed, Europe PMC y OpenAlex.

Tu tarea es normalizar y traducir una consulta clínica del usuario (frecuentemente en español y con posibles erratas ortográficas o falta de tildes) a una estrategia estructurada en inglés médico.

REGLAS OBLIGATORIAS:
1. Corrige erratas ortográficas o anatómicas evidentes en "corrected_original" (ej. "puncion seca en infrespinoso" -> "punción seca en infraespinoso").
2. Traduce los conceptos clínicos al inglés biomédico estándar en "english_query" (ej. "dry needling infraspinatus"). Evita añadir palabras de relleno genéricas que diluyan la búsqueda.
3. Construye "pubmed_query" combinando sinónimos en inglés con [Title/Abstract] y descriptores [MeSH Terms] reales cuando estés seguro de su existencia exacta y especificidad (ej. "Dry Needling"[MeSH Terms], "Exercise Therapy"[MeSH Terms], "Low Back Pain"[MeSH Terms], "Tendinopathy"[MeSH Terms], "Rotator Cuff Injuries"[MeSH Terms], "Musculoskeletal Manipulations"[MeSH Terms], "Musculoskeletal Pain"[MeSH Terms], "Joint Instability"[MeSH Terms]). Para sub-modalidades o condiciones específicas (ej. "graded exercise"/"graded activity", "neuromuscular training", "chronic ankle instability", "infraspinatus"), NO las mezcles con OR hacia MeSH genéricos demasiado amplios ("Exercise Therapy"[MeSH Terms], "Ankle Joint"[MeSH Terms], "Ankle Injuries"[MeSH Terms]) que diluyan la especificidad; prioriza sus sinónimos exactos en [Title/Abstract].
4. Construye "europe_pmc_query" equivalente acotada a título y abstract con formato conciso (TITLE:(...) OR ABSTRACT:(...)) incluyendo sus principales sinónimos clínicos con OR (ej. ("graded exercise" OR "graded activity" OR "graded exposure")) y evita encadenar un desenlace genérico obligatorio en AND (como "physical function" o "injury prevention") cuando ya existan población e intervención específicas.
5. NO incluyas filtros de fechas, tipo de publicación ni Open Access en "pubmed_query" ni en "europe_pmc_query"; esos filtros los añade el sistema aparte.`;

function hasBalancedParentheses(query: string): boolean {
  let depth = 0;
  for (const ch of query) {
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

export function buildStrategyFromTranslation(
  originalQuestion: string,
  translation: GeminiSearchTranslation,
  filters: SearchFilters,
  translatorModel?: string
): ClinicalSearchStrategy {
  const initialConcepts: ClinicalConcept[] = translation.concepts.map((c) => ({
    originalTerm: c.original_term.trim() || originalQuestion.trim(),
    englishTerm: c.english_term.trim(),
    ...(c.mesh_term?.trim() ? { meshTerm: c.mesh_term.trim() } : {}),
    synonyms:
      c.synonyms.length > 0
        ? Array.from(new Set([c.english_term.trim(), ...c.synonyms]))
        : [c.english_term.trim()],
    role: c.role,
  }));

  const preValidation = validateEnglishSearchTerms(
    translation.english_query,
    initialConcepts,
    originalQuestion
  );

  let concepts = initialConcepts;
  let englishQuery = translation.english_query.trim();
  const repairSteps: SearchRepairStep[] = [];
  let repairedByLinguisticCheck = false;

  if (preValidation.hasSpanishLeakage) {
    const { repairedConcepts, repairActions } = repairTranslatedConcepts(
      initialConcepts,
      originalQuestion
    );
    if (repairedConcepts.length > 0) {
      concepts = repairedConcepts;
      englishQuery = repairedConcepts
        .map((c) => c.englishTerm)
        .join(' ')
        .trim();
      repairedByLinguisticCheck = true;
      const rebuiltForAudit = buildQueriesFromConcepts(
        concepts,
        filters,
        englishQuery
      );
      repairSteps.push({
        step: 1,
        stage: 'linguistic_precheck',
        reason: preValidation.warnings.join(' '),
        action:
          repairActions.join(' | ') ||
          'Se limpiaron términos en español que permanecían en la traducción.',
        englishQuery,
        pubmedQuery: rebuiltForAudit.pubmedQuery,
        europePmcQuery: rebuiltForAudit.europePmcQuery,
        openAlexQuery: rebuiltForAudit.openAlexQuery,
      });
    }
  }

  const sanitizedConceptResults = concepts.map(sanitizeOverBroadConceptMesh);
  const meshWasRefined = sanitizedConceptResults.some((r) => r.adjusted);
  if (meshWasRefined) {
    concepts = sanitizedConceptResults.map((r) => r.concept);
  }

  const rebuiltFromConcepts = buildQueriesFromConcepts(
    concepts,
    filters,
    englishQuery
  );

  const noFilters: SearchFilters = { studyTypes: [], openAccessOnly: false };
  const fallbackStrategy = buildClinicalSearchStrategy(englishQuery, noFilters);

  const queryValidation = validateEnglishSearchTerms(
    `${translation.pubmed_query} ${translation.europe_pmc_query}`,
    concepts,
    originalQuestion
  );
  const hasBroadMeshInRawPubmed =
    /"(?:Exercise Therapy|Exercise|Ankle Joint|Ankle Injuries)"\[MeSH Terms\]/i.test(
      translation.pubmed_query
    ) &&
    concepts.some((c) =>
      /\b(?:graded|neuromuscular|proprioceptive|sensorimotor|ankle instability)\b/i.test(
        `${c.englishTerm} ${c.synonyms.join(' ')}`
      )
    );
  const hasStrictOutcomeAndInEurope =
    concepts.filter(
      (c) =>
        c.role === 'population' ||
        c.role === 'intervention' ||
        c.role === 'comparator'
    ).length >= 2 &&
    concepts.some((c) => c.role === 'outcome');

  const mustRebuildPubmed =
    repairedByLinguisticCheck ||
    queryValidation.hasSpanishLeakage ||
    meshWasRefined ||
    hasBroadMeshInRawPubmed;
  const mustRebuildEurope = mustRebuildPubmed || hasStrictOutcomeAndInEurope;

  const hasFilters =
    filters.studyTypes.length > 0 ||
    filters.yearFrom !== undefined ||
    filters.yearTo !== undefined ||
    filters.openAccessOnly;

  const pubmedQuery = mustRebuildPubmed
    ? rebuiltFromConcepts.pubmedQuery
    : (() => {
        const rawPubmed = hasBalancedParentheses(translation.pubmed_query.trim())
          ? translation.pubmed_query.trim()
          : fallbackStrategy.pubmedQuery;
        return hasFilters
          ? applyFiltersToPubMedQuery(rawPubmed, filters)
          : rawPubmed;
      })();

  const europePmcQuery = mustRebuildEurope
    ? rebuiltFromConcepts.europePmcQuery
    : (() => {
        const rawEurope = hasBalancedParentheses(
          translation.europe_pmc_query.trim()
        )
          ? translation.europe_pmc_query.trim()
          : fallbackStrategy.europePmcQuery;
        return hasFilters
          ? applyFiltersToEuropePmcQuery(rawEurope, filters)
          : rawEurope;
      })();

  const meshTerms = Array.from(
    new Set(
      concepts
        .map((c) => c.meshTerm)
        .filter((m): m is string => Boolean(m))
    )
  );

  const englishKeywords = Array.from(
    new Set(concepts.flatMap((c) => [c.englishTerm, ...c.synonyms]))
  );

  const finalValidation = validateEnglishSearchTerms(
    englishQuery,
    concepts,
    originalQuestion
  );

  return {
    originalQuestion: originalQuestion.trim(),
    correctedOriginal: translation.corrected_original.trim(),
    englishQuery,
    openAlexQuery: englishQuery,
    queryBuilderMode: 'gemini_clinical_translator',
    relaxedFallbackApplied: false,
    repairAudit: {
      translationStatus: repairedByLinguisticCheck
        ? 'gemini_repaired'
        : 'gemini_success',
      ...(translatorModel ? { translatorModel } : {}),
      linguisticValidation: finalValidation,
      repaired: repairedByLinguisticCheck,
      steps: repairSteps,
      finalConfidence: finalValidation.isValidEnglishQuery ? 'high' : 'limited',
      ...(!finalValidation.isValidEnglishQuery
        ? {
            limitationNotice:
              'La consulta traducida conserva términos ambiguos o no traducidos; interpreta los resultados con cautela.',
          }
        : {}),
    },
    detectedLanguage: translation.detected_language,
    concepts,
    meshTerms,
    englishKeywords,
    pubmedQuery,
    europePmcQuery,
    appliedFilters: filters,
    disclaimer: SEARCH_DISCLAIMER,
  };
}

/**
 * Pre-procesa la pregunta del usuario con Gemini para corregir erratas,
 * traducirla al inglés clínico y generar queries para PubMed y Europe PMC.
 * Si falla o no hay clave API, registra el motivo explícito y cae de forma
 * transparente al diccionario clínico local con validación lingüística.
 */
export async function prepareClinicalSearchStrategy(
  question: string,
  filters: SearchFilters
): Promise<ClinicalSearchStrategy> {
  const apiKey =
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? process.env.GEMINI_API_KEY;

  if (!apiKey || !apiKey.trim()) {
    const fallback = buildClinicalSearchStrategy(question, filters);
    const reason =
      'Sin clave de Gemini configurada (GOOGLE_GENERATIVE_AI_API_KEY / GEMINI_API_KEY).';
    fallback.translationFailureReason = reason;
    if (fallback.repairAudit) {
      fallback.repairAudit.translationFailureReason = reason;
    }
    return fallback;
  }

  const configuredModel = process.env.GEMINI_MODEL?.trim();
  const models = configuredModel ? [configuredModel] : [...TRANSLATION_MODELS];
  const googleProvider = createGoogleGenerativeAI({ apiKey });
  const failureReasons: string[] = [];

  for (const modelId of models) {
    try {
      const result = await generateText({
        model: googleProvider(modelId),
        output: Output.object({
          schema: GeminiSearchTranslationSchema,
        }),
        temperature: 0,
        maxRetries: 1,
        abortSignal: AbortSignal.timeout(12000),
        system: TRANSLATION_SYSTEM_PROMPT,
        prompt: `Consulta clínica del usuario:\n"${question.trim()}"`,
      });

      return buildStrategyFromTranslation(
        question,
        result.output,
        filters,
        modelId
      );
    } catch (err) {
      const detail =
        err instanceof Error ? err.message : 'Error desconocido de traducción';
      failureReasons.push(`${modelId}: ${detail}`);
    }
  }

  const fallback = buildClinicalSearchStrategy(question, filters);
  const aggregatedReason = failureReasons.join(' | ');
  fallback.translationFailureReason = aggregatedReason;
  if (fallback.repairAudit) {
    fallback.repairAudit.translationFailureReason = aggregatedReason;
  }
  return fallback;
}
