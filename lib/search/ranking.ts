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
 * Grupos simétricos de sinonimia clínica exacta para resultados exclusivos de OpenAlex.
 * Cada miembro representa el mismo concepto clínico en dirección bidireccional.
 */
const OPENALEX_SYMMETRIC_EQUIVALENCE_GROUPS: string[][] = [
  [
    'patellar tendinopathy',
    'patellar tendinitis',
    'patellar tendonitis',
    'patellar tendonopathy',
    'patellar tendinosis',
    'patellar tendon pain',
    'jumper knee',
    'jumpers knee',
    'tendinopatia rotuliana',
    'tendinitis rotuliana',
    'tendinosis rotuliana',
    'rodilla del saltador',
  ],
  [
    'eccentric exercise',
    'eccentric exercises',
    'eccentric training',
    'eccentric loading',
    'eccentric decline',
    'eccentric squat',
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
    'reswt',
    'feswt',
    'ondas de choque',
  ],
  [
    'dry needling',
    'trigger point dry needling',
    'deep dry needling',
    'superficial dry needling',
    'puncion seca',
  ],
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
    'reconstruccion del ligamento cruzado anterior',
    'reconstruccion ligamento cruzado anterior',
  ],
  ['low back pain', 'lower back pain', 'lumbar pain', 'lumbalgia', 'dolor lumbar'],
];

/**
 * Expansiones direccionales (padre -> subtipos/equivalentes válidos).
 * Un concepto específico NO se amplía hacia atrás ni hacia otros subtipos.
 */
const OPENALEX_DIRECTIONAL_PARENT_EXPANSIONS: Array<{
  triggers: string[];
  expansions: string[];
}> = [
  {
    triggers: [
      'manual therapy',
      'manual therapies',
      'manipulative therapy',
      'terapia manual',
    ],
    expansions: [
      'manual therapy',
      'manual therapies',
      'manipulative therapy',
      'orthopaedic manual therapy',
      'orthopedic manual therapy',
      'joint mobilization',
      'joint mobilisation',
      'spinal manipulation',
      'terapia manual',
    ],
  },
  {
    triggers: [
      'therapeutic exercise',
      'therapeutic exercises',
      'exercise therapy',
      'ejercicio terapeutico',
    ],
    expansions: [
      'therapeutic exercise',
      'therapeutic exercises',
      'exercise therapy',
      'supervised exercise',
      'exercise rehabilitation',
      'ejercicio terapeutico',
    ],
  },
  {
    triggers: [
      'neuromuscular training',
      'neuromuscular exercise',
      'neuromuscular exercises',
      'entrenamiento neuromuscular',
    ],
    expansions: [
      'neuromuscular training',
      'neuromuscular exercise',
      'neuromuscular exercises',
      'proprioceptive training',
      'perturbation training',
      'entrenamiento neuromuscular',
    ],
  },
  {
    triggers: [
      'chronic low back pain',
      'chronic nonspecific low back pain',
      'chronic non specific low back pain',
      'dolor lumbar cronico',
    ],
    expansions: [
      'chronic low back pain',
      'chronic nonspecific low back pain',
      'chronic non specific low back pain',
      'chronic lumbar pain',
      'dolor lumbar cronico',
    ],
  },
  {
    triggers: [
      'subacromial impingement syndrome',
      'subacromial pain syndrome',
      'shoulder impingement',
      'sindrome subacromial',
    ],
    expansions: [
      'subacromial impingement syndrome',
      'subacromial pain syndrome',
      'shoulder impingement',
      'rotator cuff related shoulder pain',
      'rotator cuff tendinopathy',
      'sindrome subacromial',
    ],
  },
];

/**
 * Términos demasiado genéricos de una sola palabra que nunca deben sustituir
 * a un concepto compuesto (p. ej., "tendinopathy" dentro de "patellar tendinopathy").
 */
