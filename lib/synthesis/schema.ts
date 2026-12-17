import { z } from 'zod';

export const EvidenceRelationshipSchema = z.enum([
  'direct_support',
  'partial_support',
  'contradictory',
  'indirect_evidence',
  'insufficient_evidence',
]);

export const SourceLocationSchema = z.enum([
  'abstract',
  'full_text',
  'abstract_and_full_text',
]);

export const TraceableClaimSchema = z.object({
  claim_id: z
    .string()
    .min(1)
    .describe('Identificador corto de la afirmación, por ejemplo C1, C2, C3.'),
  claim_text: z
    .string()
    .min(10)
    .describe(
      'Afirmación clínica concreta y fiel exclusivamente a los textos aportados.'
    ),
  supporting_study_ids: z
    .array(z.string())
    .describe(
      'Lista exacta de study_id de los estudios proporcionados que respaldan la afirmación.'
    ),
  contradicting_study_ids: z
    .array(z.string())
    .describe(
      'Lista exacta de study_id de los estudios proporcionados que contradicen o matizan en contra la afirmación. Vacío si no aplica.'
    ),
  evidence_relationship: EvidenceRelationshipSchema.describe(
    'Relación global de la evidencia con la afirmación: direct_support, partial_support, contradictory, indirect_evidence o insufficient_evidence.'
  ),
  source_location: SourceLocationSchema.describe(
    'Origen exacto del dato en los estudios citados: abstract, full_text o abstract_and_full_text.'
  ),
  source_sections: z
    .array(z.string().trim().min(1))
    .max(8)
    .optional()
    .describe(
      'Encabezados de sección o tabla del texto completo donde aparece el respaldo (si se consultó texto completo).'
    ),
  evidence_excerpt: z
    .string()
    .trim()
    .max(320)
    .optional()
    .describe(
      'Fragmento breve literal del texto completo consultado que respalda la afirmación (opcional; omitir si solo hay abstract).'
    ),
  confidence_or_uncertainty: z
    .string()
    .min(5)
    .describe(
      'Observación transparente sobre certeza o limitaciones (p. ej. lectura limitada a abstract, tamaño muestral, heterogeneidad o ausencia de evaluación RoB).'
    ),
  explanation: z
    .string()
    .min(10)
    .describe(
      'Breve justificación explícita de por qué esos estudios apoyan o contradicen la afirmación.'
    ),
});

export const ClinicalSynthesisBlocksSchema = z.object({
  what_we_know: z
    .string()
    .min(15)
    .describe(
      'Consenso actual observable en los estudios aportados, citando referencias como [1], [2] sin inventar datos.'
    ),
  what_we_do_not_know: z
    .string()
    .min(15)
    .describe(
      'Lagunas de evidencia, parámetros clínicos no detallados en abstracts y aspectos que requieren texto completo o estudios adicionales.'
    ),
  contradictory_results: z
    .string()
    .min(10)
    .describe(
      'Discrepancias o resultados contradictorios entre los estudios analizados y sus posibles causas observables, o mención explícita si no hay contradicciones.'
    ),
  statistical_vs_clinical_relevance: z
    .string()
    .min(15)
    .describe(
      'Distinción entre significación estadística y relevancia clínica (tamaño del efecto, MCID, aplicabilidad práctica). Avisar explícitamente si los abstracts no aportan datos suficientes.'
    ),
});

export const GeminiSynthesisOutputSchema = z.object({
  clinical_synthesis: ClinicalSynthesisBlocksSchema,
  claims: z
    .array(TraceableClaimSchema)
    .min(1)
    .max(10)
    .describe(
      'Lista de afirmaciones clínicas atómicas y trazables vinculadas exclusivamente a study_id válidos.'
    ),
});

export type EvidenceRelationship = z.infer<typeof EvidenceRelationshipSchema>;
export type SourceLocation = z.infer<typeof SourceLocationSchema>;
export type TraceableClaim = z.infer<typeof TraceableClaimSchema>;
export type ClinicalSynthesisBlocks = z.infer<
  typeof ClinicalSynthesisBlocksSchema
>;
export type GeminiSynthesisOutput = z.infer<typeof GeminiSynthesisOutputSchema>;

export interface StudyCitationRef {
  citationNumber: number;
  studyId: string;
  title: string;
  year: number | null;
  pmid: string | null;
  doi: string | null;
  consultationScope: 'abstract_only' | 'full_text_open';
}

export interface NarrativeStatisticalAuditFlag {
  block: keyof ClinicalSynthesisBlocks;
  ungroundedTokens: string[];
  reason: string;
  actionTaken: 'neutralized_quantitative_value' | 'annotated_ungrounded';
  referencedStudyIds: string[];
}

export interface SynthesisGuardrailAudit {
  droppedOrphanClaims: number;
  removedInvalidStudyIds: number;
  correctedSourceLocations: number;
  normalizedRelationships: number;
  removedOutOfRangeCitations: number;
  removedFabricatedIdentifiers: number;
  unverifiedStatisticalClaims?: number;
  downgradedForLowOverlap?: number;
  unverifiedStatsFlags?: string[];
  unverifiedNarrativeStatsCount?: number;
  unverifiedNarrativeStatsFlags?: NarrativeStatisticalAuditFlag[];
}

export interface SynthesisResponsePayload {
  clinical_synthesis: ClinicalSynthesisBlocks;
  claims: TraceableClaim[];
  study_citations: StudyCitationRef[];
  metadata: {
    model: string;
    generatedAt: string;
    studiesAnalyzedCount: number;
    studiesExcludedMetadataOnlyCount: number;
    excludedProtocolsCount?: number;
    abstractOnlyCount: number;
    fullTextCount: number;
    guardrailAudit: SynthesisGuardrailAudit;
  };
}
