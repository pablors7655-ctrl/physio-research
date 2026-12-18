import { z } from 'zod';

export const HumanReviewStatusSchema = z.enum([
  'pending_human_review',
  'in_progress',
  'reviewed',
  'pending',
  'approved',
  'needs_corrections',
]);
export type HumanReviewStatus = z.infer<typeof HumanReviewStatusSchema>;

export type WorkflowReviewState =
  | 'pending_human_review'
  | 'in_progress'
  | 'reviewed';

export function normalizeWorkflowReviewState(
  status: HumanReviewStatus
): WorkflowReviewState {
  switch (status) {
    case 'in_progress':
      return 'in_progress';
    case 'reviewed':
    case 'approved':
    case 'needs_corrections':
      return 'reviewed';
    case 'pending':
    case 'pending_human_review':
      return 'pending_human_review';
  }
}

export const RubricDimensionKeySchema = z.enum([
  'pertinencia_clinica',
  'exactitud_factual',
  'fidelidad_estadistica',
  'calidad_metodologica',
  'trazabilidad',
  'aplicabilidad_clinica',
]);
export type RubricDimensionKey = z.infer<typeof RubricDimensionKeySchema>;

export const RubricRatingSchema = z.enum([
  'adecuada',
  'parcialmente_adecuada',
  'inadecuada',
]);
export type RubricRating = z.infer<typeof RubricRatingSchema>;

export const RUBRIC_RATING_SCALE: ReadonlyArray<{
  value: RubricRating;
  score: 2 | 1 | 0;
  label: string;
  description: string;
}> = [
  {
    value: 'adecuada',
    score: 2,
    label: 'Adecuada (2/2)',
    description: 'Cumple fielmente el criterio clínico y metodológico sin desviaciones relevantes.',
  },
  {
    value: 'parcialmente_adecuada',
    score: 1,
    label: 'Parcialmente adecuada (1/2)',
    description: 'Presenta matices, imprecisiones menores o lagunas que requieren cautela.',
  },
  {
    value: 'inadecuada',
    score: 0,
    label: 'Inadecuada (0/2)',
    description: 'Contiene errores graves, omisiones críticas o afirmaciones no respaldadas.',
  },
];

export function getRubricRatingMeta(rating: RubricRating | null) {
  return RUBRIC_RATING_SCALE.find((item) => item.value === rating) ?? null;
}

export const ErrorSeveritySchema = z.enum([
  'low',
  'moderate',
  'high',
  'critical',
]);
export type ErrorSeverity = z.infer<typeof ErrorSeveritySchema>;

export const VALIDATION_ERROR_SEVERITIES: ReadonlyArray<{
  key: ErrorSeverity;
  label: string;
  description: string;
}> = [
  { key: 'low', label: 'Baja', description: 'Matiz menor de redacción o formato sin impacto clínico.' },
  { key: 'moderate', label: 'Moderada', description: 'Imprecisión metodológica o ausencia de detalle relevante.' },
  { key: 'high', label: 'Alta', description: 'Distorsión relevante de resultados, escala o trazabilidad.' },
  { key: 'critical', label: 'Crítica', description: 'Error grave con riesgo clínico directo, cifra falsa o inversión de resultado.' },
];

export const ValidationErrorTypeSchema = z.enum([
  'cita_inexistente',
  'estudio_mal_identificado',
  'interpretacion_incorrecta',
  'error_estadistico',
  'extrapolacion',
  'confusion_asociacion_causalidad',
  'recomendacion_sin_respaldo',
  'evidencia_indirecta_como_directa',
  'omision_limitaciones',
  'aplicabilidad_clinica_incorrecta',
  'confusion_estadistica_relevancia',
  'confusion_abstract_texto_completo',
  'estudio_irrelevante',
  'referencia_incorrecta',
  'afirmacion_sin_respaldo',
  'otros',
]);
export type ValidationErrorType = z.infer<typeof ValidationErrorTypeSchema>;

export interface RubricDimensionDefinition {
  key: RubricDimensionKey;
  label: string;
  description: string;
}

