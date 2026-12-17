import type {
  ClinicalConcept,
  ClinicalSearchStrategy,
  SearchFilters,
} from '@/lib/types';
import {
  CLINICAL_STOPWORDS,
  PHYSIOTHERAPY_LEXICON,
  SPANISH_FILLER_STOPWORDS,
} from '@/lib/search/clinical-lexicon';
import {
  applyEuropePmcFilters,
  applyPubMedFilters,
  buildQueriesFromConcepts,
  detectPreservedAcronymsOrProperNames,
  matchTokenInClinicalLexicon,
  repairTranslatedConcepts,
  validateEnglishSearchTerms,
} from '@/lib/search/query-repair';

export const SEARCH_DISCLAIMER =
  'Búsqueda exploratoria asistida sobre APIs abiertas (PubMed E-utilities, Europe PMC y OpenAlex). No constituye una revisión sistemática formal ni sustituye el cribado manual completo.';

export function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectLanguage(normalizedQuestion: string): 'es' | 'en' | 'mixed' {
  const spanishMarkers = [
    'dolor',
    'fisioterapia',
    'ejercicio',
    'tendinopatia',
    'tratamiento',
    'pacientes',
    'frente',
    'para',
    'con',
    'en',
    'del',
    'lumbalgia',
    'cervicalgia',
    'rodilla',
    'hombro',
  ];
  const englishMarkers = [
    'pain',
    'physiotherapy',
    'physical therapy',
    'exercise',
    'tendinopathy',
    'treatment',
    'patients',
    'compared',
    'for',
    'with',
    'in',
    'the',
    'shoulder',
    'knee',
  ];

  const words = new Set(normalizedQuestion.split(' '));
  let esScore = 0;
  let enScore = 0;

  for (const marker of spanishMarkers) {
    if (marker.includes(' ') ? normalizedQuestion.includes(marker) : words.has(marker)) {
      esScore++;
    }
  }
  for (const marker of englishMarkers) {
    if (marker.includes(' ') ? normalizedQuestion.includes(marker) : words.has(marker)) {
      enScore++;
    }
  }

  if (esScore > 0 && enScore > 0) return 'mixed';
  if (enScore > esScore) return 'en';
  return 'es';
}

export function applyFiltersToPubMedQuery(
  coreQuery: string,
  filters: SearchFilters
): string {
  return applyPubMedFilters(coreQuery, filters);
}

export function applyFiltersToEuropePmcQuery(
  coreQuery: string,
  filters: SearchFilters
): string {
  return applyEuropePmcFilters(coreQuery, filters);
}

