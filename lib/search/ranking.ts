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

/**
 * Grupos de equivalencia clínica para evaluar cobertura semántica en
 * registros exclusivos de OpenAlex sin exigir coincidencias literales exactas.
 */
const OPENALEX_CLINICAL_EQUIVALENCE_GROUPS: string[][] = [
  [
    'eccentric exercise',
    'eccentric training',
    'eccentric loading',
    'eccentric decline',
    'eccentric squat',
    'eccentric contraction',
    'eccentric protocol',
    'eccentric strengthening',
    'eccentric rehabilitation',
    'ejercicio excentrico',
    'entrenamiento excentrico',
    'carga excentrica',
  ],
  [
    'extracorporeal shockwave therapy',
    'extracorporeal shock wave therapy',
    'extracorporeal shockwave',
    'extracorporeal shock wave',
    'shockwave therapy',
    'shock wave therapy',
    'shockwave',
    'shock wave',
    'eswt',
    'r eswt',
    'f eswt',
    'ondas de choque',
  ],
  [
    'patellar tendinopathy',
    'patellar tendinitis',
    'patellar tendonitis',
    'patellar tendonopathy',
    'patellar tendon pain',
    'jumper knee',
    'tendinopatia rotuliana',
    'tendinitis rotuliana',
    'rodilla del saltador',
  ],
  [
    'manual therapy',
    'manipulative therapy',
    'joint mobilization',
    'joint mobilisation',
    'spinal manipulation',
    'osteopathic manipulation',
    'terapia manual',
  ],
  [
    'therapeutic exercise',
    'exercise therapy',
    'supervised exercise',
    'exercise rehabilitation',
    'ejercicio terapeutico',
  ],
  ['dry needling', 'trigger point dry needling', 'puncion seca'],
  [
    'cervical myofascial pain',
    'myofascial neck pain',
    'neck myofascial pain',
    'cervical myofascial',
    'dolor miofascial cervical',
  ],
  [
    'anterior cruciate ligament reconstruction',
    'acl reconstruction',
    'aclr',
    'ligamento cruzado anterior',
  ],
  [
    'neuromuscular training',
    'neuromuscular exercise',
    'proprioceptive training',
    'perturbation training',
    'entrenamiento neuromuscular',
  ],
  [
    'subacromial impingement syndrome',
    'subacromial pain syndrome',
    'shoulder impingement',
    'rotator cuff tendinopathy',
    'sindrome subacromial',
  ],
  ['low back pain', 'lower back pain', 'lumbar pain', 'lumbalgia', 'dolor lumbar'],
  [
    'chronic low back pain',
    'chronic nonspecific low back pain',
    'chronic non specific low back pain',
    'dolor lumbar cronico',
  ],
];

/**
 * Tokens que por sí solos resultan demasiado ambiguos fuera de una frase
 * clínica (p. ej. "manual" aparece en "manual search" de revisiones).
 */
const AMBIGUOUS_SOLO_TOKENS = new Set([
  'manual',
  'deep',
  'high',
  'low',
  'soft',
  'hard',
  'dry',
  'open',
  'control',
  'motor',
  'active',
  'passive',
  'static',
  'dynamic',
  'combined',
  'general',
  'standard',
  'usual',
  'care',
  'shock',
  'wave',
  'upper',
  'lower',
  'anterior',
  'posterior',
  'lateral',
  'medial',
]);

function normalizeClinicalComparisonText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/(?:'|’)s\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholePhrase(normalizedHaystack: string, normalizedPhrase: string): boolean {
  if (!normalizedPhrase) return false;
  const pattern = new RegExp(`(?:^|\\s)${escapeRegex(normalizedPhrase)}(?:\\s|$)`);
  return pattern.test(normalizedHaystack);
}