const OVERBROAD_SINGLE_WORD_SYNONYMS = new Set([
  ...GENERIC_RANKING_MODIFIERS,
  'tendinopathy',
  'tendinitis',
  'tendonitis',
  'tendonosis',
  'tendon',
  'shoulder',
  'knee',
  'ankle',
  'hip',
  'elbow',
  'neck',
  'lumbar',
  'cervical',
  'back',
  'spine',
  'spinal',
  'ligament',
  'reconstruction',
]);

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
  'therapeutic',
  'neuromuscular',
  'supervised',
  'proprioceptive',
  'perturbation',
  'resistance',
]);

/**
 * Descriptores compatibles exigidos cerca cuando una frase multi-palabra
 * queda reducida a un único token distintivo tras retirar modificadores genéricos.
 */
const EXERCISE_ACTION_COMPANIONS = new Set([
  'exercise',
  'exercises',
  'training',
  'loading',
  'rehabilitation',
  'rehab',
  'strengthening',
  'squat',
  'squats',
  'decline',
  'proprioceptive',
  'perturbation',
]);

const THERAPY_ACTION_COMPANIONS = new Set([
  'therapy',
  'therapies',
  'mobilization',
  'mobilisation',
  'manipulation',
  'exercise',
  'exercises',
  'training',
  'rehabilitation',
]);

const INCOMPATIBLE_FOLLOWING_TOKENS: Record<string, Set<string>> = {
  therapeutic: new Set(['ultrasound', 'laser', 'alliance', 'modality', 'modalities']),
  neuromuscular: new Set(['electrical', 'blockade', 'blocking', 'junction', 'disease']),
  manual: new Set(['search', 'searches', 'review', 'screening', 'extraction', 'check']),
  eccentric: new Set(['wear', 'hypertrophy', 'remodeling']),
};

/**
 * Reglas de población amplia compatible (padre anatómico/nosológico que incluye
 * a la población solicitada) y sitios anatómicos incompatibles.
 */
