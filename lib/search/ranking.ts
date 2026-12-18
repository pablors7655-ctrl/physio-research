import type {
  ClinicalConcept,
  ClinicalSearchStrategy,
  NormalizedStudy,
  StudyDesignCategory,
} from '@/lib/types';

const DESIGN_WEIGHT: Record<StudyDesignCategory, number> = {
  clinical_guideline: 30,
  systematic_review: 28,
  randomized_controlled_trial: 24,
  clinical_trial: 16,
  observational: 10,
  unknown: 4,
  preprint: -12,
  case_report: -18,
  protocol: -25,
};

/**
 * Palabras demasiado amplias que no distinguen por sí solas una población
 * o intervención específica frente a ruido temático.
 */
const GENERIC_RANKING_MODIFIERS = new Set([
  'pain',
  'exercise',
  'training',
  'therapy',
  'treatment',
  'chronic',
  'acute',
  'function',
  'functional',
  'physical',
  'disability',
  'injury',
  'injuries',
  'prevention',
  'patients',
  'clinical',
  'rehabilitation',
  'syndrome',
  'muscle',
  'joint',
  'musculoskeletal',
]);

function extractDistinctiveTokens(phrase: string): string[] {
  const all = phrase
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3);
  const distinctive = all.filter((t) => !GENERIC_RANKING_MODIFIERS.has(t));
  return distinctive.length > 0 ? distinctive : all;
}

function getConceptMatchLevel(
  concept: ClinicalConcept,
  titleLower: string,
  abstractLower: string
): 'title' | 'abstract' | 'none' {
  const phrases = Array.from(
    new Set(
      [concept.englishTerm, ...concept.synonyms]
        .map((p) => p.toLowerCase().trim())
        .filter(Boolean)
    )
  );

  for (const p of phrases) {
    if (titleLower.includes(p)) return 'title';
  }
  for (const p of phrases) {
    if (abstractLower.includes(p)) return 'abstract';
  }

  // Coincidencia por tokens distintivos del concepto (p. ej. "graded", "instability", "neuromuscular")
  const distinctiveTokens = Array.from(
    new Set(phrases.flatMap(extractDistinctiveTokens))
  );
  if (distinctiveTokens.length === 0) return 'none';

  const hasAllInTitle = distinctiveTokens.some((t) => titleLower.includes(t));
  if (hasAllInTitle) return 'title';

  const hasInAbstract = distinctiveTokens.some((t) => abstractLower.includes(t));
  if (hasInAbstract) return 'abstract';

  return 'none';
}

function tokenizeClinicalTerms(strategy: ClinicalSearchStrategy): string[] {
  const raw = [
    strategy.englishQuery ?? '',
    ...strategy.concepts.map((c) => c.englishTerm),
    ...strategy.englishKeywords.slice(0, 8),
  ].join(' ');

  return Array.from(
    new Set(
      raw
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 3)
    )
  );
}

function computeStudyScore(
  study: NormalizedStudy,
  strategy: ClinicalSearchStrategy,
  queryTerms: string[],
  currentYear: number
): number {
  let score = 0;

  // 1. Jerarquía metodológica clínica
  score += DESIGN_WEIGHT[study.evaluation.studyDesign] ?? 0;

  // 2. Relevancia léxica y especificidad PICO en título y abstract
  const titleLower = study.title.toLowerCase();
  const abstractLower = (study.abstract ?? '').toLowerCase();

  let matchedPopulation = false;
  let matchedIntervention = false;
  let missedCoreConcepts = 0;

  for (const concept of strategy.concepts) {
    const level = getConceptMatchLevel(concept, titleLower, abstractLower);
    const isCoreRole =
      concept.role === 'population' ||
      concept.role === 'intervention' ||
      concept.role === 'comparator';

    if (level === 'title') {
      score += isCoreRole ? 16 : 8;
    } else if (level === 'abstract') {
      score += isCoreRole ? 9 : 4;
    } else if (isCoreRole) {
      missedCoreConcepts++;
    }

    if (level !== 'none') {
      if (concept.role === 'population') matchedPopulation = true;
      if (concept.role === 'intervention' || concept.role === 'comparator') {
        matchedIntervention = true;
      }
    }
  }

  // Bonificación por co-ocurrencia nuclear Población + Intervención/Comparador
  if (matchedPopulation && matchedIntervention) {
    score += 14;
  }

  // Penalización moderada si omite conceptos PICO nucleares (evita que un meta-análisis genérico eclipse la patología/intervención exacta)
  if (missedCoreConcepts > 0) {
    score -= missedCoreConcepts * 8;
  }

  let matchedTokensTitle = 0;
  let matchedTokensAbstract = 0;
  for (const token of queryTerms) {
    const weight = GENERIC_RANKING_MODIFIERS.has(token) ? 0.5 : 1;
    if (titleLower.includes(token)) matchedTokensTitle += weight;
    else if (abstractLower.includes(token)) matchedTokensAbstract += weight;
  }

  score += Math.min(matchedTokensTitle, 6) * 4;
  score += Math.min(matchedTokensAbstract, 6) * 2;

  // 3. Corroboración multifuente y disponibilidad real de contenido
  if (study.sources.length > 1) {
    score += (study.sources.length - 1) * 8;
  }
  if (study.hasAbstract) {
    score += 10;
  }

  // 4. Recencia moderada (no eclipsa diseño ni relevancia)
  if (study.year) {
    const age = currentYear - study.year;
    if (age <= 5) score += 4;
    else if (age <= 10) score += 2;
  }

  return score;
}

/**
 * Ordena los estudios deduplicados combinando relevancia léxica al tópico clínico,
 * especificidad PICO (co-ocurrencia de población e intervención con sinónimos),
 * jerarquía de diseño de estudio, presencia de abstract y corroboración multifuente.
 */
export function rankRetrievedStudies(
  studies: NormalizedStudy[],
  strategy: ClinicalSearchStrategy
): NormalizedStudy[] {
  const queryTerms = tokenizeClinicalTerms(strategy);
  const currentYear = new Date().getFullYear();

  return [...studies].sort((a, b) => {
    const scoreDiff =
      computeStudyScore(b, strategy, queryTerms, currentYear) -
      computeStudyScore(a, strategy, queryTerms, currentYear);
    if (scoreDiff !== 0) return scoreDiff;

    const yearDiff = (b.year ?? 0) - (a.year ?? 0);
    if (yearDiff !== 0) return yearDiff;

    return a.id.localeCompare(b.id);
  });
}
