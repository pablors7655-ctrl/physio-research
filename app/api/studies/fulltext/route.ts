import { z } from 'zod';
import { fetchEuropePmcOpenAccessFullText } from '@/lib/retrieval/full-text';

const FullTextRequestSchema = z.object({
  pmcid: z
    .string()
    .trim()
    .regex(/^PMC\d+$/i, 'Se requiere un PMCID válido (ej. PMC123456).'),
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

  const parsed = FullTextRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          'PMCID inválido para consultar texto completo.',
      },
      { status: 400 }
    );
  }

  try {
    const sections = await fetchEuropePmcOpenAccessFullText(parsed.data.pmcid);
    return Response.json({
      pmcid: parsed.data.pmcid.toUpperCase(),
      sections,
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'No se pudo obtener el texto completo abierto desde Europe PMC.';
    return Response.json({ error: message }, { status: 502 });
  }
}