const BROAD_POPULATION_COMPATIBILITY_RULES: Array<{
  populationTriggers: string[];
  broadUmbrellaPhrases: string[];
  narrowCompatiblePhrases?: string[];
  incompatibleSites: string[];
}> = [
  {
    populationTriggers: [
      'patellar tendinopathy',
      'patellar tendinitis',
      'patellar tendinosis',
      'jumper knee',
      'jumpers knee',
      'tendinopatia rotuliana',
    ],
    broadUmbrellaPhrases: [
      'lower extremity tendinopathy',
      'lower extremity tendinopathies',
      'lower limb tendinopathy',
      'lower limb tendinopathies',
      'extensor mechanism tendinopathy',
    ],
    narrowCompatiblePhrases: [
      'knee tendinopathy',
      'knee tendinopathies',
      'knee tendinosis',
    ],
    incompatibleSites: [
      'achilles',
      'plantar',
      'rotator cuff',
      'lateral epicondyl',
      'tennis elbow',
      'gluteal',
    ],
  },
  {
    populationTriggers: ['achilles tendinopathy', 'tendinopatia aquilea'],
    broadUmbrellaPhrases: [
      'lower extremity tendinopathy',
      'lower extremity tendinopathies',
      'lower limb tendinopathy',
      'lower limb tendinopathies',
    ],
    narrowCompatiblePhrases: ['ankle tendinopathy'],
    incompatibleSites: [
      'patellar',
      'plantar',
      'rotator cuff',
      'lateral epicondyl',
      'tennis elbow',
    ],
  },
  {
    populationTriggers: [
      'chronic low back pain',
      'low back pain',
      'dolor lumbar cronico',
      'dolor lumbar',
      'lumbalgia',
    ],
    broadUmbrellaPhrases: ['spinal pain', 'lumbar spine pain'],
    narrowCompatiblePhrases: ['back pain'],
    incompatibleSites: [
      'cervical',
      'neck',
      'patellar',
      'achilles',
      'plantar',
      'shoulder',
    ],
  },
  {
    populationTriggers: [
      'cervical myofascial pain',
      'neck pain',
      'dolor miofascial cervical',
      'cervicalgia',
    ],
    broadUmbrellaPhrases: ['cervical spine pain', 'neck and shoulder pain'],
    narrowCompatiblePhrases: ['cervical pain'],
    incompatibleSites: [
      'lumbar',
      'low back',
      'patellar',
      'achilles',
      'plantar',
    ],
  },
  {
    populationTriggers: [
      'subacromial impingement syndrome',
      'subacromial pain syndrome',
      'sindrome subacromial',
    ],
    broadUmbrellaPhrases: ['rotator cuff related shoulder pain'],
    narrowCompatiblePhrases: ['shoulder pain'],
    incompatibleSites: [
      'lumbar',
      'patellar',
      'achilles',
      'plantar',
      'knee',
    ],
  },
  {
    populationTriggers: [
      'anterior cruciate ligament reconstruction',
      'acl reconstruction',
      'aclr',
      'reconstruccion del ligamento cruzado anterior',
    ],
    broadUmbrellaPhrases: ['knee ligament reconstruction', 'cruciate ligament reconstruction'],
    incompatibleSites: ['ankle', 'shoulder', 'lumbar', 'cervical', 'elbow'],
  },
];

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
  const normalizedEnglish = normalizeClinicalComparisonText(concept.englishTerm);
  const isCompoundEnglish = normalizedEnglish.split(' ').filter(Boolean).length >= 2;

  const rawSeeds = [concept.englishTerm, ...concept.synonyms]
    .map(normalizeClinicalComparisonText)
    .filter(Boolean)
    .filter((seed) => {
      if (
        normalizedEnglish === 'anterior cruciate ligament reconstruction' &&
        (seed === 'anterior cruciate ligament' || seed === 'acl injury')
      ) {
        return false;
      }
      if (!isCompoundEnglish) return true;
      const tokens = seed.split(' ');
      return !(tokens.length === 1 && OVERBROAD_SINGLE_WORD_SYNONYMS.has(tokens[0]));
    });

  const expanded = new Set<string>(rawSeeds);

  // 1. Sinonimia simétrica mediante coincidencia exacta normalizada
  for (const group of OPENALEX_SYMMETRIC_EQUIVALENCE_GROUPS) {
    if (rawSeeds.some((seed) => group.includes(seed))) {
      for (const member of group) {
        expanded.add(member);
      }
    }
  }

  // 2. Expansiones direccionales padre -> subtipos mediante coincidencia exacta normalizada
  for (const rule of OPENALEX_DIRECTIONAL_PARENT_EXPANSIONS) {
    if (rawSeeds.some((seed) => rule.triggers.includes(seed))) {
      for (const member of rule.expansions) {
        expanded.add(member);
      }
    }
  }

  return Array.from(expanded);
}

function hasCompatibleCompanionWithinWindow(
  haystackTokens: string[],
  soloToken: string,
  companionTokens: Set<string>,
  windowSize = 3
): boolean {
  const blockedNext = INCOMPATIBLE_FOLLOWING_TOKENS[soloToken];

  for (let i = 0; i < haystackTokens.length; i++) {
    const tok = haystackTokens[i];
    const isExactOrStem =
      tok === soloToken || (soloToken.length >= 7 && tok.startsWith(soloToken));
    if (!isExactOrStem) continue;

    const nextTok = haystackTokens[i + 1];
    if (blockedNext && nextTok && blockedNext.has(nextTok)) {
      continue;
    }

    const start = Math.max(0, i - windowSize);
    const end = Math.min(haystackTokens.length - 1, i + windowSize);
    for (let j = start; j <= end; j++) {
      if (j === i) continue;
      if (companionTokens.has(haystackTokens[j])) {
        return true;
      }
    }
  }

  return false;
}

