import { z } from 'zod';
import {
  generateClinicalSynthesis,
  InsufficientEvidenceError,
  SynthesisConfigError,
} from '@/lib/synthesis';
import type { NormalizedStudy } from '@/lib/types';

const NormalizedStudyInputSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    year: z.number().nullable(),
    pmid: z.string().nullable(),
    doi: z.string().nullable(),
    hasAbstract: z.boolean(),
    abstract: z.string().nullable(),
    consultationScope: z.enum([
      'metadata_only',
      'abstract_only',
      'full_text_open',
    ]),
    evaluation: z
      .object({
        studyDesignLabel: z.string(),
      })
      .passthrough(),
  })
  .passthrough();

const SynthesizeRequestSchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, 'Se requiere la pregunta clínica para generar la síntesis.'),
  studies: z
    .array(NormalizedStudyInputSchema)
    .min(1, 'Se requiere al menos un estudio recuperado para sintetizar.')
    .max(30),
});

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: 'Cuerpo JSON inválido en la solicitud.' },
      { status: 400 }
    );
  }

  const parsed = SynthesizeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          'Parámetros inválidos para generar la síntesis.',
      },
      { status: 400 }
    );
  }

  try {
    const synthesis = await generateClinicalSynthesis(
      parsed.data.question,
      parsed.data.studies as unknown as NormalizedStudy[]
    );
    return Response.json(synthesis);
  } catch (err) {
    if (err instanceof SynthesisConfigError) {
      return Response.json(
        {
          error: err.message,
          code: 'MISSING_GEMINI_API_KEY',
        },
        { status: 503 }
      );
    }
    if (err instanceof InsufficientEvidenceError) {
      return Response.json(
        {
          error: err.message,
          code: 'INSUFFICIENT_EVIDENCE',
        },
        { status: 422 }
      );
    }

    const message =
      err instanceof Error
        ? err.message
        : 'Error inesperado al generar la síntesis clínica con Gemini.';
    return Response.json({ error: message }, { status: 502 });
  }
}
