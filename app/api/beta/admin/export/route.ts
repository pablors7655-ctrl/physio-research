import type { NextRequest } from 'next/server';
import { z } from 'zod';
import {
  BetaAdminQuerySchema,
  queryBetaAdminData,
  rowsToSafeCsv,
} from '@/lib/beta/admin';
import { requireBetaApiAccess } from '@/lib/beta/auth';
import { sanitizeErrorForTelemetry } from '@/lib/beta/telemetry';
import { createSupabaseAdminClient } from '@/lib/supabase/server';

const ExportParamsSchema = BetaAdminQuerySchema.extend({
  format: z.enum(['json', 'csv']).default('json'),
  dataset: z.enum(['events', 'openalex', 'feedback', 'all']).default('all'),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});

export async function GET(request: NextRequest) {
  const betaGuard = await requireBetaApiAccess({ requireOwner: true });
  if (!betaGuard.ok) return betaGuard.response;

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return Response.json(
      {
        error:
          'Falta SUPABASE_SERVICE_ROLE_KEY en el servidor para exportar registros de la beta.',
        code: 'MISSING_SERVICE_ROLE_KEY',
      },
      { status: 503 }
    );
  }

  const rawParams = Object.fromEntries(request.nextUrl.searchParams.entries());
  const parsed = ExportParamsSchema.safeParse(rawParams);
  if (!parsed.success) {
    return Response.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          'Parámetros de exportación inválidos.',
      },
      { status: 400 }
    );
  }

  const { format, dataset, ...filters } = parsed.data;
  const result = await queryBetaAdminData(admin, filters);
  if (!result.ok) {
    return Response.json(
      {
        error: `Error al exportar datos de beta: ${sanitizeErrorForTelemetry(result.error) ?? 'error interno'}`,
      },
      { status: 500 }
    );
  }

  const dateTag = new Date().toISOString().slice(0, 10);

  if (format === 'json') {
    const jsonPayload =
      dataset === 'events'
        ? { exportedAt: new Date().toISOString(), dataset, events: result.events }
        : dataset === 'openalex'
          ? {
              exportedAt: new Date().toISOString(),
              dataset,
              openAlexLogs: result.openAlexLogs,
            }
          : dataset === 'feedback'
            ? {
                exportedAt: new Date().toISOString(),
                dataset,
                feedback: result.feedback,
              }
            : {
                exportedAt: new Date().toISOString(),
                dataset,
                summary: result.summary,
                events: result.events,
                openAlexLogs: result.openAlexLogs,
                feedback: result.feedback,
              };

    return new Response(JSON.stringify(jsonPayload, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="physioresearch-beta-${dataset}-${dateTag}.json"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  const effectiveDataset = dataset === 'all' ? 'events' : dataset;
  let csv = '';

  if (effectiveDataset === 'events') {
    csv = rowsToSafeCsv(
      [
        'id',
        'created_at',
        'event_type',
        'search_id',
        'correlation_id',
        'internal_user_id',
        'actor_role',
        'app_version',
        'status',
        'http_status',
        'duration_ms',
        'error_code',
        'error_message',
        'query_redacted',
        'query_hash',
        'query_length',
        'query_builder_mode',
        'translation_status',
        'repair_applied',
        'raw_total',
        'deduplicated_total',
        'duplicates_removed',
        'final_studies_count',
        'studies_used_count',
        'studies_excluded_metadata_only',
        'excluded_protocols_count',
        'abstract_only_count',
        'full_text_count',
        'synthesis_model',
        'sources_summary',
        'claim_supporting_study_ids',
        'guardrail_audit',
      ],
      (result.events ?? []) as unknown as Array<Record<string, unknown>>
    );
  } else if (effectiveDataset === 'openalex') {
    csv = rowsToSafeCsv(
      [
        'id',
        'created_at',
        'telemetry_event_id',
        'search_id',
        'correlation_id',
        'internal_user_id',
        'pass_stage',
        'exclusive_before_count',
        'exclusive_kept_count',
        'exclusive_discarded_count',
        'detected_pic_concepts',
        'discard_reasons_summary',
        'evaluated_studies',
      ],
      (result.openAlexLogs ?? []) as unknown as Array<Record<string, unknown>>
    );
  } else {
    csv = rowsToSafeCsv(
      [
        'id',
        'created_at',
        'updated_at',
        'search_id',
        'internal_user_id',
        'actor_role',
        'target_type',
        'study_id',
        'pmid',
        'doi',
        'rating',
        'score',
        'category',
        'comment',
      ],
      (result.feedback ?? []) as unknown as Array<Record<string, unknown>>
    );
  }

  return new Response(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="physioresearch-beta-${effectiveDataset}-${dateTag}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
