import { PHYSIOTHERAPY_LEXICON } from '@/lib/search/clinical-lexicon';
import type {
  ClinicalConcept,
  ClinicalSearchStrategy,
  LinguisticValidationResult,
  NormalizedStudy,
  SearchFilters,
  SearchRepairStep,
  SourceAuditEntry,
  StudyTypeFilter,
} from '@/lib/types';

export const PRESERVED_CLINICAL_TERMS: Array<{
  canonical: string;
  pattern: RegExp;
}> = [
  { canonical: 'ACL', pattern: /\bacl\b/i },
  { canonical: 'LCA', pattern: /\blca\b/i },
  { canonical: 'ESWT', pattern: /\beswt\b/i },
  { canonical: 'HSR', pattern: /\bhsr\b/i },
  { canonical: 'BFR', pattern: /\bbfr\b/i },
  { canonical: 'PNE', pattern: /\bpne\b/i },
  { canonical: 'MCID', pattern: /\bmcid\b/i },
  { canonical: 'MDC', pattern: /\bmdc\b/i },
  { canonical: 'VISA-P', pattern: /\bvisa-?p\b/i },
  { canonical: 'VISA-A', pattern: /\bvisa-?a\b/i },
  { canonical: 'NDI', pattern: /\bndi\b/i },
  { canonical: 'PRTEE', pattern: /\bprtee\b/i },
  { canonical: 'TSK', pattern: /\btsk\b/i },
  { canonical: 'CAIT', pattern: /\bcait\b/i },
  { canonical: 'LSI', pattern: /\blsi\b/i },
  { canonical: 'VAS', pattern: /\bvas\b/i },
  { canonical: 'NRS', pattern: /\bnrs\b/i },
  { canonical: 'ROM', pattern: /\brom\b/i },
  { canonical: 'PPT', pattern: /\bppt\b/i },
  { canonical: 'TENS', pattern: /\btens\b/i },
  { canonical: 'MWM', pattern: /\bmwm\b/i },
  { canonical: 'Mulligan', pattern: /\bmulligan\b/i },
  { canonical: 'McKenzie', pattern: /\bmckenzie\b/i },
  { canonical: 'Maitland', pattern: /\bmaitland\b/i },
  { canonical: 'Kaltenborn', pattern: /\bkaltenborn\b/i },
  { canonical: 'Nordic', pattern: /\bnordic\b/i },
  { canonical: 'Flywheel', pattern: /\bflywheel\b/i },
  { canonical: 'FIFA 11+', pattern: /\bfifa\s*11\+?\b/i },
  { canonical: 'Cochrane', pattern: /\bcochrane\b/i },
  { canonical: 'PRISMA', pattern: /\bprisma\b/i },
  { canonical: 'CONSORT', pattern: /\bconsort\b/i },
  { canonical: 'COPD', pattern: /\bcopd\b/i },
  { canonical: 'TMD', pattern: /\btmd\b/i },
  { canonical: 'CAI', pattern: /\bcai\b/i },
  { canonical: 'RCRSP', pattern: /\brcrsp\b/i },
];

/**
 * Tokens inequívocamente en español o erratas castellanas frecuentes que no
 * deben sobrevivir sin traducir en consultas enviadas a APIs en inglés.
 */
