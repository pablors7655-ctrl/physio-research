import { z } from 'zod';

export const HumanReviewStatusSchema = z.enum([
  'pending',
  'approved',
  'needs_corrections',
]);
export type HumanReviewStatus = z.infer<typeof HumanReviewStatusSchema>;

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

export const ValidationErrorTypeSchema = z.enum([
  'estudio_irrelevante',
  'referencia_incorrecta',
  'afirmacion_sin_respaldo',
  'interpretacion_incorrecta',
  'error_estadistico',
  'extrapolacion',
  'omision_limitaciones',
  'confusion_asociacion_causalidad',
  'confusion_estadistica_relevancia',
  'confusion_abstract_texto_completo',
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
    label: '5. Trazabilidad',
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
    key: 'estudio_irrelevante',
    label: 'Estudio irrelevante',
    description: 'El estudio recuperado o priorizado no corresponde al tópico clínico.',
  },
  {
    key: 'referencia_incorrecta',
    label: 'Referencia incorrecta',
    description: 'El identificador o cita apuntada no coincide con la afirmación.',
  },
  {
    key: 'afirmacion_sin_respaldo',
    label: 'Afirmación sin respaldo',
    description: 'Se realiza una afirmación no sustentada en los textos disponibles.',
  },
  {
    key: 'interpretacion_incorrecta',
    label: 'Interpretación incorrecta del resultado',
    description: 'Se invierte o malinterpreta el sentido de los hallazgos del estudio.',
  },
  {
    key: 'error_estadistico',
    label: 'Error estadístico',
    description: 'Cifra, intervalo de confianza, valor p o unidad errónea o inventada.',
  },
  {
    key: 'extrapolacion',
    label: 'Extrapolación',
    description: 'Se generaliza a una población, dosis o contexto clínico distinto.',
  },
  {
    key: 'omision_limitaciones',
    label: 'Omisión de limitaciones',
    description: 'Se ignoran limitaciones relevantes, sesgos o seguimiento corto.',
  },
  {
    key: 'confusion_asociacion_causalidad',
    label: 'Confusión entre asociación y causalidad',
    description: 'Se presentan resultados observacionales como causalidad demostrada.',
  },
  {
    key: 'confusion_estadistica_relevancia',
    label: 'Confusión estadística vs. relevancia clínica',
    description: 'Se equipara significación estadística (p < 0.05) con beneficio clínico real.',
  },
  {
    key: 'confusion_abstract_texto_completo',
    label: 'Confusión abstract vs. texto completo',
    description: 'Se atribuye lectura de texto completo cuando solo hubo abstract.',
  },
  {
    key: 'otros',
    label: 'Otros',
    description: 'Otra incidencia clínica o documental relevante detectada por el revisor.',
  },
];

export const RubricDimensionReviewSchema = z.object({
  dimension: RubricDimensionKeySchema,
  rating: RubricRatingSchema.nullable(),
  comment: z.string().trim().max(1500).default(''),
});
export type RubricDimensionReview = z.infer<typeof RubricDimensionReviewSchema>;

export const ValidationErrorTagSchema = z.object({
  errorType: ValidationErrorTypeSchema,
  detail: z.string().trim().min(1, 'Describe brevemente el error detectado.').max(1000),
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

export const SaveHumanReviewPayloadSchema = z.object({
  caseId: z.string().trim().min(1).max(100),
  benchmarkVersion: z.string().trim().min(1).max(40).default('phase6'),
  originalQuestion: z.string().trim().min(3).max(1000),
  reviewStatus: HumanReviewStatusSchema,
  rubricDimensions: z
    .array(RubricDimensionReviewSchema)
    .length(6, 'La rúbrica debe incluir exactamente las 6 dimensiones clínicas.'),
  errorTags: z.array(ValidationErrorTagSchema).max(50).default([]),
  reviewerNotes: z.string().trim().max(4000).default(''),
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
  reviewerId: string;
  reviewerEmail: string | null;
  revisionHistory: RevisionHistoryEntry[];
  createdAt: string;
  updatedAt: string;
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
  const parts = [
    previousStatus
      ? `Estado: ${previousStatus} → ${nextPayload.reviewStatus}`
      : `Estado inicial: ${nextPayload.reviewStatus}`,
    `Dimensiones evaluadas: ${ratedCount}/6`,
    `Errores etiquetados: ${nextPayload.errorTags.length}`,
  ];
  return parts.join(' · ');
}