function doesConceptMatchTitleOrAbstract(
  concept: ClinicalConcept,
  normalizedHaystack: string,
  haystackTokens: string[]
): boolean {
  const expandedPhrases = expandConceptPhrases(concept);

  // 1. Coincidencia exacta por frase o sinónimo clínico completo
  for (const phrase of expandedPhrases) {
    if (containsWholePhrase(normalizedHaystack, phrase)) {
      return true;
    }
  }

  // 2. Coincidencia por tokens distintivos con protección frente a adjetivos sueltos
  for (const phrase of expandedPhrases) {
    const allTokens = phrase.split(' ').filter((t) => t.length >= 3);
    if (allTokens.length === 0) continue;

    const distinctive = allTokens.filter((t) => !GENERIC_RANKING_MODIFIERS.has(t));
    if (distinctive.length === 0) continue;

    // 2A. Múltiples tokens distintivos: exige todos en el texto
    if (distinctive.length >= 2) {
      const allPresent = distinctive.every((t) =>
        containsWholePhrase(normalizedHaystack, t)
      );
      if (allPresent) return true;
      continue;
    }

    const solo = distinctive[0];

    // 2B. Término clínico inequívoco que originalmente era una sola palabra (p. ej., ESWT, shockwave, ACLR)
    if (allTokens.length === 1) {
      if (!AMBIGUOUS_SOLO_TOKENS.has(solo) && !GENERIC_RANKING_MODIFIERS.has(solo) && solo.length >= 4) {
        if (solo.length >= 7) {
          const stemPattern = new RegExp(`(?:^|\\s)${escapeRegex(solo)}[a-z]*?(?:\\s|$)`);
          if (stemPattern.test(normalizedHaystack)) return true;
        } else if (containsWholePhrase(normalizedHaystack, solo)) {
          return true;
        }
      }
      continue;
    }

    // 2C. Frase multi-palabra reducida a 1 token distintivo (p. ej., "therapeutic exercise", "neuromuscular training"):
    // exige un descriptor compatible cercano y bloquea pares incompatibles (p. ej., "therapeutic ultrasound", "NMES").
    if (solo.length < 4) continue;
    const droppedModifiers = allTokens.filter((t) => GENERIC_RANKING_MODIFIERS.has(t));
    const expectsExerciseCompanion = droppedModifiers.some(
      (m) => m === 'exercise' || m === 'training' || m === 'rehabilitation'
    );
    const companionSet = expectsExerciseCompanion
      ? EXERCISE_ACTION_COMPANIONS
      : THERAPY_ACTION_COMPANIONS;

    if (hasCompatibleCompanionWithinWindow(haystackTokens, solo, companionSet, 3)) {
      return true;
    }
  }

  return false;
}

/**
 * Comprueba si el estudio cubre explícitamente una población amplia clínicamente
 * compatible que engloba a la población consultada (p. ej. "lower extremity tendinopathy"
 * para "patellar tendinopathy"), rechazando patologías anatómicas ajenas como
 * tendinopatía aquílea, fascitis plantar, manguito rotador o epicondilalgia lateral.
 */
export function matchesBroadCompatiblePopulation(
  populationConcepts: ClinicalConcept[],
  normalizedHaystack: string
): boolean {
  if (populationConcepts.length === 0) return false;

  for (const concept of populationConcepts) {
    const seeds = [concept.englishTerm, ...concept.synonyms]
      .map(normalizeClinicalComparisonText)
      .filter(Boolean);

    for (const rule of BROAD_POPULATION_COMPATIBILITY_RULES) {
      if (!seeds.some((seed) => rule.populationTriggers.includes(seed))) {
        continue;
      }

      // Paraguas anatómico amplio explícito (p. ej., "lower extremity tendinopathy"):
      // válido incluso si el estudio lista también otros tendones del mismo paraguas.
      if (
        rule.broadUmbrellaPhrases.some((umbrella) =>
          containsWholePhrase(normalizedHaystack, umbrella)
        )
      ) {
        return true;
      }

      // Población amplia acotada (p. ej., "knee tendinopathy"):
      // válida únicamente si no existe contradicción anatómica con sitios incompatibles.
      if (
        rule.narrowCompatiblePhrases?.some((narrow) =>
          containsWholePhrase(normalizedHaystack, narrow)
        )
      ) {
        const hasIncompatibleSite = rule.incompatibleSites.some((site) =>
          normalizedHaystack.includes(site)
        );
        if (!hasIncompatibleSite) {
          return true;
        }
      }
    }
  }

  return false;
}