const UNAMBIGUOUS_SPANISH_TOKENS = new Set([
  'abierto', 'abierta', 'acerca', 'activos', 'aguda', 'agudo', 'alivio',
  'anadir', 'añadir', 'aporta', 'aportan', 'aquilea', 'aquileo', 'articulacion',
  'articular', 'artroscopia', 'artroscopica', 'artroscopico', 'artrosis',
  'beneficio', 'beneficios', 'cadera', 'calidad', 'cargas',
  'carga', 'choque', 'ciatica', 'cirugia', 'clinica', 'clinico',
  'codo', 'combinada', 'combinado', 'combinar', 'comparacion', 'comparado',
  'comparar', 'controlado', 'corto', 'coxartrosis', 'criterios', 'cronica',
  'cronico', 'cuello', 'debilidad', 'degenerativa', 'degenerativas', 'deporte',
  'descompresion', 'despues', 'discapacidad', 'disminuye', 'dolor', 'doloroso',
  'dosificacion', 'dosis', 'educacion', 'efectividad', 'eficacia', 'eficaz',
  'ejercicio', 'ejercicios', 'entrenamiento', 'epicondilalgia', 'epicondilitis',
  'espalda', 'esguince', 'estabilizacion', 'estiramiento', 'estiramientos',
  'evaluacion', 'evidencia', 'excentrica', 'excentrico', 'favorece',
  'favorecen', 'fibromialgia', 'fisioterapia', 'fisioterapeutico', 'flujo',
  'fortalecimiento', 'frecuencia', 'fuerza', 'funcional', 'funcion',
  'gatillo', 'gonartrosis', 'graduado', 'graduada', 'hidroterapia', 'hombro',
  'inestabilidad', 'inespecifica', 'inespecifico', 'infraespinoso',
  'infrespinoso', 'intervencion', 'kinesiofobia', 'largo', 'latigazo',
  'lesion', 'lesiones', 'ligamento', 'lumbar', 'manguito',
  'manipulacion', 'mejora', 'mejoran', 'mejorar', 'miofascial', 'movilidad',
  'movilizacion', 'muscular', 'musculoesqueletica', 'musculoesqueletico',
  'neurociencia', 'nuevas', 'ondas', 'osteoartritis', 'paciente', 'pacientes',
  'pinzamiento', 'plantar', 'plazo', 'poblacion', 'postoperatorio',
  'prevencion', 'previene', 'previenen', 'progresiva', 'progresivo',
  'puncion', 'puntos', 'quirurgica', 'quirurgico', 'radiculopatia',
  'reconstruccion', 'recuperacion', 'reduce', 'reducir', 'rehabilitacion',
  'resistencia', 'restriccion', 'resultado', 'resultados', 'retorno', 'rodilla',
  'rotador', 'rotura', 'roturas', 'rotuliana', 'rotuliano', 'saltador',
  'sanguineo', 'seca', 'seco', 'seguimiento', 'seguro', 'sindrome', 'sintomas',
  'subacromial', // Note: valid English too! Excluded below via ENGLISH_OVERLAP_ALLOWLIST
  'suelo', 'superior', 'supraespinoso', 'supraspinoso', 'tecnica', 'tecnicas',
  'tendinopatia', 'terapeutica', 'terapeutico', 'terapia',
  'tobillo', 'trapecio', 'tratamiento', 'tunel', 'ultrasonido', 'vendaje',
  'vertebral',
]);

/**
 * Términos que se escriben igual en inglés médico y español (no marcar como fuga).
 */
const ENGLISH_OVERLAP_ALLOWLIST = new Set([
  'subacromial',
  'cervical',
  'lumbar',
  'manual',
  'plantar',
  'lateral',
  'general',
  'control',
  'tendon',
  'radial',
  'femoral',
  'patellar',
  'humeral',
  'scapular',
  'pectoral',
  'brachial',
  'pelvic',
  'thoracic',
  'vertebral',
  'muscular',
  'articular',
  'functional',
  'superior', // allowed in standalone medical English ("superior labral"), handled by context below
  'inferior',
  // Cognados médicos válidos en inglés y español (evitar falsos positivos)
  'cervicalgia',
  'lumbalgia',
  'neuralgia',
  'tendinitis',
  'bursitis',
  'fasciitis',
  'arthritis',
  'radiculopathy',
  'capsulitis',
]);

export function detectPreservedAcronymsOrProperNames(text: string): string[] {
  const found: string[] = [];
  for (const item of PRESERVED_CLINICAL_TERMS) {
    if (item.pattern.test(text)) {
      found.push(item.canonical);
    }
  }
  return found;
}

