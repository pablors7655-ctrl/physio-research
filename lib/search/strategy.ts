import type {
  ClinicalConcept,
  ClinicalSearchStrategy,
  SearchFilters,
  StudyTypeFilter,
} from '@/lib/types';
import {
  CLINICAL_STOPWORDS,
  PHYSIOTHERAPY_LEXICON,
} from '@/lib/search/clinical-lexicon';

export const SEARCH_DISCLAIMER =
  'Búsqueda exploratoria asistida sobre APIs abiertas (PubMed E-utilities y Europe PMC). No constituye una revisión sistemática formal ni sustituye el cribado manual completo.';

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

function buildConceptClausePubMed(concept: ClinicalConcept): string {
  const parts: string[] = [];
  if (concept.meshTerm) {
    parts.push(`"${concept.meshTerm}"[MeSH Terms]`);
  }
  for (const syn of concept.synonyms.slice(0, 3)) {
    parts.push(`"${syn}"[Title/Abstract]`);
  }
  if (parts.length === 0) {
    parts.push(`"${concept.englishTerm}"[Title/Abstract]`);
  }
  return parts.length === 1 ? parts[0] : `(${parts.join(' OR ')})`;
}

function buildConceptClauseEuropePmc(
  concept: ClinicalConcept,
  index: number
): string {
  // Europe PMC resuelve muy rápido cuando hay como máximo una frase exacta entrecomillada
  // y el resto de conceptos se expresan como tokens booleanos sin comillas.
  if (index === 0) {
    return `"${concept.englishTerm}"`;
  }

  const significantWords = concept.englishTerm
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !CLINICAL_STOPWORDS.has(w));

  const coreClause =
    significantWords.length <= 1
      ? (significantWords[0] ?? concept.englishTerm)
      : `(${significantWords.slice(0, 2).join(' AND ')})`;

  const singleWordSynonym = concept.synonyms.find(
    (s) => !s.includes(' ') && s.toLowerCase() !== concept.englishTerm.toLowerCase()
  );

  if (singleWordSynonym) {
    return `(${coreClause} OR ${singleWordSynonym})`;
  }

  return coreClause;
}

function buildPubMedStudyTypeFilter(studyTypes: StudyTypeFilter[]): string | null {
  if (studyTypes.length === 0) return null;

  const clauses: string[] = [];
  for (const type of studyTypes) {
    if (type === 'systematic_review') {
      clauses.push(
        '("Systematic Review"[Publication Type] OR "Meta-Analysis"[Publication Type] OR "systematic review"[Title/Abstract])'
      );
    } else if (type === 'clinical_trial') {
      clauses.push(
        '("Randomized Controlled Trial"[Publication Type] OR "Clinical Trial"[Publication Type])'
      );
    } else if (type === 'guideline') {
      clauses.push(
        '("Practice Guideline"[Publication Type] OR "Guideline"[Publication Type])'
      );
    }
  }

  return clauses.length === 1 ? clauses[0] : `(${clauses.join(' OR ')})`;
}

export function applyFiltersToPubMedQuery(
  coreQuery: string,
  filters: SearchFilters
): string {
  const parts = [`(${coreQuery})`];

  const studyFilter = buildPubMedStudyTypeFilter(filters.studyTypes);
  if (studyFilter) {
    parts.push(studyFilter);
  }

  if (filters.yearFrom || filters.yearTo) {
    const fromYear = filters.yearFrom ?? 1900;
    const toYear = filters.yearTo ?? new Date().getFullYear();
    parts.push(
      `("${fromYear}/01/01"[Date - Publication] : "${toYear}/12/31"[Date - Publication])`
    );
  }

  if (filters.openAccessOnly) {
    parts.push('"free full text"[Filter]');
  }

  return parts.length === 1 ? coreQuery : parts.join(' AND ');
}

