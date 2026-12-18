import type { NextRequest } from 'next/server';
import {
  BetaAdminQuerySchema,
  queryBetaAdminData,
} from '@/lib/beta/admin';
import { requireBetaApiAccess } from '@/lib/beta/auth';
import { sanitizeErrorForTelemetry } from '@/lib/beta/telemetry';
import { createSupabaseAdminClient } from '@/lib/supabase/server';

export async function GET(request: NextRequest) {
  const betaGuard = await requireBetaApiAccess({ requireOwner: true });
  if (!betaGuard.ok) return betaGuard.response;

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return Response.json(
      {
        error:
          'Falta SUPABASE_SERVICE_ROLE_KEY en el servidor para consultar las métricas globales de la beta.',
        code: 'MISSING_SERVICE_ROLE_KEY',
      },
      { status: 503 }
    );
  }

  const rawParams = Object.fromEntries(request.nextUrl.searchParams.entries());
  const parsed = BetaAdminQuerySchema.safeParse(rawParams);
  if (!parsed.success) {
    return Response.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          'Parámetros de consulta inválidos para /api/beta/admin.',
      },
      { status: 400 }
    );
  }

  const result = await queryBetaAdminData(admin, parsed.data);
  if (!result.ok) {
    return Response.json(
      {
        error: `Error al consultar analítica de beta: ${sanitizeErrorForTelemetry(result.error) ?? 'error interno'}`,
      },
      { status: 500 }
    );
  }

  return Response.json({
    filters: parsed.data,
    summary: result.summary,
    searchHistory: result.searchHistory,
    events: result.events,
    openAlexLogs: result.openAlexLogs,
    feedback: result.feedback,
    ...(result.searchDetail ? { searchDetail: result.searchDetail } : {}),
  });
}
