import type {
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
  queryTerms: string[],
  conceptPhrases: string[],
  currentYear: number
): number {
  let score = 0;

  // 1. Jerarquía metodológica clínica
  score += DESIGN_WEIGHT[study.evaluation.studyDesign] ?? 0;

  // 2. Relevancia léxica en título y abstract
  const titleLower = study.title.toLowerCase();
  const abstractLower = (study.abstract ?? '').toLowerCase();

  let matchedConceptsInTitle = 0;
  let matchedConceptsAnywhere = 0;

  for (const phrase of conceptPhrases) {
    const p = phrase.toLowerCase().trim();
    if (!p) continue;
    if (titleLower.includes(p)) {
      matchedConceptsInTitle++;
      matchedConceptsAnywhere++;
    } else if (abstractLower.includes(p)) {
      matchedConceptsAnywhere++;
    }
  }

  score += matchedConceptsInTitle * 14;
  score += matchedConceptsAnywhere * 7;

  let matchedTokensTitle = 0;
  let matchedTokensAbstract = 0;
  for (const token of queryTerms) {
    if (titleLower.includes(token)) matchedTokensTitle++;
    else if (abstractLower.includes(token)) matchedTokensAbstract++;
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
 * jerarquía de diseño de estudio (priorizando guías, revisiones sistemáticas y ECAs
 * frente a reportes de caso y protocolos), presencia de abstract y corroboración multifuente.
 */
export function rankRetrievedStudies(
  studies: NormalizedStudy[],
  strategy: ClinicalSearchStrategy
): NormalizedStudy[] {
  const queryTerms = tokenizeClinicalTerms(strategy);
  const conceptPhrases = strategy.concepts
    .map((c) => c.englishTerm)
    .filter(Boolean);
  const currentYear = new Date().getFullYear();

  return [...studies].sort((a, b) => {
    const scoreDiff =
      computeStudyScore(b, queryTerms, conceptPhrases, currentYear) -
      computeStudyScore(a, queryTerms, conceptPhrases, currentYear);
    if (scoreDiff !== 0) return scoreDiff;

    const yearDiff = (b.year ?? 0) - (a.year ?? 0);
    if (yearDiff !== 0) return yearDiff;

    return a.id.localeCompare(b.id);
  });
}