export function normalizeAsciiLower(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isLikelySpanishToken(rawToken: string, fullContextWords: Set<string>): boolean {
  const clean = normalizeAsciiLower(rawToken);
  if (!clean || clean.length < 3) return false;
  if (PRESERVED_CLINICAL_TERMS.some((t) => t.pattern.test(clean))) return false;

  // Tildes o ñ explícitas en el token original
  if (/[áéíóúüñ]/i.test(rawToken)) {
    return true;
  }

  // Palabras médicas válidas en inglés idénticas al español
  if (clean === 'superior' || clean === 'inferior') {
    // Solo sospechosa si convive con palabras claramente españolas o stopwords españolas
    for (const w of fullContextWords) {
      if (w !== clean && UNAMBIGUOUS_SPANISH_TOKENS.has(w) && !ENGLISH_OVERLAP_ALLOWLIST.has(w)) {
        return true;
      }
    }
    return false;
  }

  if (ENGLISH_OVERLAP_ALLOWLIST.has(clean)) {
    return false;
  }

  if (UNAMBIGUOUS_SPANISH_TOKENS.has(clean)) {
    return true;
  }

  // Sufijos grecolatinos compartidos en inglés médico cuando no son grafías exclusivamente españolas
  if (/(?:algia|itis|osis|oma)$/i.test(clean)) {
    return false;
  }

  // Patrones morfológicos inequívocamente castellanos sin coincidir con inglés
  if (
    /(acion|icion|miento|amiento|terapia|cirugia|patia|fobia)$/i.test(clean) &&
    !/(therapy|pathy|phobia|surgery)$/i.test(clean)
  ) {
    return true;
  }

  return false;
}

/**
 * Valida antes de consultar las bases de datos que la consulta inglesa
 * no conserve términos en español sin traducir ni rompa siglas/epónimos.
 */
export function validateEnglishSearchTerms(
  englishQuery: string,
  concepts: ClinicalConcept[],
  originalQuestion = ''
): LinguisticValidationResult {
  const combinedSource = [
    englishQuery,
    ...concepts.map((c) => c.englishTerm),
    ...concepts.flatMap((c) => c.synonyms),
  ].join(' ');

  const rawTokens = combinedSource
    .split(/[\s,;()/[\]"]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const normalizedSet = new Set(
    rawTokens.map((t) => normalizeAsciiLower(t)).filter(Boolean)
  );

  const flagged: string[] = [];
  const seenFlagged = new Set<string>();

  for (const token of rawTokens) {
    if (isLikelySpanishToken(token, normalizedSet)) {
      const norm = normalizeAsciiLower(token);
      if (norm && !seenFlagged.has(norm)) {
        seenFlagged.add(norm);
        flagged.push(token);
      }
    }
  }

  const preserved = detectPreservedAcronymsOrProperNames(
    `${originalQuestion} ${combinedSource}`
  );
  const warnings: string[] = [];

  if (flagged.length > 0) {
    warnings.push(
      `Se detectaron posibles términos sin traducir al inglés: ${flagged.join(', ')}.`
    );
  }

  return {
    isValidEnglishQuery: flagged.length === 0 && normalizeAsciiLower(englishQuery).length >= 2,
    hasSpanishLeakage: flagged.length > 0,
    flaggedSpanishTokens: flagged,
    preservedAcronymsOrProperNames: preserved,
    warnings,
  };
}

function boundedEditDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const dp: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0)
  );
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[a.length][b.length];
}

/**
 * Busca equivalencia en el léxico clínico por coincidencia exacta o tolerancia
 * ortográfica acotada (p. ej. "infrespinoso" -> "infraespinoso" -> "infraspinatus").
 */
export function matchTokenInClinicalLexicon(token: string) {
  const clean = normalizeAsciiLower(token);
  if (!clean || clean.length < 4) return null;

  for (const entry of PHYSIOTHERAPY_LEXICON) {
    for (const pattern of entry.patterns) {
      if (pattern === clean) return entry;
    }
  }

  if (clean.length >= 6) {
    for (const entry of PHYSIOTHERAPY_LEXICON) {
      for (const pattern of entry.patterns) {
        if (pattern.includes(' ')) continue;
        if (Math.abs(pattern.length - clean.length) <= 2) {
          if (boundedEditDistance(pattern, clean) <= 2) {
            return entry;
          }
        }
      }
    }
  }

  return null;
}

