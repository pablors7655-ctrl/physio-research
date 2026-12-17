import type {
  CriticalAppraisalDomainSlot,
  CriticalAppraisalFrameworkSlot,
  StudyDesignCategory,
  StudyEvaluation,
} from '@/lib/types';

interface ClassificationInput {
  title: string;
  abstract: string | null;
  publicationTypes: string[];
}

const DESIGN_LABELS: Record<StudyDesignCategory, string> = {
  systematic_review: 'Revisión sistemática / Meta-análisis',
  randomized_controlled_trial: 'Ensayo clínico aleatorizado (ECA)',
  clinical_trial: 'Ensayo clínico',
  clinical_guideline: 'Guía de práctica clínica',
  observational: 'Estudio observacional',
  case_report: 'Reporte / Serie de casos',
  protocol: 'Protocolo de estudio',
  preprint: 'Preprint',
  unknown: 'Diseño no especificado',
};

const FRAMEWORK_DOMAINS: Record<
  CriticalAppraisalFrameworkSlot['framework'],
  Array<{ id: string; name: string }>
> = {
  'RoB 2': [
    { id: 'D1', name: 'Proceso de aleatorización y ocultación de la asignación' },
    { id: 'D2', name: 'Desviaciones respecto a las intervenciones previstas' },
    { id: 'D3', name: 'Datos de resultados faltantes' },
    { id: 'D4', name: 'Medición del desenlace' },
    { id: 'D5', name: 'Selección del resultado reportado' },
  ],
  'ROBINS-I': [
    { id: 'D1', name: 'Sesgo por factores de confusión' },
    { id: 'D2', name: 'Sesgo en la selección de participantes' },
    { id: 'D3', name: 'Sesgo en la clasificación de las intervenciones' },
    { id: 'D4', name: 'Desviaciones de las intervenciones previstas' },
    { id: 'D5', name: 'Sesgo por datos faltantes' },
    { id: 'D6', name: 'Sesgo en la medición de desenlaces' },
    { id: 'D7', name: 'Sesgo en la selección del resultado reportado' },
  ],
  'AMSTAR 2': [
    { id: 'I2', name: 'Protocolo registrado a priori (PICO y métodos)' },
    { id: 'I4', name: 'Estrategia de búsqueda bibliográfica exhaustiva' },
    { id: 'I7', name: 'Listado y justificación de estudios excluidos' },
    { id: 'I9', name: 'Evaluación del riesgo de sesgo en estudios incluidos' },
    { id: 'I11', name: 'Métodos estadísticos adecuados en meta-análisis' },
    { id: 'I13', name: 'Consideración del riesgo de sesgo al interpretar resultados' },
    { id: 'I15', name: 'Evaluación del sesgo de publicación' },
  ],
  GRADE: [
    { id: 'G1', name: 'Riesgo de sesgo' },
    { id: 'G2', name: 'Inconsistencia entre estudios' },
    { id: 'G3', name: 'Evidencia indirecta' },
    { id: 'G4', name: 'Imprecisión de los estimadores' },
    { id: 'G5', name: 'Sesgo de publicación' },
  ],
};

const FRAMEWORK_TARGET_DESCRIPTIONS: Record<
  CriticalAppraisalFrameworkSlot['framework'],
  string
> = {
  'RoB 2': 'Ensayos clínicos aleatorizados (ECA)',
  'ROBINS-I': 'Estudios no aleatorizados de intervenciones',
  'AMSTAR 2': 'Revisiones sistemáticas y meta-análisis',
  GRADE: 'Certeza global del cuerpo de evidencia por desenlace',
};

function createUnassessedDomains(
  framework: CriticalAppraisalFrameworkSlot['framework']
): CriticalAppraisalDomainSlot[] {
  return FRAMEWORK_DOMAINS[framework].map((d) => ({
    id: d.id,
    name: d.name,
    judgment: 'not_assessed',
    rationale: null,
  }));
}

function buildCriticalAppraisalSlots(
  design: StudyDesignCategory
): StudyEvaluation['criticalAppraisal'] {
  const createSlot = (
    framework: CriticalAppraisalFrameworkSlot['framework'],
    applicableToDesign: boolean
  ): CriticalAppraisalFrameworkSlot => ({
    framework,
    targetDesignDescription: FRAMEWORK_TARGET_DESCRIPTIONS[framework],
    status: applicableToDesign ? 'requires_full_text' : 'not_assessed',
    applicableToDesign,
    overallRating: null,
    domains: createUnassessedDomains(framework),
    note: applicableToDesign
      ? 'Evaluación formal pendiente: requiere lectura íntegra del texto completo y valoración clínica estructurada (sin puntuaciones automáticas ni simuladas).'
      : 'Marco preparado en la arquitectura; no aplicable de forma primaria a este diseño o pendiente de clasificación.',
  });

  return {
    rob2: createSlot('RoB 2', design === 'randomized_controlled_trial'),
    robinsI: createSlot(
      'ROBINS-I',
      design === 'clinical_trial' || design === 'observational'
    ),
    amstar2: createSlot('AMSTAR 2', design === 'systematic_review'),
    grade: createSlot('GRADE', design !== 'unknown' && design !== 'protocol'),
  };
}

