import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { generateText, Output } from 'ai';
import {
  selectEligibleStudiesForSynthesis,
  validateAndSanitizeSynthesis,
} from '@/lib/synthesis/guardrails';
import {
  buildSynthesisUserPrompt,
  SYNTHESIS_SYSTEM_PROMPT,
} from '@/lib/synthesis/prompt';
import {
  GeminiSynthesisOutputSchema,
  type StudyCitationRef,
  type SynthesisResponsePayload,
} from '@/lib/synthesis/schema';
import type { FullTextSection, NormalizedStudy } from '@/lib/types';

export type {
  ClinicalSynthesisBlocks,
  EvidenceRelationship,
  NarrativeStatisticalAuditFlag,
  SourceLocation,
  StudyCitationRef,
  SynthesisGuardrailAudit,
  SynthesisResponsePayload,
  TraceableClaim,
} from '@/lib/synthesis/schema';

export class SynthesisConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SynthesisConfigError';
  }
}

export class InsufficientEvidenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InsufficientEvidenceError';
  }
}

const DEFAULT_GEMINI_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
] as const;
const MAX_STUDIES_FOR_SYNTHESIS = 15;

export async function generateClinicalSynthesis(
  question: string,
  studies: NormalizedStudy[],
  fullTextByStudyId: Record<string, FullTextSection[]> = {}
): Promise<SynthesisResponsePayload> {
  const apiKey =
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? process.env.GEMINI_API_KEY;

  if (!apiKey || !apiKey.trim()) {
    throw new SynthesisConfigError(
      'Falta configurar la clave de Gemini (GOOGLE_GENERATIVE_AI_API_KEY o GEMINI_API_KEY) en el servidor.'
    );
  }

  const { eligible, excludedMetadataOnlyCount, excludedProtocolsCount } =
    selectEligibleStudiesForSynthesis(studies, fullTextByStudyId);

  if (eligible.length === 0) {
    throw new InsufficientEvidenceError(
      'Ninguno de los estudios recuperados contiene abstract ni texto completo abierto para sintetizar sin especular.'
    );
  }

  const boundedEligible = eligible.slice(0, MAX_STUDIES_FOR_SYNTHESIS);
  const configuredModel = process.env.GEMINI_MODEL?.trim();
  const candidateModels = configuredModel
    ? [configuredModel]
    : [...DEFAULT_GEMINI_MODELS];

  const googleProvider = createGoogleGenerativeAI({ apiKey });
  const userPrompt = buildSynthesisUserPrompt(question, boundedEligible);

  let usedModel = candidateModels[0];
  let sanitizedResult: ReturnType<typeof validateAndSanitizeSynthesis> | null =
    null;
  let lastError: unknown = null;

  for (const modelId of candidateModels) {
    try {
      const result = await generateText({
        model: googleProvider(modelId),
        output: Output.object({
          schema: GeminiSynthesisOutputSchema,
        }),
        temperature: 0.1,
        maxRetries: 1,
        abortSignal: AbortSignal.timeout(20000),
        system: SYNTHESIS_SYSTEM_PROMPT,
        prompt: userPrompt,
      });
      const validated = validateAndSanitizeSynthesis(
        result.output,
        boundedEligible
      );
      if (validated.sanitized.claims.length > 0) {
        usedModel = modelId;
        sanitizedResult = validated;
        break;
      }
      lastError = new InsufficientEvidenceError(
        'La síntesis generada no pudo vincular ninguna afirmación a los estudios recuperados y fue bloqueada por el control anti-alucinación.'
      );
    } catch (err) {
      lastError = err;
    }
  }

  if (!sanitizedResult) {
    if (lastError instanceof InsufficientEvidenceError) {
      throw lastError;
    }
    throw lastError instanceof Error
      ? lastError
      : new Error('No se pudo obtener respuesta estructurada de Gemini.');
  }

  const { sanitized, audit } = sanitizedResult;

  const studyCitations: StudyCitationRef[] = boundedEligible.map(
    ({ citationNumber, study, consultationScope }) => ({
      citationNumber,
      studyId: study.id,
      title: study.title,
      year: study.year,
      pmid: study.pmid,
      doi: study.doi,
      consultationScope,
    })
  );

  const abstractOnlyCount = boundedEligible.filter(
    (s) => s.consultationScope === 'abstract_only'
  ).length;
  const fullTextCount = boundedEligible.filter(
    (s) => s.consultationScope === 'full_text_open'
  ).length;

  return {
    clinical_synthesis: sanitized.clinical_synthesis,
    claims: sanitized.claims,
    study_citations: studyCitations,
    metadata: {
      model: usedModel,
      generatedAt: new Date().toISOString(),
      studiesAnalyzedCount: boundedEligible.length,
      studiesExcludedMetadataOnlyCount: excludedMetadataOnlyCount,
      excludedProtocolsCount,
      abstractOnlyCount,
      fullTextCount,
      guardrailAudit: audit,
    },
  };
}