/**
 * Limpia o retraduce conceptos contaminados con términos españoles antes de construir
 * las consultas definitivas a PubMed, Europe PMC y OpenAlex.
 */
export function repairTranslatedConcepts(
  concepts: ClinicalConcept[],
  originalQuestion: string
): {
  repairedConcepts: ClinicalConcept[];
  repairActions: string[];
  droppedSpanishTokens: string[];
} {
  const repairedConcepts: ClinicalConcept[] = [];
  const repairActions: string[] = [];
  const droppedSpanishTokens: string[] = [];
  const seenEnglish = new Set<string>();

  const fullTokens = new Set(
    concepts
      .flatMap((c) => c.englishTerm.split(/\s+/))
      .map((t) => normalizeAsciiLower(t))
      .filter(Boolean)
  );

  for (const concept of concepts) {
    const words = concept.englishTerm.split(/\s+/).filter(Boolean);
    const hasLeakage = words.some((w) => isLikelySpanishToken(w, fullTokens));

    if (!hasLeakage) {
      const key = `${concept.role}:${concept.englishTerm.toLowerCase()}`;
      if (!seenEnglish.has(key)) {
        seenEnglish.add(key);
        repairedConcepts.push(concept);
      }
      continue;
    }

    // 1. Intentar mapear el concepto completo o cada palabra vía léxico clínico
    const directEntry = matchTokenInClinicalLexicon(concept.englishTerm);
    if (directEntry) {
      const key = `${directEntry.role}:${directEntry.englishTerm.toLowerCase()}`;
      if (!seenEnglish.has(key)) {
        seenEnglish.add(key);
        repairedConcepts.push({
          originalTerm: concept.originalTerm,
          englishTerm: directEntry.englishTerm,
          ...(directEntry.meshTerm ? { meshTerm: directEntry.meshTerm } : {}),
          synonyms: directEntry.synonyms,
          role: directEntry.role,
        });
        repairActions.push(
          `"${concept.englishTerm}" → "${directEntry.englishTerm}"`
        );
      }
      continue;
    }

    const cleanWords: string[] = [];
    for (const w of words) {
      if (!isLikelySpanishToken(w, fullTokens)) {
        cleanWords.push(w);
        continue;
      }
      const mappedWord = matchTokenInClinicalLexicon(w);
      if (mappedWord) {
        const key = `${mappedWord.role}:${mappedWord.englishTerm.toLowerCase()}`;
        if (!seenEnglish.has(key)) {
          seenEnglish.add(key);
          repairedConcepts.push({
            originalTerm: w,
            englishTerm: mappedWord.englishTerm,
            ...(mappedWord.meshTerm ? { meshTerm: mappedWord.meshTerm } : {}),
            synonyms: mappedWord.synonyms,
            role: mappedWord.role,
          });
          repairActions.push(`"${w}" → "${mappedWord.englishTerm}"`);
        }
      } else {
        droppedSpanishTokens.push(w);
      }
    }

    if (cleanWords.length > 0) {
      const rebuilt = cleanWords.join(' ').trim();
      const key = `${concept.role}:${rebuilt.toLowerCase()}`;
      if (!seenEnglish.has(key) && rebuilt.length >= 3) {
        seenEnglish.add(key);
        repairedConcepts.push({
          ...concept,
          englishTerm: rebuilt,
          synonyms: concept.synonyms.filter(
            (s) =>
              !s
                .split(/\s+/)
                .some((sw) => isLikelySpanishToken(sw, fullTokens))
          ),
        });
        repairActions.push(`"${concept.englishTerm}" → "${rebuilt}"`);
      }
    } else if (droppedSpanishTokens.length > 0) {
      repairActions.push(
        `Eliminado término español sin equivalencia segura en AND: "${concept.englishTerm}"`
      );
    }
  }

  // Salvaguardar acrónimos o epónimos reconocidos presentes en la pregunta original
  const preserved = detectPreservedAcronymsOrProperNames(originalQuestion);
  for (const term of preserved) {
    if (term === 'LCA') continue; // Se traduce a ACL
    const alreadyPresent = repairedConcepts.some(
      (c) =>
        c.englishTerm.toLowerCase().includes(term.toLowerCase()) ||
        c.synonyms.some((s) => s.toLowerCase() === term.toLowerCase())
    );
    if (!alreadyPresent && repairedConcepts.length < 5) {
      repairedConcepts.push({
        originalTerm: term,
        englishTerm: term,
        synonyms: [term],
        role: 'general',
      });
      repairActions.push(`Preservado acrónimo/epónimo clínico "${term}"`);
    }
  }

  return {
    repairedConcepts,
    repairActions,
    droppedSpanishTokens,
  };
}