export function buildRelaxedEnglishTerms(englishQuery: string): string {
  const cleaned = englishQuery
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/["()]/g, ' ')
    .replace(/\b(AND|OR|NOT)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const seen = new Set<string>();
  const tokens: string[] = [];

  for (const rawToken of cleaned.split(' ')) {
    const token = rawToken.trim();
    const lower = token.toLowerCase();
    if (
      token.length >= 3 &&
      !CLINICAL_STOPWORDS.has(lower) &&
      !seen.has(lower)
    ) {
      seen.add(lower);
      tokens.push(lower);
      if (tokens.length >= 5) break;
    }
  }

  return tokens.join(' ');
}

/**
 * Convierte la pregunta clínica del usuario en conceptos estructurados (MeSH + sinónimos en inglés)
 * y genera las consultas booleanas adaptadas a PubMed E-utilities, Europe PMC y OpenAlex.
 */
export function buildClinicalSearchStrategy(
  originalQuestion: string,
  filters: SearchFilters
): ClinicalSearchStrategy {
  const normalized = normalizeText(originalQuestion);
  const detectedLanguage = detectLanguage(normalized);

  // Ordenamos cada par (entrada, patrón) por longitud descendente del patrón
  // para priorizar frases compuestas (p. ej. "dolor lumbar" antes que "dolor").
  const sortedPatternPairs = PHYSIOTHERAPY_LEXICON.flatMap((entry) =>
    entry.patterns.map((pattern) => ({ entry, pattern }))
  ).sort((a, b) => b.pattern.length - a.pattern.length);

  let remainingText = ` ${normalized} `;
  const matchedConcepts: ClinicalConcept[] = [];
  const usedMeshOrEnglish = new Set<string>();

  for (const { entry, pattern } of sortedPatternPairs) {
    const dedupKey = `${entry.meshTerm ?? ''}|${entry.englishTerm}`;
    if (usedMeshOrEnglish.has(dedupKey)) continue;

    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'i');
    if (regex.test(remainingText)) {
      usedMeshOrEnglish.add(dedupKey);
      matchedConcepts.push({
        originalTerm: pattern,
        englishTerm: entry.englishTerm,
        meshTerm: entry.meshTerm,
        synonyms: entry.synonyms,
        role: entry.role,
      });
      remainingText = remainingText.replace(regex, ' ');
    }
  }

  // Palabras residuales relevantes que no estaban en el diccionario curado:
  // primero intentamos tolerancia ortográfica en el léxico y filtramos relleno en español.
  const residualTokens = remainingText
    .trim()
    .split(/\s+/)
    .filter(
      (token) =>
        token.length >= 3 &&
        !CLINICAL_STOPWORDS.has(token) &&
        !(detectedLanguage !== 'en' && SPANISH_FILLER_STOPWORDS.has(token))
    );

  const preservedTerms = detectPreservedAcronymsOrProperNames(originalQuestion);

  for (const token of Array.from(new Set(residualTokens)).slice(0, 5)) {
    const fuzzyEntry = matchTokenInClinicalLexicon(token);
    if (fuzzyEntry) {
      const dedupKey = `${fuzzyEntry.meshTerm ?? ''}|${fuzzyEntry.englishTerm}`;
      if (!usedMeshOrEnglish.has(dedupKey)) {
        usedMeshOrEnglish.add(dedupKey);
        matchedConcepts.push({
          originalTerm: token,
          englishTerm: fuzzyEntry.englishTerm,
          meshTerm: fuzzyEntry.meshTerm,
          synonyms: fuzzyEntry.synonyms,
          role: fuzzyEntry.role,
        });
      }
      continue;
    }

    const canonicalPreserved = preservedTerms.find(
      (p) => p.toLowerCase() === token.toLowerCase()
    );

    matchedConcepts.push({
      originalTerm: token,
      englishTerm: canonicalPreserved ?? token,
      synonyms: [canonicalPreserved ?? token],
      role: 'general',
    });
  }

  // Si todo fue filtrado por stopwords, conservamos la consulta normalizada limpia
  if (matchedConcepts.length === 0 && normalized.length > 0) {
    matchedConcepts.push({
      originalTerm: originalQuestion.trim(),
      englishTerm: normalized,
      synonyms: [normalized],
      role: 'general',
    });
  }

  // Priorizar población/patología primero, luego intervención/comparador/general/desenlace
  const roleOrder: Record<ClinicalConcept['role'], number> = {
    population: 0,
    intervention: 1,
    comparator: 2,
    general: 3,
    outcome: 4,
  };

  // Limpiar fugas de español antes de truncar/construir queries
  const sortedCandidates = [...matchedConcepts].sort(
    (a, b) => roleOrder[a.role] - roleOrder[b.role]
  );

  // Evitar que palabras residuales no traducidas en español contaminen una consulta ya rica en conceptos traducidos
  const hasMappedPICO =
    sortedCandidates.filter((c) => c.role !== 'general').length >= 2;
  const { repairedConcepts, repairActions, droppedSpanishTokens } =
    repairTranslatedConcepts(
      hasMappedPICO
        ? sortedCandidates.filter(
            (c) =>
              c.role !== 'general' ||
              preservedTerms.some(
                (p) => p.toLowerCase() === c.englishTerm.toLowerCase()
              )
          )
        : sortedCandidates,
      originalQuestion
    );

  const activeConcepts = (
    repairedConcepts.length > 0 ? repairedConcepts : sortedCandidates
  ).slice(0, 5);

  const built = buildQueriesFromConcepts(
    activeConcepts,
    filters,
    normalized
  );

  const meshTerms = Array.from(
    new Set(
      activeConcepts
        .map((c) => c.meshTerm)
        .filter((m): m is string => Boolean(m))
    )
  );

  const englishKeywords = Array.from(
    new Set(activeConcepts.flatMap((c) => [c.englishTerm, ...c.synonyms]))
  );

  const linguisticValidation = validateEnglishSearchTerms(
    built.englishQuery,
    activeConcepts,
    originalQuestion
  );

  const hasLeakageOrDropped =
    linguisticValidation.hasSpanishLeakage || droppedSpanishTokens.length > 0;

  return {
    originalQuestion: originalQuestion.trim(),
    correctedOriginal: originalQuestion.trim(),
    englishQuery: built.englishQuery,
    openAlexQuery: built.openAlexQuery,
    queryBuilderMode: 'lexicon_fallback',
    relaxedFallbackApplied: false,
    repairAudit: {
      translationStatus: linguisticValidation.isValidEnglishQuery
        ? 'lexicon_fallback_clean'
        : 'lexicon_fallback_partial',
      linguisticValidation,
      repaired: repairActions.length > 0,
      steps:
        repairActions.length > 0
          ? [
              {
                step: 1,
                stage: 'linguistic_precheck',
                reason:
                  'Limpieza y normalización lexicográfica previa al envío.',
                action: repairActions.join(' | '),
                englishQuery: built.englishQuery,
                pubmedQuery: built.pubmedQuery,
                europePmcQuery: built.europePmcQuery,
                openAlexQuery: built.openAlexQuery,
              },
            ]
          : [],
      finalConfidence: linguisticValidation.isValidEnglishQuery
        ? activeConcepts.length >= 2
          ? 'high'
          : 'moderate'
        : 'limited',
      ...(hasLeakageOrDropped && !linguisticValidation.isValidEnglishQuery
        ? {
            limitationNotice:
              'La traducción automática no estuvo disponible y algunos términos sin equivalencia exacta en el diccionario clínico limitan la exhaustividad de la búsqueda.',
          }
        : {}),
    },
    detectedLanguage,
    concepts: activeConcepts,
    meshTerms,
    englishKeywords,
    pubmedQuery: built.pubmedQuery,
    europePmcQuery: built.europePmcQuery,
    appliedFilters: filters,
    disclaimer: SEARCH_DISCLAIMER,
  };
}