function expandConceptPhrases(concept: ClinicalConcept): string[] {
  const seedPhrases = [concept.englishTerm, ...concept.synonyms]
    .map(normalizeClinicalComparisonText)
    .filter(Boolean);

  const expanded = new Set<string>(seedPhrases);

  for (const group of OPENALEX_CLINICAL_EQUIVALENCE_GROUPS) {
    const overlapsGroup = seedPhrases.some((seed) =>
      group.some((member) => seed === member || seed.includes(member) || member.includes(seed))
    );
    if (overlapsGroup) {
      for (const member of group) {
        expanded.add(member);
      }
    }
  }

  return Array.from(expanded);
}

function doesConceptMatchTitleOrAbstract(
  concept: ClinicalConcept,
  normalizedHaystack: string
): boolean {
  const expandedPhrases = expandConceptPhrases(concept);

  // 1. Coincidencia por frase/sinónimo clínico completo (incluyendo variantes espaciadas/acrónimos)
  for (const phrase of expandedPhrases) {
    if (containsWholePhrase(normalizedHaystack, phrase)) {
      return true;
    }
  }

  // 2. Coincidencia por co-ocurrencia de tokens distintivos (sin exigir orden literal exacto)
  for (const phrase of expandedPhrases) {
    const allTokens = phrase.split(' ').filter((t) => t.length >= 3);
    if (allTokens.length === 0) continue;

    const distinctive = allTokens.filter((t) => !GENERIC_RANKING_MODIFIERS.has(t));
    if (distinctive.length === 0) continue;

    if (distinctive.length >= 2) {
      const allPresent = distinctive.every((t) =>
        containsWholePhrase(normalizedHaystack, t)
      );
      if (allPresent) return true;
    } else {
      const solo = distinctive[0];
      if (!AMBIGUOUS_SOLO_TOKENS.has(solo) && solo.length >= 4) {
        // Permite coincidencia morfológica para términos inequívocos (p. ej. "eccentric" / "eccentrically")
        if (allTokens.length <= 2 || solo.length >= 7) {
          const stemPattern = new RegExp(`(?:^|\\s)${escapeRegex(solo)}[a-z]*?(?:\\s|$)`);
          if (stemPattern.test(normalizedHaystack)) {
            return true;
          }
        }
      }
    }
  }

  return false;
}

export interface OpenAlexRelevanceEvaluation {
  keep: boolean;
  reason: string;
  matchedPopulationCount: number;
  matchedActionCount: number;
  totalConceptsMatched: number;
  totalConcepts: number;
}

/**
 * Evalúa si un estudio procedente exclusivamente de OpenAlex tiene cobertura
 * clínica suficiente respecto a la pregunta (sin exigir coincidencias literales exactas
 * y sin afectar nunca a estudios corroborados por PubMed o Europe PMC).
 */