function buildConceptClausePubMed(concept: ClinicalConcept): string {
  const parts: string[] = [];
  if (concept.meshTerm) {
    parts.push(`"${concept.meshTerm}"[MeSH Terms]`);
  }
  const terms = Array.from(
    new Set([concept.englishTerm, ...concept.synonyms].map((t) => t.trim()).filter(Boolean))
  );
  for (const term of terms.slice(0, 4)) {
    parts.push(`"${term}"[Title/Abstract]`);
  }
  if (parts.length === 0) {
    parts.push(`"${concept.englishTerm}"[Title/Abstract]`);
  }
  return parts.length === 1 ? parts[0] : `(${parts.join(' OR ')})`;
}

function buildConceptClauseEuropePmc(
  concept: ClinicalConcept
): string {
  const terms = Array.from(
    new Set([concept.englishTerm, ...concept.synonyms].map((t) => t.trim()).filter(Boolean))
  ).slice(0, 3);

  const formatted = terms.map((term) => {
    const clean = term.trim();
    if (!clean.includes(' ')) {
      return clean;
    }
    return `"${clean}"`;
  });

  const inner =
    formatted.length <= 1
      ? (formatted[0] ?? `"${concept.englishTerm}"`)
      : `(${formatted.join(' OR ')})`;

  return `(TITLE:${inner} OR ABSTRACT:${inner})`;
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

export const PUBMED_NON_RESEARCH_EXCLUSION =
  'NOT ("Letter"[Publication Type] OR "Comment"[Publication Type] OR "Editorial"[Publication Type] OR "Published Erratum"[Publication Type])';

export function applyPubMedFilters(
  coreQuery: string,
  filters: SearchFilters
): string {
  const parts = [`(${coreQuery.trim()})`];
  const studyFilter = buildPubMedStudyTypeFilter(filters.studyTypes);
  if (studyFilter) parts.push(studyFilter);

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

  const filtered = parts.length === 1 ? parts[0] : parts.join(' AND ');
  if (filtered.includes(PUBMED_NON_RESEARCH_EXCLUSION)) {
    return filtered;
  }
  return `${filtered} ${PUBMED_NON_RESEARCH_EXCLUSION}`;
}

export function applyEuropePmcFilters(
  coreQuery: string,
  filters: SearchFilters
): string {
  const parts = [`(${coreQuery})`];
  const studyFilter = buildEuropePmcStudyTypeFilter(filters.studyTypes);
  if (studyFilter) parts.push(studyFilter);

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

/**
 * Elimina o refina descriptores MeSH demasiado genéricos cuando el concepto representa
 * una sub-modalidad o condición específica (p. ej. "graded exercise", "neuromuscular training",
 * "chronic ankle instability"), evitando que un OR MeSH amplio inunde PubMed con ruido.
 */
export function sanitizeOverBroadConceptMesh(
  concept: ClinicalConcept
): { concept: ClinicalConcept; adjusted: boolean } {
  const combined = `${concept.englishTerm} ${concept.synonyms.join(' ')}`.toLowerCase();
  const mesh = concept.meshTerm?.trim();
  if (!mesh) return { concept, adjusted: false };

  const isSpecificExerciseModality =
    /\b(?:graded|neuromuscular|proprioceptive|sensorimotor|motor control|eccentric|plyometric)\b/.test(
      combined
    );
  if (
    isSpecificExerciseModality &&
    (mesh.toLowerCase() === 'exercise therapy' || mesh.toLowerCase() === 'exercise')
  ) {
    const { meshTerm: _omitted, ...rest } = concept;
    void _omitted;
    return { concept: rest, adjusted: true };
  }

  if (
    /\bankle instability\b|\bfunctional ankle instability\b|\bchronic ankle instability\b/.test(
      combined
    ) &&
    (mesh.toLowerCase() === 'ankle injuries' || mesh.toLowerCase() === 'ankle joint')
  ) {
    return {
      concept: { ...concept, meshTerm: 'Joint Instability' },
      adjusted: true,
    };
  }

  if (
    /\bmusculoskeletal pain\b/.test(combined) &&
    mesh.toLowerCase() === 'chronic pain'
  ) {
    return {
      concept: { ...concept, meshTerm: 'Musculoskeletal Pain' },
      adjusted: true,
    };
  }

  return { concept, adjusted: false };
}

export function buildQueriesFromConcepts(
  concepts: ClinicalConcept[],
  filters: SearchFilters,
  fallbackEnglishQuery = ''
): {
  pubmedQuery: string;
  europePmcQuery: string;
  openAlexQuery: string;
  englishQuery: string;
} {
  const roleOrder: Record<ClinicalConcept['role'], number> = {
    population: 0,
    intervention: 1,
    comparator: 2,
    general: 3,
    outcome: 4,
  };

  const ordered = [...concepts]
    .map((c) => sanitizeOverBroadConceptMesh(c).concept)
    .sort((a, b) => roleOrder[a.role] - roleOrder[b.role])
    .slice(0, 5);

  const coreOnly = ordered.filter(
    (c) =>
      c.role === 'population' ||
      c.role === 'intervention' ||
      c.role === 'comparator'
  );
  // En Europe PMC (sin expansión MeSH), exigir además un desenlace genérico en AND
  // provoca 0 resultados; cuando ya hay >=2 conceptos nucleares, acotamos Europe PMC a P+I(+C).
  const europeConcepts = coreOnly.length >= 2 ? coreOnly : ordered;

  const pubmedCore =
    ordered.length > 0
      ? ordered.map(buildConceptClausePubMed).join(' AND ')
      : `"${fallbackEnglishQuery.trim()}"[Title/Abstract]`;

  const europeCore =
    europeConcepts.length > 0
      ? europeConcepts.map((c) => buildConceptClauseEuropePmc(c)).join(' AND ')
      : `(TITLE:"${fallbackEnglishQuery.trim()}" OR ABSTRACT:"${fallbackEnglishQuery.trim()}")`;

  const englishQuery =
    ordered.length > 0
      ? ordered.map((c) => c.englishTerm).join(' ').trim()
      : fallbackEnglishQuery.trim();

  const hasFilters =
    filters.studyTypes.length > 0 ||
    filters.yearFrom !== undefined ||
    filters.yearTo !== undefined ||
    filters.openAccessOnly;

  return {
    pubmedQuery: applyPubMedFilters(pubmedCore, filters),
    europePmcQuery: hasFilters
      ? applyEuropePmcFilters(europeCore, filters)
      : europeCore,
    openAlexQuery: englishQuery,
    englishQuery,
  };
}

export interface RetrievalQualityAssessment {
  needsRepair: boolean;
  reason: string | null;
  top5RelevantCount: number;
  top5RelevantRatio: number;
  hasZeroHitPrimarySource: boolean;
  overBroadRisk: boolean;
}

const GENERIC_OUTCOME_WORDS = new Set([
  'pain',
  'function',
  'functional',
  'physical',
  'disability',
  'effect',
  'effectiveness',
  'efficacy',
  'treatment',
  'therapy',
  'outcomes',
  'outcome',
  'prevention',
  'injury',
  'injuries',
  'exercise',
  'training',
  'chronic',
  'acute',
  'muscle',
  'joint',
  'syndrome',
  'patients',
  'rehabilitation',
  'musculoskeletal',
]);

/**
 * Evalúa si los resultados recuperados y ordenados responden léxicamente
 * a los conceptos PICO clave (población + intervención/comparador) o si la
 * consulta fue demasiado restrictiva / genérica.
 */
export function assessRetrievalQuality(
  studies: NormalizedStudy[],
  strategy: ClinicalSearchStrategy,
  sourceAudits: SourceAuditEntry[]
): RetrievalQualityAssessment {
  const hasZeroHitPrimarySource = sourceAudits.some(
    (s) =>
      (s.source === 'pubmed' || s.source === 'europe_pmc') &&
      s.status === 'success' &&
      s.fetchedCount === 0
  );

  const coreConcepts = strategy.concepts.filter(
    (c) => c.role === 'population' || c.role === 'intervention' || c.role === 'comparator'
  );
  const anchorConcepts = coreConcepts.length > 0 ? coreConcepts : strategy.concepts;

  const anchorGroups = anchorConcepts
    .map((c) => {
      const allTokens = [c.englishTerm, ...c.synonyms]
        .flatMap((v) => normalizeAsciiLower(v).split(/\s+/))
        .filter((t) => t.length >= 4);
      const distinctive = allTokens.filter((t) => !GENERIC_OUTCOME_WORDS.has(t));
      return Array.from(new Set(distinctive.length > 0 ? distinctive : allTokens));
    })
    .filter((g) => g.length > 0);

  const top5 = studies.slice(0, 5);
  let top5RelevantCount = 0;

  for (const study of top5) {
    const haystack = normalizeAsciiLower(
      `${study.title} ${study.abstract ?? ''}`
    );
    if (anchorGroups.length === 0) {
      top5RelevantCount++;
      continue;
    }
    const matchedGroups = anchorGroups.filter((group) =>
      group.some((token) => haystack.includes(token))
    ).length;

    const minRequired = anchorGroups.length >= 2 ? 2 : 1;
    if (matchedGroups >= minRequired) {
      top5RelevantCount++;
    }
  }

  const top5RelevantRatio =
    top5.length > 0 ? top5RelevantCount / top5.length : 0;

  const pubmedTotal =
    sourceAudits.find((s) => s.source === 'pubmed')?.totalFound ?? 0;
  const europeTotal =
    sourceAudits.find((s) => s.source === 'europe_pmc')?.totalFound ?? 0;
  const overBroadRisk =
    Math.max(pubmedTotal, europeTotal) > 5000 && top5RelevantRatio < 0.6;

  if (studies.length === 0) {
    return {
      needsRepair: true,
      reason: 'Ninguna fuente devolvió estudios para la consulta inicial.',
      top5RelevantCount: 0,
      top5RelevantRatio: 0,
      hasZeroHitPrimarySource,
      overBroadRisk: false,
    };
  }

  if (top5RelevantRatio < 0.4) {
    return {
      needsRepair: true,
      reason: `Baja pertinencia léxica en Top-5 (${Math.round(top5RelevantRatio * 100)}%) respecto a los conceptos PICO clave.`,
      top5RelevantCount,
      top5RelevantRatio,
      hasZeroHitPrimarySource,
      overBroadRisk,
    };
  }

  if (hasZeroHitPrimarySource && (top5.length < 5 || top5RelevantRatio < 0.8)) {
    return {
      needsRepair: true,
      reason:
        'Al menos una fuente científica principal devolvió 0 resultados y la pertinencia/cobertura inicial requiere reparación.',
      top5RelevantCount,
      top5RelevantRatio,
      hasZeroHitPrimarySource,
      overBroadRisk,
    };
  }

  if (overBroadRisk) {
    return {
      needsRepair: true,
      reason:
        'La consulta inicial recuperó un volumen muy amplio con baja especificidad PICO en Top-5.',
      top5RelevantCount,
      top5RelevantRatio,
      hasZeroHitPrimarySource,
      overBroadRisk,
    };
  }

  return {
    needsRepair: false,
    reason: null,
    top5RelevantCount,
    top5RelevantRatio,
    hasZeroHitPrimarySource,
    overBroadRisk,
  };
}

/**
 * Construye una reparación progresiva y controlada que SIEMPRE preserva la
 * población/patología y la intervención o comparador núcleo antes de relajar
 * desenlaces secundarios o comparadores terciarios.
 */
export function buildControlledRepairStrategy(
  strategy: ClinicalSearchStrategy,
  filters: SearchFilters,
  reason: string,
  stepNumber = 1
): {
  repairedConcepts: ClinicalConcept[];
  pubmedQuery: string;
  europePmcQuery: string;
  openAlexQuery: string;
  englishQuery: string;
  step: SearchRepairStep;
} {
  const populations = strategy.concepts.filter((c) => c.role === 'population');
  const interventions = strategy.concepts.filter((c) => c.role === 'intervention');
  const comparators = strategy.concepts.filter((c) => c.role === 'comparator');
  const generals = strategy.concepts.filter((c) => c.role === 'general');

  let kept: ClinicalConcept[] = [];
  let action = '';

  if (stepNumber === 1) {
    // Paso 1: Preservar población + intervención + comparador; retirar outcomes/ruido general
    kept = [...populations, ...interventions, ...comparators];
    if (kept.length === 0) {
      kept = [...generals].slice(0, 3);
    }
    action =
      'Se conservaron población, intervención y comparador clínico, retirando desenlaces genéricos o modificadores restrictivos.';
  } else {
    // Paso 2 (más amplio pero específico): población principal + intervención principal
    // (o comparador), nunca reduciendo a términos aislados tipo "exercise pain".
    if (populations.length > 0 && (interventions.length > 0 || comparators.length > 0)) {
      kept = [
        populations[0],
        interventions[0] ?? comparators[0],
      ];
      action =
        'Se mantuvo la pareja nuclear Población + Intervención con sus sinónimos y términos MeSH, ampliando comparadores adicionales.';
    } else {
      kept = strategy.concepts.slice(0, 2);
      action = 'Se conservaron los dos conceptos clínicos principales.';
    }
  }

  // En reparación controlada para comparadores quirúrgicos o múltiples sinónimos,
  // combinamos intervención OR comparador cuando hay población fija para no perder estudios de un brazo.
  const built = buildQueriesFromConcepts(
    kept,
    filters,
    strategy.englishQuery || strategy.originalQuestion
  );

  // En reparación de paso >=2 si hay población + (intervención y comparador), usar P AND (I OR C)
  let pubmedQuery = built.pubmedQuery;
  let europePmcQuery = built.europePmcQuery;

  if (
    stepNumber >= 1 &&
    populations.length > 0 &&
    interventions.length > 0 &&
    comparators.length > 0
  ) {
    const popQuery = buildConceptClausePubMed(
      sanitizeOverBroadConceptMesh(populations[0]).concept
    );
    const intOrCompConcepts = [interventions[0], comparators[0]];
    const intOrCompPubMed = intOrCompConcepts
      .map((c) => buildConceptClausePubMed(c))
      .join(' OR ');
    const corePubMed = `${popQuery} AND (${intOrCompPubMed})`;

    const popEurope = buildQueriesFromConcepts([populations[0]], {
      studyTypes: [],
      openAccessOnly: false,
    }).europePmcQuery;
    const intEurope = buildConceptClauseEuropePmc(interventions[0]);
    const compEurope = buildConceptClauseEuropePmc(comparators[0]);
    const coreEurope = `${popEurope} AND (${intEurope} OR ${compEurope})`;

    const hasFilters =
      filters.studyTypes.length > 0 ||
      filters.yearFrom !== undefined ||
      filters.yearTo !== undefined ||
      filters.openAccessOnly;

    pubmedQuery = applyPubMedFilters(corePubMed, filters);
    europePmcQuery = hasFilters
      ? applyEuropePmcFilters(coreEurope, filters)
      : coreEurope;
    action =
      'Se mantuvo la población clínica fija y se combinaron intervención y comparador con operador OR para evitar consultas excesivamente restrictivas.';
  }

  return {
    repairedConcepts: kept,
    pubmedQuery,
    europePmcQuery,
    openAlexQuery: built.openAlexQuery,
    englishQuery: built.englishQuery,
    step: {
      step: stepNumber,
      stage: stepNumber === 1 ? 'source_zero_hits' : 'low_top5_relevance',
      reason,
      action,
      englishQuery: built.englishQuery,
      pubmedQuery,
      europePmcQuery,
      openAlexQuery: built.openAlexQuery,
    },
  };
}