export function applyFiltersToEuropePmcQuery(
  coreQuery: string,
  filters: SearchFilters
): string {
  const parts = [`(${coreQuery})`];

  const studyFilter = buildEuropePmcStudyTypeFilter(filters.studyTypes);
  if (studyFilter) {
    parts.push(studyFilter);
  }

  if (filters.yearFrom || filters.yearTo) {
    const fromYear = filters.yearFrom ?? 1900;
    const toYear = filters.yearTo ?? new Date().getFullYear();
    parts.push(`PUB_YEAR:[${fromYear} TO ${toYear}]`);
  }

  if (filters.openAccessOnly) {
    parts.push('OPEN_ACCESS:y');
  }

  return parts.length === 1 ? coreQuery : parts.join(' AND ');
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
function buildEuropePmcStudyTypeFilter(
  studyTypes: StudyTypeFilter[]
): string | null {
  if (studyTypes.length === 0) return null;

  const clauses: string[] = [];
  for (const type of studyTypes) {
    if (type === 'systematic_review') {
      clauses.push(
        '(PUB_TYPE:"Systematic Review" OR PUB_TYPE:"Meta-Analysis" OR TITLE:"systematic review")'
      );
    } else if (type === 'clinical_trial') {
      clauses.push(
        '(PUB_TYPE:"Randomized Controlled Trial" OR PUB_TYPE:"Clinical Trial")'
      );
    } else if (type === 'guideline') {
      clauses.push(
        '(PUB_TYPE:"Practice Guideline" OR PUB_TYPE:"Guideline" OR TITLE:"guideline")'
      );
    }
  }

  return clauses.length === 1 ? clauses[0] : `(${clauses.join(' OR ')})`;
}

/**
 * Convierte la pregunta clínica del usuario en conceptos estructurados (MeSH + sinónimos en inglés)
 * y genera las consultas booleanas adaptadas a PubMed E-utilities y Europe PMC.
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
  // se preservan como búsqueda libre [Title/Abstract] sin inventar etiquetas MeSH.
  const residualTokens = remainingText
    .trim()
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !CLINICAL_STOPWORDS.has(token));

  for (const token of Array.from(new Set(residualTokens)).slice(0, 4)) {
    matchedConcepts.push({
      originalTerm: token,
      englishTerm: token,
      synonyms: [token],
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

  // Priorizar población/patología primero, luego intervención/comparador/desenlace
  const roleOrder: Record<ClinicalConcept['role'], number> = {
    population: 0,
    intervention: 1,
    comparator: 2,
    outcome: 3,
    general: 4,
  };

  // Evitar consultas excesivamente restrictivas si hay demasiados conceptos
  const activeConcepts = [...matchedConcepts]
    .sort((a, b) => roleOrder[a.role] - roleOrder[b.role])
    .slice(0, 5);

  const pubmedCoreParts = activeConcepts.map(buildConceptClausePubMed);
  const europeCoreParts = activeConcepts.map((c, idx) =>
    buildConceptClauseEuropePmc(c, idx)
  );

  const pubmedFilterParts = [pubmedCoreParts.join(' AND ')];
  const europeFilterParts = [europeCoreParts.join(' AND ')];

  const pubmedQuery =
    filters.studyTypes.length > 0 ||
    filters.yearFrom ||
    filters.yearTo ||
    filters.openAccessOnly
      ? applyFiltersToPubMedQuery(pubmedFilterParts[0], filters)
      : pubmedFilterParts[0];

  const europePmcQuery =
    filters.studyTypes.length > 0 ||
    filters.yearFrom ||
    filters.yearTo ||
    filters.openAccessOnly
      ? applyFiltersToEuropePmcQuery(europeFilterParts[0], filters)
      : europeFilterParts[0];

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

  const englishQuery = activeConcepts
    .map((c) => c.englishTerm)
    .filter(Boolean)
    .join(' ');

  return {
    originalQuestion: originalQuestion.trim(),
    correctedOriginal: originalQuestion.trim(),
    englishQuery,
    queryBuilderMode: 'lexicon_fallback',
    relaxedFallbackApplied: false,
    detectedLanguage,
    concepts: activeConcepts,
    meshTerms,
    englishKeywords,
    pubmedQuery,
    europePmcQuery,
    appliedFilters: filters,
    disclaimer: SEARCH_DISCLAIMER,
  };
}
