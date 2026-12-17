import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { generateText, Output } from 'ai';
import { z } from 'zod';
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

const TRANSLATION_SYSTEM_PROMPT = `Eres un documentalista biomédico experto en fisioterapia, rehabilitación y recuperación de literatura en PubMed y Europe PMC.

Tu tarea es normalizar y traducir una consulta clínica del usuario (frecuentemente en español y con posibles erratas ortográficas o falta de tildes) a una estrategia estructurada en inglés médico.

REGLAS OBLIGATORIAS:
1. Corrige erratas ortográficas o anatómicas evidentes en "corrected_original" (ej. "puncion seca en infrespinoso" -> "punción seca en infraespinoso").
2. Traduce los conceptos clínicos al inglés biomédico estándar en "english_query" (ej. "dry needling infraspinatus rotator cuff").
3. Construye "pubmed_query" combinando sinónimos en inglés con [Title/Abstract] y descriptores [MeSH Terms] reales cuando estés seguro de su existencia exacta (ej. "Dry Needling"[MeSH Terms], "Exercise Therapy"[MeSH Terms], "Low Back Pain"[MeSH Terms], "Tendinopathy"[MeSH Terms], "Rotator Cuff Injuries"[MeSH Terms], "Musculoskeletal Manipulations"[MeSH Terms]). Para músculos específicos o términos sin MeSH exacto (ej. "infraspinatus"), usa [Title/Abstract] junto a un término anatómico padre relevante en OR si ayuda (ej. ("infraspinatus"[Title/Abstract] OR "rotator cuff"[Title/Abstract])).
4. Construye "europe_pmc_query" equivalente pero concisa, usando un máximo de una frase entrecomillada y el resto como tokens agrupados con paréntesis/OR/AND (ej. ("dry needling") AND (infraspinatus OR "rotator cuff")) para evitar lentitud en Europe PMC.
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
  filters: SearchFilters
): ClinicalSearchStrategy {
  const concepts: ClinicalConcept[] = translation.concepts.map((c) => ({
    originalTerm: c.original_term.trim() || originalQuestion.trim(),
    englishTerm: c.english_term.trim(),
    ...(c.mesh_term?.trim() ? { meshTerm: c.mesh_term.trim() } : {}),
    synonyms:
      c.synonyms.length > 0
        ? Array.from(new Set([c.english_term.trim(), ...c.synonyms]))
        : [c.english_term.trim()],
    role: c.role,
  }));

  const noFilters: SearchFilters = { studyTypes: [], openAccessOnly: false };
  const fallbackStrategy = buildClinicalSearchStrategy(
    translation.english_query,
    noFilters
  );

  const rawPubmed = hasBalancedParentheses(translation.pubmed_query.trim())
    ? translation.pubmed_query.trim()
    : fallbackStrategy.pubmedQuery;

  const rawEurope = hasBalancedParentheses(translation.europe_pmc_query.trim())
    ? translation.europe_pmc_query.trim()
    : fallbackStrategy.europePmcQuery;

  const hasFilters =
    filters.studyTypes.length > 0 ||
    filters.yearFrom !== undefined ||
    filters.yearTo !== undefined ||
    filters.openAccessOnly;

  const pubmedQuery = hasFilters
    ? applyFiltersToPubMedQuery(rawPubmed, filters)
    : rawPubmed;
  const europePmcQuery = hasFilters
    ? applyFiltersToEuropePmcQuery(rawEurope, filters)
    : rawEurope;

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

  return {
    originalQuestion: originalQuestion.trim(),
    correctedOriginal: translation.corrected_original.trim(),
    englishQuery: translation.english_query.trim(),
    queryBuilderMode: 'gemini_clinical_translator',
    relaxedFallbackApplied: false,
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
 * Si falla o no hay clave API, cae de forma transparente al diccionario clínico local.
 */
export async function prepareClinicalSearchStrategy(
  question: string,
  filters: SearchFilters
): Promise<ClinicalSearchStrategy> {
  const apiKey =
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? process.env.GEMINI_API_KEY;

  if (!apiKey || !apiKey.trim()) {
    return buildClinicalSearchStrategy(question, filters);
  }

  const configuredModel = process.env.GEMINI_MODEL?.trim();
  const models = configuredModel ? [configuredModel] : [...TRANSLATION_MODELS];
  const googleProvider = createGoogleGenerativeAI({ apiKey });

  for (const modelId of models) {
    try {
      const result = await generateText({
        model: googleProvider(modelId),
        output: Output.object({
          schema: GeminiSearchTranslationSchema,
        }),
        temperature: 0,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(10000),
        system: TRANSLATION_SYSTEM_PROMPT,
        prompt: `Consulta clínica del usuario:\n"${question.trim()}"`,
      });

      return buildStrategyFromTranslation(question, result.output, filters);
    } catch {
      // Intentar siguiente modelo o caer al diccionario clínico local
    }
  }

  return buildClinicalSearchStrategy(question, filters);
}