export const HUMAN_RUBRIC_DIMENSIONS: RubricDimensionDefinition[] = [
  {
    key: 'pertinencia_clinica',
    label: '1. Pertinencia clínica',
    description:
      'Los estudios recuperados responden realmente a la pregunta clínica planteada (población, intervención y comparador).',
  },
  {
    key: 'exactitud_factual',
    label: '2. Exactitud factual',
    description:
      'La síntesis representa correctamente los resultados de los estudios sin distorsionar ni invertir conclusiones.',
  },
  {
    key: 'fidelidad_estadistica',
    label: '3. Fidelidad estadística',
    description:
      'Tamaños del efecto, intervalos de confianza, valores p y unidades se reproducen fielmente sin inventar MCID.',
  },
  {
    key: 'calidad_metodologica',
    label: '4. Calidad metodológica',
    description:
      'El diseño del estudio y las limitaciones se describen adecuadamente sin simular puntuaciones RoB 2 / AMSTAR 2 / GRADE.',
  },
  {
    key: 'trazabilidad',
    label: '5. Trazabilidad de las afirmaciones',
    description:
      'Cada afirmación importante está respaldada por una fuente identificable, existente y pertinente dentro de la búsqueda.',
  },
  {
    key: 'aplicabilidad_clinica',
    label: '6. Aplicabilidad clínica',
    description:
      'Las conclusiones no exceden lo que permite la población, intervención, comparador y seguimiento estudiados.',
  },
];

export interface ValidationErrorTypeDefinition {
  key: ValidationErrorType;
  label: string;
  description: string;
}

export const VALIDATION_ERROR_TYPES: ValidationErrorTypeDefinition[] = [
  {
    key: 'cita_inexistente',
    label: 'Cita inexistente',
    description: 'Se alude a una referencia, estudio o dato que no existe en los resultados recuperados.',
  },
  {
    key: 'estudio_mal_identificado',
    label: 'Estudio mal identificado',
    description: 'El identificador (PMID/DOI/[N]), diseño o autoría atribuida al estudio es incorrecta.',
  },
  {
    key: 'interpretacion_incorrecta',
    label: 'Resultado mal interpretado',
    description: 'Se invierte o malinterpreta la dirección o magnitud del hallazgo clínico.',
  },
  {
    key: 'error_estadistico',
    label: 'Error estadístico',
    description: 'Cifra, intervalo de confianza, valor p, MCID o unidad errónea o inventada.',
  },
  {
    key: 'extrapolacion',
    label: 'Extrapolación',
    description: 'Se generaliza a una población, dosis, seguimiento o contexto clínico distinto.',
  },
  {
    key: 'confusion_asociacion_causalidad',
    label: 'Asociación presentada como causalidad',
    description: 'Se presentan resultados observacionales o correlacionales como causalidad demostrada.',
  },
  {
    key: 'recomendacion_sin_respaldo',
    label: 'Recomendación sin respaldo',
    description: 'Se formula una afirmación o recomendación clínica no sustentada en los textos disponibles.',
  },
  {
    key: 'evidencia_indirecta_como_directa',
    label: 'Evidencia indirecta presentada como directa',
    description: 'Se presenta como respaldo directo evidencia de otro subgrupo, modalidad o comparador indirecto.',
  },
  {
    key: 'omision_limitaciones',
    label: 'Limitación metodológica omitida',
    description: 'Se ignoran limitaciones relevantes, riesgo de sesgo o seguimiento insuficiente.',
  },
  {
    key: 'aplicabilidad_clinica_incorrecta',
    label: 'Aplicabilidad clínica incorrecta',
    description: 'La traslación a práctica fisioterapéutica ignora restricciones de población o comparador.',
  },
  {
    key: 'confusion_estadistica_relevancia',
    label: 'Confusión estadística vs. relevancia clínica',
    description: 'Se equipara significación estadística (p < 0.05) con beneficio clínicamente importante.',
  },
  {
    key: 'confusion_abstract_texto_completo',
    label: 'Confusión abstract vs. texto completo',
    description: 'Se atribuye lectura de texto completo cuando solo se consultó el abstract.',
  },
  {
    key: 'estudio_irrelevante',
    label: 'Estudio irrelevante',
    description: 'El estudio priorizado no responde adecuadamente al tópico clínico consultado.',
  },
  {
    key: 'otros',
    label: 'Otros',
    description: 'Otra incidencia clínica o documental relevante detectada por el revisor.',
  },
];