/**
 * Clasifica el diseño de estudio a partir de tipos de publicación oficiales
 * (PubMed/Europe PMC) y, de forma secundaria y transparente, mediante indicios
 * explícitos en título o abstract. Nunca genera puntuaciones metodológicas ficticias.
 */
export function evaluateStudyMetadata(
  input: ClassificationInput
): StudyEvaluation {
  const normalizedPubTypes = input.publicationTypes.map((pt) =>
    pt.trim().toLowerCase()
  );

  const matchPubType = (patterns: string[]): string[] =>
    input.publicationTypes.filter((_, idx) =>
      patterns.some((pattern) => normalizedPubTypes[idx]?.includes(pattern))
    );

  // 1. Guías de práctica clínica
  const guidelineTypes = matchPubType([
    'practice guideline',
    'guideline',
    'consensus development conference',
  ]);
  if (guidelineTypes.length > 0) {
    return buildEvaluation(
      'clinical_guideline',
      'official_publication_type',
      guidelineTypes
    );
  }

  // 2. Revisiones sistemáticas y meta-análisis
  const systematicReviewTypes = matchPubType([
    'systematic review',
    'meta-analysis',
    'network meta-analysis',
    'cochrane database syst rev',
  ]);
  if (systematicReviewTypes.length > 0) {
    return buildEvaluation(
      'systematic_review',
      'official_publication_type',
      systematicReviewTypes
    );
  }

  // 3. Ensayos clínicos aleatorizados
  const rctTypes = matchPubType([
    'randomized controlled trial',
    'pragmatic clinical trial',
    'equivalence trial',
  ]);
  if (rctTypes.length > 0) {
    return buildEvaluation(
      'randomized_controlled_trial',
      'official_publication_type',
      rctTypes
    );
  }

  // 4. Otros ensayos clínicos
  const clinicalTrialTypes = matchPubType([
    'clinical trial',
    'controlled clinical trial',
    'adaptive clinical trial',
  ]);
  if (clinicalTrialTypes.length > 0) {
    return buildEvaluation(
      'clinical_trial',
      'official_publication_type',
      clinicalTrialTypes
    );
  }

  // 5. Estudios observacionales
  const observationalTypes = matchPubType([
    'observational study',
    'cohort study',
    'case-control studies',
    'cross-sectional studies',
    'multicenter study',
    'comparative study',
  ]);
  if (observationalTypes.length > 0) {
    return buildEvaluation(
      'observational',
      'official_publication_type',
      observationalTypes
    );
  }

  // 6. Reportes de caso
  const caseTypes = matchPubType(['case reports']);
  if (caseTypes.length > 0) {
    return buildEvaluation(
      'case_report',
      'official_publication_type',
      caseTypes
    );
  }

  // 7. Preprints
  const preprintTypes = matchPubType(['preprint']);
  if (preprintTypes.length > 0) {
    return buildEvaluation('preprint', 'official_publication_type', preprintTypes);
  }

  // 8. Indicios explícitos en título / abstract (solo cuando los metadatos oficiales no bastan)
  const combinedText = `${input.title} ${input.abstract ?? ''}`.toLowerCase();

  if (
    /\b(study protocol|protocol for a randomized|trial protocol)\b/.test(
      combinedText
    )
  ) {
    return buildEvaluation('protocol', 'title_abstract_cue', []);
  }

  if (
    /\b(clinical practice guideline|practice guideline|consensus statement)\b/.test(
      input.title.toLowerCase()
    )
  ) {
    return buildEvaluation('clinical_guideline', 'title_abstract_cue', []);
  }

  if (
    /\b(systematic review|meta-analysis|umbrella review|scoping review)\b/.test(
      input.title.toLowerCase()
    )
  ) {
    return buildEvaluation('systematic_review', 'title_abstract_cue', []);
  }

  if (
    /\b(randomized controlled trial|randomised controlled trial|double-blind randomized|single-blind randomized)\b/.test(
      combinedText
    )
  ) {
    return buildEvaluation(
      'randomized_controlled_trial',
      'title_abstract_cue',
      []
    );
  }

  if (/\b(clinical trial|quasi-experimental|non-randomized trial)\b/.test(combinedText)) {
    return buildEvaluation('clinical_trial', 'title_abstract_cue', []);
  }

  if (
    /\b(cohort study|cross-sectional study|case-control study|retrospective study|prospective observational)\b/.test(
      combinedText
    )
  ) {
    return buildEvaluation('observational', 'title_abstract_cue', []);
  }

  if (/\b(case report|case series)\b/.test(input.title.toLowerCase())) {
    return buildEvaluation('case_report', 'title_abstract_cue', []);
  }

  return buildEvaluation('unknown', 'insufficient_data', []);
}

function buildEvaluation(
  studyDesign: StudyDesignCategory,
  classificationBasis: StudyEvaluation['classificationBasis'],
  matchedPublicationTypes: string[]
): StudyEvaluation {
  return {
    studyDesign,
    studyDesignLabel: DESIGN_LABELS[studyDesign],
    classificationBasis,
    matchedPublicationTypes,
    criticalAppraisal: buildCriticalAppraisalSlots(studyDesign),
  };
}