export function evaluateOpenAlexOnlyRelevance(
  study: NormalizedStudy,
  strategy: ClinicalSearchStrategy,
  totalCandidateStudiesCount: number
): OpenAlexRelevanceEvaluation {
  const isOpenAlexOnly =
    study.sources?.length === 1 && study.sources[0] === 'openalex';

  if (!isOpenAlexOnly) {
    return {
      keep: true,
      reason: 'Corroborado por PubMed o Europe PMC.',
      matchedPopulationCount: 0,
      matchedActionCount: 0,
      totalConceptsMatched: 0,
      totalConcepts: strategy.concepts.length,
    };
  }

  if (strategy.concepts.length === 0) {
    return {
      keep: true,
      reason: 'Sin conceptos estructurados para acotar; se conserva.',
      matchedPopulationCount: 0,
      matchedActionCount: 0,
      totalConceptsMatched: 0,
      totalConcepts: 0,
    };
  }

  const haystack = normalizeClinicalComparisonText(
    `${study.title} ${study.abstract ?? ''}`
  );

  const populationConcepts = strategy.concepts.filter(
    (c) => c.role === 'population'
  );
  const actionConcepts = strategy.concepts.filter(
    (c) => c.role === 'intervention' || c.role === 'comparator'
  );
  const anchorConcepts =
    populationConcepts.length > 0 || actionConcepts.length > 0
      ? [...populationConcepts, ...actionConcepts]
      : strategy.concepts;

  const matchedPopulationCount = populationConcepts.filter((c) =>
    doesConceptMatchTitleOrAbstract(c, haystack)
  ).length;
  const matchedActionCount = actionConcepts.filter((c) =>
    doesConceptMatchTitleOrAbstract(c, haystack)
  ).length;
  const totalConceptsMatched = anchorConcepts.filter((c) =>
    doesConceptMatchTitleOrAbstract(c, haystack)
  ).length;

  // Caso A: la pregunta define población + intervención/comparador
  if (populationConcepts.length > 0 && actionConcepts.length > 0) {
    // Pertinente si cubre población y al menos una intervención/comparador (incl. respuestas parciales y sinónimos)
    if (matchedPopulationCount >= 1 && matchedActionCount >= 1) {
      return {
        keep: true,
        reason: 'Cubre población e intervención/comparador en título o abstract.',
        matchedPopulationCount,
        matchedActionCount,
        totalConceptsMatched,
        totalConcepts: anchorConcepts.length,
      };
    }

    // Pertinente si compara múltiples intervenciones consultadas incluso con población más amplia (p. ej. "lower extremity tendinopathy")
    if (matchedActionCount >= 2) {
      return {
        keep: true,
        reason: 'Compara múltiples intervenciones/comparadores consultados.',
        matchedPopulationCount,
        matchedActionCount,
        totalConceptsMatched,
        totalConcepts: anchorConcepts.length,
      };
    }

    // Salvaguarda en búsquedas con muy pocos resultados: conservar si responde a la intervención consultada
    if (totalCandidateStudiesCount <= 4 && matchedActionCount >= 1) {
      return {
        keep: true,
        reason:
          'Búsqueda con pocos resultados y coincidencia explícita con la intervención consultada.',
        matchedPopulationCount,
        matchedActionCount,
        totalConceptsMatched,
        totalConcepts: anchorConcepts.length,
      };
    }

    return {
      keep: false,
      reason:
        matchedPopulationCount >= 1 && matchedActionCount === 0
          ? 'Estudio exclusivo de OpenAlex sobre la patología sin coincidencia en título/abstract con las intervenciones consultadas.'
          : 'Estudio exclusivo de OpenAlex sin cobertura clínica suficiente de población e intervención.',
      matchedPopulationCount,
      matchedActionCount,
      totalConceptsMatched,
      totalConcepts: anchorConcepts.length,
    };
  }

  // Caso B: pregunta con solo intervención/comparador (sin población explícita)
  if (actionConcepts.length > 0) {
    const keep = matchedActionCount >= 1;
    return {
      keep,
      reason: keep
        ? 'Cubre la intervención/comparador consultado.'
        : 'Estudio exclusivo de OpenAlex sin coincidencia con la intervención consultada.',
      matchedPopulationCount,
      matchedActionCount,
      totalConceptsMatched,
      totalConcepts: anchorConcepts.length,
    };
  }

  // Caso C: pregunta de población única o conceptos generales
  const keep = totalConceptsMatched >= 1 || totalCandidateStudiesCount <= 3;
  return {
    keep,
    reason: keep
      ? 'Cubre al menos un concepto clínico principal o salvaguarda de pocos resultados.'
      : 'Estudio exclusivo de OpenAlex sin coincidencia léxica con los conceptos principales.',
    matchedPopulationCount,
    matchedActionCount,
    totalConceptsMatched,
    totalConcepts: anchorConcepts.length,
  };
}

/**
 * Defensa adicional post-deduplicación: descarta falsos positivos que provienen
 * únicamente de OpenAlex cuando no cubren las intervenciones/conceptos clave en
 * título o abstract, preservando siempre los estudios de PubMed/Europe PMC.
 */
export function filterIrrelevantOpenAlexOnlyStudies(
  studies: NormalizedStudy[],
  strategy: ClinicalSearchStrategy
): NormalizedStudy[] {
  const totalCount = studies.length;
  return studies.filter(
    (study) => evaluateOpenAlexOnlyRelevance(study, strategy, totalCount).keep
  );
}