function isSpecificSecondaryConcept(concept: ClinicalConcept): boolean {
  const tokens = normalizeClinicalComparisonText(concept.englishTerm)
    .split(' ')
    .filter((t) => t.length >= 3);
  return tokens.some((t) => !GENERIC_RANKING_MODIFIERS.has(t));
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
  strategy: ClinicalSearchStrategy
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
  const haystackTokens = haystack.split(' ').filter(Boolean);

  const populationConcepts = strategy.concepts.filter(
    (c) => c.role === 'population'
  );
  const actionConcepts = strategy.concepts.filter(
    (c) => c.role === 'intervention' || c.role === 'comparator'
  );
  const secondaryConcepts = strategy.concepts.filter(
    (c) =>
      (c.role === 'outcome' || c.role === 'general') &&
      isSpecificSecondaryConcept(c)
  );
  const anchorConcepts =
    populationConcepts.length > 0 || actionConcepts.length > 0
      ? [...populationConcepts, ...actionConcepts]
      : strategy.concepts;

  const matchedPopulationCount = populationConcepts.filter((c) =>
    doesConceptMatchTitleOrAbstract(c, haystack, haystackTokens)
  ).length;
  const matchedActionCount = actionConcepts.filter((c) =>
    doesConceptMatchTitleOrAbstract(c, haystack, haystackTokens)
  ).length;
  const matchedSecondaryCount = secondaryConcepts.filter((c) =>
    doesConceptMatchTitleOrAbstract(c, haystack, haystackTokens)
  ).length;
  const totalConceptsMatched = anchorConcepts.filter((c) =>
    doesConceptMatchTitleOrAbstract(c, haystack, haystackTokens)
  ).length;

  // Caso A: la pregunta define población + intervención/comparador
  if (populationConcepts.length > 0 && actionConcepts.length > 0) {
    // 1. Cobertura directa de población y al menos una intervención/comparador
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

    // 2. Intervención coincidente y población amplia compatible (sin aceptar patologías ajenas)
    if (
      matchedActionCount >= 1 &&
      matchesBroadCompatiblePopulation(populationConcepts, haystack)
    ) {
      return {
        keep: true,
        reason:
          'Cubre intervención consultada en una población amplia clínicamente compatible.',
        matchedPopulationCount,
        matchedActionCount,
        totalConceptsMatched,
        totalConcepts: anchorConcepts.length,
      };
    }

    // 3. Población coincidente y al menos un concepto secundario específico clínicamente pertinente
    if (matchedPopulationCount >= 1 && matchedSecondaryCount >= 1) {
      return {
        keep: true,
        reason:
          'Cubre la población consultada junto con un concepto clínico secundario específico.',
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
          : 'Estudio exclusivo de OpenAlex sin cobertura clínica compatible de población e intervención.',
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

  // Caso C: pregunta de población única o conceptos generales (sin bypass por tamaño de muestra)
  const keep =
    totalConceptsMatched >= 1 ||
    matchesBroadCompatiblePopulation(populationConcepts, haystack);
  return {
    keep,
    reason: keep
      ? 'Cubre al menos un concepto clínico principal o población compatible.'
      : 'Estudio exclusivo de OpenAlex sin coincidencia clínica con los conceptos principales.',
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
  return studies.filter(
    (study) => evaluateOpenAlexOnlyRelevance(study, strategy).keep
  );
}