const LEGACY_ERROR_LABELS: Partial<Record<ValidationErrorType, string>> = {
  referencia_incorrecta: 'Referencia incorrecta',
  afirmacion_sin_respaldo: 'Afirmación sin respaldo',
};

export function getValidationErrorLabel(key: ValidationErrorType): string {
  return (
    VALIDATION_ERROR_TYPES.find((item) => item.key === key)?.label ??
    LEGACY_ERROR_LABELS[key] ??
    key
  );
}

export function getErrorSeverityLabel(severity: ErrorSeverity = 'moderate'): string {
  return (
    VALIDATION_ERROR_SEVERITIES.find((item) => item.key === severity)?.label ??
    severity
  );
}

export const RubricDimensionReviewSchema = z.object({
  dimension: RubricDimensionKeySchema,
  rating: RubricRatingSchema.nullable(),
  comment: z.string().trim().max(1500).default(''),
});
export type RubricDimensionReview = z.infer<typeof RubricDimensionReviewSchema>;

export const ValidationErrorTagSchema = z.object({
  errorType: ValidationErrorTypeSchema,
  detail: z.string().trim().min(1, 'Describe brevemente el error detectado.').max(1000),
  severity: ErrorSeveritySchema.default('moderate'),
  recommendation: z.string().trim().max(1000).optional(),
  claimId: z.string().trim().max(40).optional(),
  studyId: z.string().trim().max(120).optional(),
});
export type ValidationErrorTag = z.infer<typeof ValidationErrorTagSchema>;

export const RevisionHistoryEntrySchema = z.object({
  timestamp: z.string(),
  reviewerId: z.string(),
  reviewerEmail: z.string().nullable(),
  previousStatus: HumanReviewStatusSchema.nullable(),
  newStatus: HumanReviewStatusSchema,
  summary: z.string(),
});
export type RevisionHistoryEntry = z.infer<typeof RevisionHistoryEntrySchema>;

export const SaveHumanReviewPayloadSchema = z
  .object({
    caseId: z
      .string()
      .trim()
      .regex(/^Q\d{2}$/i, 'Identificador de caso clínico inválido (formato esperado Q01..Q20).'),
    benchmarkVersion: z.string().trim().min(1).max(40).default('phase6'),
    originalQuestion: z.string().trim().min(3).max(1000),
    reviewStatus: HumanReviewStatusSchema,
    rubricDimensions: z
      .array(RubricDimensionReviewSchema)
      .length(6, 'La rúbrica debe incluir exactamente las 6 dimensiones clínicas.'),
    errorTags: z.array(ValidationErrorTagSchema).max(50).default([]),
    reviewerNotes: z.string().trim().max(4000).default(''),
    correctionRecommendation: z.string().trim().max(3000).default(''),
  })
  .superRefine((data, ctx) => {
    const keys = data.rubricDimensions.map((d) => d.dimension);
    if (new Set(keys).size !== 6) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rubricDimensions'],
        message: 'Las 6 dimensiones de la rúbrica deben ser únicas y sin duplicados.',
      });
    }

    if (normalizeWorkflowReviewState(data.reviewStatus) === 'reviewed') {
      const unrated = data.rubricDimensions.filter((d) => d.rating === null);
      if (unrated.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['rubricDimensions'],
          message:
            'Para marcar un caso como revisado, debes puntuar las 6 dimensiones clínicas.',
        });
      }
    }
  });
export type SaveHumanReviewPayload = z.infer<typeof SaveHumanReviewPayloadSchema>;

