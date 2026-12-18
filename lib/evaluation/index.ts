import type {
  CriticalAppraisalDomainSlot,
  CriticalAppraisalEvidenceSource,
  CriticalAppraisalFrameworkSlot,
  CriticalAppraisalHumanReviewStatus,
  FullTextSection,
  NormalizedStudy,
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
    evidenceSource: 'none',
    sourceCue: null,
    sourceSection: null,
    uncertaintyNote:
      'Pendiente de revisión clínica humana; no se emiten juicios automáticos ni definitivos.',
    humanReviewStatus: 'pending_human_review',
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
    humanReviewStatus: 'pending_human_review',
    evidenceSource: 'none',
    uncertaintyNote: applicableToDesign
      ? 'Sin juicio definitivo: la evaluación metodológica requiere revisión humana sobre el texto fuente.'
      : 'Marco no aplicable de forma primaria al diseño clasificado; pendiente de confirmación humana.',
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

const DOMAIN_CUE_PATTERNS: Record<string, RegExp> = {
  // RoB 2
  'RoB 2:D1': /\b(?:randomi[sz]ed|randomi[sz]ation|allocation\s+concealment|sealed\s+envelopes?|computer[- ]generated)\b/i,
  'RoB 2:D2': /\b(?:blind(?:ed|ing)?|mask(?:ed|ing)|sham|placebo|adherence|compliance|protocol\s+deviation)\b/i,
  'RoB 2:D3': /\b(?:dropout|drop-out|attrition|lost\s+to\s+follow-?up|missing\s+data|intention[- ]to[- ]treat|itt)\b/i,
  'RoB 2:D4': /\b(?:outcome\s+assessor|blinded\s+assessor|vas|nrs|ndi|odi|visa-p|visa-a|spadi|fiq|prtee)\b/i,
  'RoB 2:D5': /\b(?:registered|clinicaltrials\.gov|prospero|isrctn|actrn|pre[- ]specified|primary\s+outcome)\b/i,
  // ROBINS-I
  'ROBINS-I:D1': /\b(?:confound(?:ing|ers?)|baseline\s+differences?|propensity|adjusted\s+for|multivariable)\b/i,
  'ROBINS-I:D2': /\b(?:inclusion\s+criteria|exclusion\s+criteria|recruited|consecutive|selection\s+bias)\b/i,
  'ROBINS-I:D3': /\b(?:intervention\s+group|control\s+group|dosage|sessions?|frequency|protocol)\b/i,
  'ROBINS-I:D4': /\b(?:co-?interventions?|adherence|crossover|compliance)\b/i,
  'ROBINS-I:D5': /\b(?:missing\s+data|follow-?up|attrition|complete[- ]case)\b/i,
  'ROBINS-I:D6': /\b(?:outcome\s+measure|assessor|self[- ]reported|blinded)\b/i,
  'ROBINS-I:D7': /\b(?:primary\s+outcome|secondary\s+outcome|registered|protocol)\b/i,
  // AMSTAR 2
  'AMSTAR 2:I2': /\b(?:prospero|prisma|protocol\s+regist|a\s+priori|pico)\b/i,
  'AMSTAR 2:I4': /\b(?:pubmed|medline|embase|cochrane|pedro|cinahl|scopus|search\s+strategy)\b/i,
  'AMSTAR 2:I7': /\b(?:excluded\s+studies|reasons\s+for\s+exclusion|flow\s+diagram|prisma\s+flow)\b/i,
  'AMSTAR 2:I9': /\b(?:risk\s+of\s+bias|rob\s*2|pedro\s+scale|cochrane\s+risk|newcastle[- ]ottawa|amstar)\b/i,
  'AMSTAR 2:I11': /\b(?:meta-?analys|random[- ]effects|fixed[- ]effects|heterogeneity|i2|i\^2)\b/i,
  'AMSTAR 2:I13': /\b(?:risk\s+of\s+bias|sensitivity\s+analysis|certainty\s+of\s+evidence|low\s+quality)\b/i,
  'AMSTAR 2:I15': /\b(?:publication\s+bias|funnel\s+plot|egger)\b/i,
  // GRADE
  'GRADE:G1': /\b(?:risk\s+of\s+bias|blinding|allocation|methodological\s+limitations?)\b/i,
  'GRADE:G2': /\b(?:heterogeneity|inconsistenc|i2|i\^2|divergent|conflicting)\b/i,
  'GRADE:G3': /\b(?:indirectness|indirect\s+evidence|subgroup|healthy\s+volunteers|generalizability)\b/i,
  'GRADE:G4': /\b(?:confidence\s+interval|ci|sample\s+size|imprecision|small\s+sample|n\s*=\s*\d+)\b/i,
  'GRADE:G5': /\b(?:publication\s+bias|funnel\s+plot|egger|small[- ]study)\b/i,
};

function findLiteralCueForDomain(
  framework: CriticalAppraisalFrameworkSlot['framework'],
  domainId: string,
  segments: Array<{ section: string | null; text: string }>
): { cue: string; section: string | null } | null {
  const pattern = DOMAIN_CUE_PATTERNS[`${framework}:${domainId}`];
  if (!pattern) return null;

  for (const seg of segments) {
    const sentences = seg.text
      .split(/(?<=[.!?])\s+|\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 18);

    for (const sentence of sentences) {
      if (pattern.test(sentence)) {
        const clipped =
          sentence.length > 210 ? `${sentence.slice(0, 207).trimEnd()}...` : sentence;
        return { cue: clipped, section: seg.section };
      }
    }
  }
  return null;
}

/**
 * Construye una estructura asistida y revisable para RoB 2, ROBINS-I, AMSTAR 2 y GRADE
 * a partir del contenido real consultado (metadatos, abstract o texto completo abierto).
 * Nunca inventa puntuaciones ni convierte indicios literales en juicios definitivos.
 */
export function buildAssistedCriticalAppraisalScaffold(
  study: NormalizedStudy,
  fullTextSections: FullTextSection[] = []
): StudyEvaluation['criticalAppraisal'] {
  const hasFullText =
    study.consultationScope === 'full_text_open' && fullTextSections.length > 0;
  const hasAbstract = Boolean(study.hasAbstract && study.abstract?.trim());

  const evidenceSource: CriticalAppraisalEvidenceSource = hasFullText
    ? 'full_text_open'
    : hasAbstract
      ? 'abstract_only'
      : 'metadata_only';

  const segments: Array<{ section: string | null; text: string }> = hasFullText
    ? fullTextSections.map((sec) => ({
        section: sec.heading || null,
        text: sec.text,
      }))
    : hasAbstract
      ? [{ section: 'Abstract', text: study.abstract ?? '' }]
      : [];

  const sourceUncertaintyByScope: Record<CriticalAppraisalEvidenceSource, string> = {
    none: 'Sin contenido textual analizado; requiere revisión humana completa.',
    metadata_only:
      'Solo metadatos disponibles: imposible fundamentar dominios metodológicos sin acceder al texto completo.',
    abstract_only:
      'Solo abstract consultado: los fragmentos literales son orientativos y NO permiten emitir juicios definitivos sin texto completo y revisión humana.',
    full_text_open:
      'Texto completo abierto disponible: los indicios literales sirven de apoyo asistido al revisor; la calificación final requiere verificación humana explícita.',
  };

  const enrichSlot = (
    slot: CriticalAppraisalFrameworkSlot
  ): CriticalAppraisalFrameworkSlot => {
    const domains: CriticalAppraisalDomainSlot[] = slot.domains.map((domain) => {
      if (!slot.applicableToDesign || segments.length === 0) {
        return {
          ...domain,
          judgment: domain.judgment ?? 'not_assessed',
          rationale: domain.rationale ?? null,
          evidenceSource,
          sourceCue: null,
          sourceSection: null,
          uncertaintyNote: slot.applicableToDesign
            ? sourceUncertaintyByScope[evidenceSource]
            : 'Marco no aplicable de forma primaria al diseño detectado.',
          humanReviewStatus: domain.humanReviewStatus ?? 'pending_human_review',
        };
      }

      const found = findLiteralCueForDomain(slot.framework, domain.id, segments);
      return {
        ...domain,
        judgment: domain.judgment ?? 'not_assessed',
        rationale: domain.rationale ?? null,
        evidenceSource,
        sourceCue: found?.cue ?? null,
        sourceSection: found?.section ?? null,
        uncertaintyNote: found
          ? evidenceSource === 'full_text_open'
            ? 'Indicio literal localizado en texto completo abierto; juicio provisional pendiente de validación humana.'
            : 'Indicio parcial procedente solo de abstract; requiere contraste con el texto completo.'
          : 'No se localizó indicio literal específico en la fuente consultada; requiere lectura manual.',
        humanReviewStatus: domain.humanReviewStatus ?? 'pending_human_review',
      };
    });

    return {
      ...slot,
      overallRating: null,
      evidenceSource,
      humanReviewStatus: slot.humanReviewStatus ?? 'pending_human_review',
      uncertaintyNote: slot.applicableToDesign
        ? sourceUncertaintyByScope[evidenceSource]
        : 'Marco no aplicable de forma primaria al diseño detectado; revisar si procede reclasificación.',
      domains,
    };
  };

  const base = study.evaluation.criticalAppraisal;
  return {
    rob2: enrichSlot(base.rob2),
    robinsI: enrichSlot(base.robinsI),
    amstar2: enrichSlot(base.amstar2),
    grade: enrichSlot(base.grade),
  };
}

export interface HumanCriticalAppraisalReviewInput {
  domainUpdates?: Array<{
    id: string;
    judgment: CriticalAppraisalDomainSlot['judgment'];
    rationale: string | null;
  }>;
  overallRating?: CriticalAppraisalFrameworkSlot['overallRating'];
  reviewerNote?: string;
  markVerified?: boolean;
}

/**
 * Registra una revisión humana explícita sobre un marco metodológico preparado
 * sin permitir que indicios no verificados se marquen como definitivos.
 */
export function applyHumanCriticalAppraisalReview(
  appraisal: StudyEvaluation['criticalAppraisal'],
  frameworkKey: keyof StudyEvaluation['criticalAppraisal'],
  review: HumanCriticalAppraisalReviewInput
): StudyEvaluation['criticalAppraisal'] {
  const target = appraisal[frameworkKey];
  const updatesById = new Map(
    (review.domainUpdates ?? []).map((u) => [u.id, u])
  );
  const nextStatus: CriticalAppraisalHumanReviewStatus = review.markVerified
    ? 'human_verified'
    : 'in_review';

  const updatedDomains = target.domains.map((domain) => {
    const upd = updatesById.get(domain.id);
    if (!upd) return domain;
    return {
      ...domain,
      judgment: upd.judgment,
      rationale: upd.rationale,
      humanReviewStatus: nextStatus,
    };
  });

  const updatedSlot: CriticalAppraisalFrameworkSlot = {
    ...target,
    status: review.markVerified ? 'human_reviewed' : target.status,
    overallRating: review.markVerified ? (review.overallRating ?? null) : null,
    humanReviewStatus: nextStatus,
    note: review.reviewerNote?.trim() || target.note,
    domains: updatedDomains,
  };

  return {
    ...appraisal,
    [frameworkKey]: updatedSlot,
  };
}
