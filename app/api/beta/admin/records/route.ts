import { z } from 'zod';
import { requireBetaApiAccess } from '@/lib/beta/auth';
import { sanitizeErrorForTelemetry } from '@/lib/beta/telemetry';
import { createSupabaseAdminClient } from '@/lib/supabase/server';

const PurgeBetaRecordsSchema = z.object({
  confirm: z.literal('DELETE_BETA_RECORDS'),
  scope: z.enum(['all', 'telemetry', 'feedback']).default('all'),
});

export async function DELETE(request: Request) {
  const betaGuard = await requireBetaApiAccess({ requireOwner: true });
  if (!betaGuard.ok) return betaGuard.response;

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return Response.json(
      {
        error:
          'Falta SUPABASE_SERVICE_ROLE_KEY en el servidor para borrar registros de la beta.',
        code: 'MISSING_SERVICE_ROLE_KEY',
      },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: 'Cuerpo JSON inválido al solicitar el borrado.' },
      { status: 400 }
    );
  }

  const parsed = PurgeBetaRecordsSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      {
        error:
          'Se requiere confirm="DELETE_BETA_RECORDS" y un ámbito válido (all, telemetry, feedback).',
      },
      { status: 400 }
    );
  }

  const { scope } = parsed.data;
  const { data, error } = await admin.rpc('purge_beta_telemetry_data', {
    p_scope: scope,
  });

  if (error) {
    return Response.json(
      {
        error: `No se pudieron borrar los registros de beta: ${sanitizeErrorForTelemetry(error.message) ?? 'error interno'}`,
      },
      { status: 500 }
    );
  }

  const row = Array.isArray(data) ? data[0] : data;
  return Response.json({
    deleted: true,
    scope,
    counts: {
      openAlexLogs: Number(row?.deleted_openalex_logs ?? 0),
      telemetryEvents: Number(row?.deleted_telemetry_events ?? 0),
      feedback: Number(row?.deleted_feedback ?? 0),
    },
  });
}