export interface PersistedHumanReview {
  id: string;
  caseId: string;
  benchmarkVersion: string;
  originalQuestion: string;
  reviewStatus: HumanReviewStatus;
  rubricDimensions: RubricDimensionReview[];
  errorTags: ValidationErrorTag[];
  reviewerNotes: string;
  correctionRecommendation: string;
  reviewerId: string;
  reviewerEmail: string | null;
  revisionHistory: RevisionHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface ValidationProgressSummary {
  totalCases: number;
  pendingReview: number;
  inProgress: number;
  reviewed: number;
  casesWithCriticalErrors: number;
  progressPercent: number;
}

export function buildDefaultRubricDimensions(): RubricDimensionReview[] {
  return HUMAN_RUBRIC_DIMENSIONS.map((def) => ({
    dimension: def.key,
    rating: null,
    comment: '',
  }));
}

export function buildRevisionChangeSummary(
  previousStatus: HumanReviewStatus | null,
  nextPayload: SaveHumanReviewPayload
): string {
  const ratedCount = nextPayload.rubricDimensions.filter(
    (d) => d.rating !== null
  ).length;
  const criticalCount = nextPayload.errorTags.filter(
    (e) => (e.severity ?? 'moderate') === 'critical'
  ).length;
  const parts = [
    previousStatus
      ? `Estado: ${previousStatus} → ${nextPayload.reviewStatus}`
      : `Estado inicial: ${nextPayload.reviewStatus}`,
    `Dimensiones evaluadas: ${ratedCount}/6`,
    `Errores etiquetados: ${nextPayload.errorTags.length}${criticalCount > 0 ? ` (${criticalCount} críticos)` : ''}`,
  ];
  return parts.join(' · ');
}

/**
 * Calcula el progreso exclusivamente a partir de revisiones guardadas en Supabase.
 * Nunca contabiliza casos abiertos ni borradores sin persistir.
 */
export function computeValidationProgress(
  caseIds: string[],
  persistedReviews: PersistedHumanReview[]
): ValidationProgressSummary {
  const uniqueCaseIds = Array.from(new Set(caseIds));
  const byCaseId = new Map<string, PersistedHumanReview>();
  for (const rev of persistedReviews) {
    if (!rev.id || !rev.updatedAt) continue;
    byCaseId.set(rev.caseId, rev);
  }

  let pendingReview = 0;
  let inProgress = 0;
  let reviewed = 0;
  let casesWithCriticalErrors = 0;

  for (const cid of uniqueCaseIds) {
    const rev = byCaseId.get(cid);
    if (!rev) {
      pendingReview++;
      continue;
    }

    const workflow = normalizeWorkflowReviewState(rev.reviewStatus);
    if (workflow === 'reviewed') reviewed++;
    else if (workflow === 'in_progress') inProgress++;
    else pendingReview++;

    if (rev.errorTags.some((tag) => (tag.severity ?? 'moderate') === 'critical')) {
      casesWithCriticalErrors++;
    }
  }

  const totalCases = uniqueCaseIds.length;
  const progressPercent =
    totalCases > 0 ? Math.round((reviewed / totalCases) * 100) : 0;

  return {
    totalCases,
    pendingReview,
    inProgress,
    reviewed,
    casesWithCriticalErrors,
    progressPercent,
  };
}

function buildReviewerExportRef(reviewerId: string): string {
  const clean = reviewerId.replace(/[^a-zA-Z0-9-]/g, '');
  return clean ? `revisor-${clean.slice(0, 8)}` : 'revisor-anon';
}

export function formatHumanReviewsAsJson(
  persistedReviews: PersistedHumanReview[],
  progress: ValidationProgressSummary
): string {
  const savedReviews = persistedReviews.filter(
    (rev) => Boolean(rev.id && rev.updatedAt)
  );
  const payload = {
    exportedAt: new Date().toISOString(),
    disclaimer:
      'Evaluación clínica humana persistida en Supabase. No constituye autocertificación automática de IA.',
    progress,
    reviewsCount: savedReviews.length,
    reviews: [...savedReviews]
      .sort((a, b) => a.caseId.localeCompare(b.caseId))
      .map((rev) => ({
        caseId: rev.caseId,
        benchmarkVersion: rev.benchmarkVersion,
        originalQuestion: rev.originalQuestion,
        workflowStatus: normalizeWorkflowReviewState(rev.reviewStatus),
        reviewStatus: rev.reviewStatus,
        reviewedAt: rev.updatedAt,
        reviewerRef: buildReviewerExportRef(rev.reviewerId),
        rubric: rev.rubricDimensions.map((dim) => {
          const def = HUMAN_RUBRIC_DIMENSIONS.find((d) => d.key === dim.dimension);
          const ratingMeta = getRubricRatingMeta(dim.rating);
          return {
            dimension: dim.dimension,
            label: def?.label ?? dim.dimension,
            rating: dim.rating,
            score: ratingMeta?.score ?? null,
            comment: dim.comment,
          };
        }),
        errors: rev.errorTags.map((tag) => ({
          errorType: tag.errorType,
          label: getValidationErrorLabel(tag.errorType),
          severity: tag.severity ?? 'moderate',
          detail: tag.detail,
          recommendation: tag.recommendation ?? null,
          claimId: tag.claimId ?? null,
          studyId: tag.studyId ?? null,
        })),
        correctionRecommendation: rev.correctionRecommendation,
        reviewerNotes: rev.reviewerNotes,
      })),
  };

  return JSON.stringify(payload, null, 2);
}

export function formatHumanReviewsAsMarkdown(
  persistedReviews: PersistedHumanReview[],
  progress: ValidationProgressSummary
): string {
  const savedReviews = persistedReviews.filter(
    (rev) => Boolean(rev.id && rev.updatedAt)
  );
  const lines: string[] = [];
  lines.push('# Informe de Validación Clínica Humana — PhysioResearch');
  lines.push('');
  lines.push(
    '> Evaluación humana independiente guardada en Supabase. Los controles automáticos no certifican validez clínica.'
  );
  lines.push('');
  lines.push('## Resumen de progreso');
  lines.push(`- **Total de casos:** ${progress.totalCases}`);
  lines.push(`- **Revisados:** ${progress.reviewed} (${progress.progressPercent}%)`);
  lines.push(`- **En revisión:** ${progress.inProgress}`);
  lines.push(`- **Pendientes de revisión:** ${progress.pendingReview}`);
  lines.push(`- **Casos con errores críticos:** ${progress.casesWithCriticalErrors}`);
  lines.push('');

  if (savedReviews.length === 0) {
    lines.push('No existen revisiones humanas guardadas todavía.');
    return lines.join('\n');
  }

  lines.push('## Revisiones clínicas guardadas');
  lines.push('');

  for (const rev of [...savedReviews].sort((a, b) =>
    a.caseId.localeCompare(b.caseId)
  )) {
    const workflow = normalizeWorkflowReviewState(rev.reviewStatus);
    lines.push(`### ${rev.caseId} — ${rev.originalQuestion}`);
    lines.push(
      `- **Benchmark:** ${rev.benchmarkVersion} | **Estado:** ${workflow} (${rev.reviewStatus}) | **Fecha:** ${rev.updatedAt} | **Revisor:** ${buildReviewerExportRef(rev.reviewerId)}`
    );
    lines.push('');
    lines.push('#### Rúbrica clínica (escala 0–2)');
    for (const dim of rev.rubricDimensions) {
      const def = HUMAN_RUBRIC_DIMENSIONS.find((d) => d.key === dim.dimension);
      const ratingMeta = getRubricRatingMeta(dim.rating);
      const scoreText = ratingMeta ? `${ratingMeta.label}` : 'Sin puntuar';
      lines.push(
        `- **${def?.label ?? dim.dimension}:** ${scoreText}${dim.comment ? ` — ${dim.comment}` : ''}`
      );
    }

    if (rev.errorTags.length > 0) {
      lines.push('');
      lines.push('#### Errores detectados');
      for (const tag of rev.errorTags) {
        const sev = getErrorSeverityLabel(tag.severity ?? 'moderate');
        const refs = [
          tag.claimId ? `Claim ${tag.claimId}` : null,
          tag.studyId ? `Estudio ${tag.studyId}` : null,
        ]
          .filter(Boolean)
          .join(', ');
        lines.push(
          `- **[${sev}] ${getValidationErrorLabel(tag.errorType)}:** ${tag.detail}${refs ? ` (${refs})` : ''}${tag.recommendation ? ` → *Recomendación:* ${tag.recommendation}` : ''}`
        );
      }
    }

    if (rev.correctionRecommendation) {
      lines.push('');
      lines.push(
        `- **Recomendación general de corrección:** ${rev.correctionRecommendation}`
      );
    }
    if (rev.reviewerNotes) {
      lines.push(`- **Comentarios del revisor:** ${rev.reviewerNotes}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}
