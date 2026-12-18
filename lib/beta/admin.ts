import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

export const BetaAdminQuerySchema = z.object({
  eventType: z.enum(['search', 'synthesis']).optional(),
  actorRole: z.enum(['owner', 'participant']).optional(),
  status: z.enum(['success', 'partial_error', 'error']).optional(),
  searchId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(5000).default(0),
});

export type BetaAdminQueryFilters = z.infer<typeof BetaAdminQuerySchema>;

export interface RawBetaTelemetryRow {
  id: string;
  event_type: 'search' | 'synthesis';
  search_id: string | null;
  correlation_id: string;
  internal_user_id: string;
  actor_role: 'owner' | 'participant';
  app_version: string | null;
  status: 'success' | 'partial_error' | 'error';
  http_status: number;
  error_code: string | null;
  error_message: string | null;
  duration_ms: number;
  query_redacted: string | null;
  query_hash: string | null;
  query_length: number | null;
  filters_applied: Record<string, unknown> | null;
  query_builder_mode: string | null;
  translation_status: string | null;
  repair_applied: boolean | null;
  sources_summary: Array<{
    source: string;
    status: string;
    totalFound: number;
    fetchedCount: number;
    durationMs: number;
    usedRelaxedFallback?: boolean;
    errorMessage?: string | null;
  }> | null;
  raw_total: number | null;
  deduplicated_total: number | null;
  duplicates_removed: number | null;
  final_studies_count: number | null;
  studies_used_count: number | null;
  studies_excluded_metadata_only: number | null;
  excluded_protocols_count: number | null;
  abstract_only_count: number | null;
  full_text_count: number | null;
  full_text_audit_summary: Record<string, number> | null;
  claim_supporting_study_ids: Record<string, unknown> | null;
  guardrail_audit: Record<string, number> | null;
  synthesis_model: string | null;
  created_at: string;
}

export interface RawOpenAlexLogRow {
  id: string;
  telemetry_event_id: string | null;
  search_id: string | null;
  correlation_id: string;
  internal_user_id: string;
  pass_stage: 'initial' | 'repair' | 'merged' | 'final';
  exclusive_before_count: number;
  exclusive_kept_count: number;
  exclusive_discarded_count: number;
  detected_pic_concepts: Array<Record<string, unknown>>;
  evaluated_studies: Array<Record<string, unknown>>;
  discard_reasons_summary: Record<string, number>;
  created_at: string;
}

export interface RawBetaFeedbackRow {
  id: string;
  internal_user_id: string;
  actor_role: 'owner' | 'participant';
  search_id: string;
  target_type: 'search' | 'synthesis' | 'study' | 'general';
  study_id: string | null;
  pmid: string | null;
  doi: string | null;
  rating: string | null;
  score: number | null;
  category: string | null;
  comment: string;
  created_at: string;
  updated_at: string;
}

const TELEMETRY_ADMIN_SELECT =
  'id, event_type, search_id, correlation_id, internal_user_id, actor_role, app_version, status, http_status, error_code, error_message, duration_ms, query_redacted, query_hash, query_length, filters_applied, query_builder_mode, translation_status, repair_applied, sources_summary, raw_total, deduplicated_total, duplicates_removed, final_studies_count, studies_used_count, studies_excluded_metadata_only, excluded_protocols_count, abstract_only_count, full_text_count, full_text_audit_summary, claim_supporting_study_ids, guardrail_audit, synthesis_model, created_at';

const OPENALEX_ADMIN_SELECT =
  'id, telemetry_event_id, search_id, correlation_id, internal_user_id, pass_stage, exclusive_before_count, exclusive_kept_count, exclusive_discarded_count, detected_pic_concepts, evaluated_studies, discard_reasons_summary, created_at';

const FEEDBACK_ADMIN_SELECT =
  'id, internal_user_id, actor_role, search_id, target_type, study_id, pmid, doi, rating, score, category, comment, created_at, updated_at';

export interface BetaCorrelatedSearchHistoryItem {
  key: string;
  searchId: string | null;
  correlationId: string;
  createdAt: string;
  internalUserId: string;
  actorRole: 'owner' | 'participant';
  queryRedacted: string | null;
  status: 'success' | 'partial_error' | 'error';
  httpStatus: number;
  durationMs: number;
  sourcesSummary: RawBetaTelemetryRow['sources_summary'];
  uniqueStudiesCount: number | null;
  finalStudiesCount: number | null;
  openAlexBefore: number;
  openAlexKept: number;
  openAlexDiscarded: number;
  synthesisStatus: 'success' | 'error' | 'none';
  synthesisDurationMs: number | null;
  synthesisStudiesUsed: number | null;
  synthesisError: string | null;
  feedbackCount: number;
  feedbackRatings: string[];
}

export function correlateBetaSearchHistory(
  events: RawBetaTelemetryRow[],
  openAlexLogs: RawOpenAlexLogRow[],
  feedback: RawBetaFeedbackRow[]
): BetaCorrelatedSearchHistoryItem[] {
  const searchEvents = events.filter((e) => e.event_type === 'search');
  const synthBySearchId = new Map<string, RawBetaTelemetryRow[]>();
  for (const ev of events) {
    if (ev.event_type === 'synthesis' && ev.search_id) {
      const list = synthBySearchId.get(ev.search_id) ?? [];
      list.push(ev);
      synthBySearchId.set(ev.search_id, list);
    }
  }

  const oaByKey = new Map<string, RawOpenAlexLogRow[]>();
  for (const log of openAlexLogs) {
    const key = log.search_id ?? log.correlation_id;
    const list = oaByKey.get(key) ?? [];
    list.push(log);
    oaByKey.set(key, list);
  }

  const fbBySearchId = new Map<string, RawBetaFeedbackRow[]>();
  for (const fb of feedback) {
    const list = fbBySearchId.get(fb.search_id) ?? [];
    list.push(fb);
    fbBySearchId.set(fb.search_id, list);
  }

  return searchEvents.map((searchEv) => {
    const key = searchEv.search_id ?? searchEv.correlation_id;
    const synths = searchEv.search_id
      ? (synthBySearchId.get(searchEv.search_id) ?? [])
      : [];
    const latestSynth = synths[0] ?? null;

    const oaLogs = oaByKey.get(key) ?? [];
    // Si hubo varias pasadas (initial + repair/merged), tomamos la última pasada efectiva para los totales netos
    const effectiveOa =
      oaLogs.find((l) => l.pass_stage === 'merged') ??
      oaLogs.find((l) => l.pass_stage === 'final') ??
      oaLogs.find((l) => l.pass_stage === 'repair') ??
      oaLogs[0] ??
      null;

    const fbs = searchEv.search_id
      ? (fbBySearchId.get(searchEv.search_id) ?? [])
      : [];

    return {
      key,
      searchId: searchEv.search_id,
      correlationId: searchEv.correlation_id,
      createdAt: searchEv.created_at,
      internalUserId: searchEv.internal_user_id,
      actorRole: searchEv.actor_role,
      queryRedacted: searchEv.query_redacted,
      status: searchEv.status,
      httpStatus: searchEv.http_status,
      durationMs: searchEv.duration_ms,
      sourcesSummary: searchEv.sources_summary,
      uniqueStudiesCount: searchEv.deduplicated_total,
      finalStudiesCount: searchEv.final_studies_count,
      openAlexBefore: effectiveOa?.exclusive_before_count ?? 0,
      openAlexKept: effectiveOa?.exclusive_kept_count ?? 0,
      openAlexDiscarded: effectiveOa?.exclusive_discarded_count ?? 0,
      synthesisStatus: latestSynth ? latestSynth.status === 'success' ? 'success' : 'error' : 'none',
      synthesisDurationMs: latestSynth?.duration_ms ?? null,
      synthesisStudiesUsed: latestSynth?.studies_used_count ?? null,
      synthesisError: latestSynth?.error_message ?? null,
      feedbackCount: fbs.length,
      feedbackRatings: fbs
        .map((f) => f.rating)
        .filter((r): r is string => Boolean(r)),
    };
  });
}

export function buildBetaSummary(
  events: RawBetaTelemetryRow[],
  openAlexLogs: RawOpenAlexLogRow[],
  feedback: RawBetaFeedbackRow[]
) {
  const searchEvents = events.filter((e) => e.event_type === 'search');
  const synthEvents = events.filter((e) => e.event_type === 'synthesis');

  const avg = (nums: number[]) =>
    nums.length > 0
      ? Math.round(nums.reduce((a, b) => a + b, 0) / nums.length)
      : 0;

  const bySource: Record<
    string,
    {
      calls: number;
      successes: number;
      errors: number;
      avgDurationMs: number;
      totalDurationMs: number;
      totalFetched: number;
    }
  > = {};

  for (const ev of searchEvents) {
    for (const s of ev.sources_summary ?? []) {
      const entry =
        bySource[s.source] ??
        (bySource[s.source] = {
          calls: 0,
          successes: 0,
          errors: 0,
          avgDurationMs: 0,
          totalDurationMs: 0,
          totalFetched: 0,
        });
      entry.calls += 1;
      if (s.status === 'success') entry.successes += 1;
      else entry.errors += 1;
      entry.totalDurationMs += Number(s.durationMs ?? 0);
      entry.totalFetched += Number(s.fetchedCount ?? 0);
    }
  }
  for (const entry of Object.values(bySource)) {
    entry.avgDurationMs =
      entry.calls > 0 ? Math.round(entry.totalDurationMs / entry.calls) : 0;
  }

  const discardReasons: Record<string, number> = {};
  let oaBefore = 0;
  let oaKept = 0;
  let oaDiscarded = 0;
  for (const log of openAlexLogs) {
    oaBefore += log.exclusive_before_count ?? 0;
    oaKept += log.exclusive_kept_count ?? 0;
    oaDiscarded += log.exclusive_discarded_count ?? 0;
    for (const [reason, count] of Object.entries(
      log.discard_reasons_summary ?? {}
    )) {
      discardReasons[reason] = (discardReasons[reason] ?? 0) + Number(count);
    }
  }

  const feedbackByRating: Record<string, number> = {};
  const feedbackScores: number[] = [];
  for (const fb of feedback) {
    if (fb.rating) {
      feedbackByRating[fb.rating] = (feedbackByRating[fb.rating] ?? 0) + 1;
    }
    if (typeof fb.score === 'number') {
      feedbackScores.push(fb.score);
    }
  }

  const activeUsersMap = new Map<
    string,
    { internalUserId: string; actorRole: string; eventsCount: number; feedbackCount: number }
  >();
  for (const ev of events) {
    const existing = activeUsersMap.get(ev.internal_user_id) ?? {
      internalUserId: ev.internal_user_id,
      actorRole: ev.actor_role,
      eventsCount: 0,
      feedbackCount: 0,
    };
    existing.eventsCount += 1;
    activeUsersMap.set(ev.internal_user_id, existing);
  }
  for (const fb of feedback) {
    const existing = activeUsersMap.get(fb.internal_user_id) ?? {
      internalUserId: fb.internal_user_id,
      actorRole: fb.actor_role,
      eventsCount: 0,
      feedbackCount: 0,
    };
    existing.feedbackCount += 1;
    activeUsersMap.set(fb.internal_user_id, existing);
  }

  return {
    searches: {
      total: searchEvents.length,
      success: searchEvents.filter((e) => e.status === 'success').length,
      partialError: searchEvents.filter((e) => e.status === 'partial_error')
        .length,
      error: searchEvents.filter((e) => e.status === 'error').length,
      avgDurationMs: avg(searchEvents.map((e) => e.duration_ms)),
      avgFinalStudiesCount: avg(
        searchEvents
          .map((e) => e.final_studies_count)
          .filter((n): n is number => typeof n === 'number')
      ),
      bySource,
    },
    syntheses: {
      total: synthEvents.length,
      success: synthEvents.filter((e) => e.status === 'success').length,
      error: synthEvents.filter((e) => e.status === 'error').length,
      avgDurationMs: avg(synthEvents.map((e) => e.duration_ms)),
      avgStudiesUsed: avg(
        synthEvents
          .map((e) => e.studies_used_count)
          .filter((n): n is number => typeof n === 'number')
      ),
      totalAbstractOnlyUsed: synthEvents.reduce(
        (acc, e) => acc + (e.abstract_only_count ?? 0),
        0
      ),
      totalFullTextUsed: synthEvents.reduce(
        (acc, e) => acc + (e.full_text_count ?? 0),
        0
      ),
    },
    openAlexFilter: {
      loggedPasses: openAlexLogs.length,
      exclusiveBeforeTotal: oaBefore,
      exclusiveKeptTotal: oaKept,
      exclusiveDiscardedTotal: oaDiscarded,
      discardReasons,
    },
    feedback: {
      total: feedback.length,
      byRating: feedbackByRating,
      avgScore:
        feedbackScores.length > 0
          ? Number(
              (
                feedbackScores.reduce((a, b) => a + b, 0) /
                feedbackScores.length
              ).toFixed(2)
            )
          : null,
    },
    participants: Array.from(activeUsersMap.values()),
  };
}

export async function queryBetaAdminData(
  admin: SupabaseClient,
  filters: BetaAdminQueryFilters
) {
  let eventsQuery = admin
    .from('beta_telemetry_events')
    .select(TELEMETRY_ADMIN_SELECT)
    .order('created_at', { ascending: false })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.eventType) {
    eventsQuery = eventsQuery.eq('event_type', filters.eventType);
  }
  if (filters.actorRole) {
    eventsQuery = eventsQuery.eq('actor_role', filters.actorRole);
  }
  if (filters.status) {
    eventsQuery = eventsQuery.eq('status', filters.status);
  }
  if (filters.searchId) {
    eventsQuery = eventsQuery.eq('search_id', filters.searchId);
  }

  let oaQuery = admin
    .from('beta_openalex_filter_logs')
    .select(OPENALEX_ADMIN_SELECT)
    .order('created_at', { ascending: false })
    .range(0, Math.max(filters.limit - 1, 99));
  if (filters.searchId) {
    oaQuery = oaQuery.eq('search_id', filters.searchId);
  }

  let fbQuery = admin
    .from('beta_feedback')
    .select(FEEDBACK_ADMIN_SELECT)
    .order('created_at', { ascending: false })
    .range(0, Math.max(filters.limit - 1, 99));
  if (filters.actorRole) {
    fbQuery = fbQuery.eq('actor_role', filters.actorRole);
  }
  if (filters.searchId) {
    fbQuery = fbQuery.eq('search_id', filters.searchId);
  }

  const [
    { data: eventsData, error: eventsErr },
    { data: oaData, error: oaErr },
    { data: fbData, error: fbErr },
    { data: allEventsForSummary, error: summaryEventsErr },
    { data: allOaForSummary, error: summaryOaErr },
    { data: allFbForSummary, error: summaryFbErr },
  ] = await Promise.all([
    eventsQuery,
    oaQuery,
    fbQuery,
    admin
      .from('beta_telemetry_events')
      .select(TELEMETRY_ADMIN_SELECT)
      .order('created_at', { ascending: false })
      .limit(1000),
    admin
      .from('beta_openalex_filter_logs')
      .select(OPENALEX_ADMIN_SELECT)
      .order('created_at', { ascending: false })
      .limit(1000),
    admin
      .from('beta_feedback')
      .select(FEEDBACK_ADMIN_SELECT)
      .order('created_at', { ascending: false })
      .limit(1000),
  ]);

  const firstError =
    eventsErr ?? oaErr ?? fbErr ?? summaryEventsErr ?? summaryOaErr ?? summaryFbErr;
  if (firstError) {
    return { ok: false as const, error: firstError.message };
  }

  const events = (eventsData ?? []) as RawBetaTelemetryRow[];
  const openAlexLogs = (oaData ?? []) as RawOpenAlexLogRow[];
  const feedback = (fbData ?? []) as RawBetaFeedbackRow[];

  const summary = buildBetaSummary(
    (allEventsForSummary ?? []) as RawBetaTelemetryRow[],
    (allOaForSummary ?? []) as RawOpenAlexLogRow[],
    (allFbForSummary ?? []) as RawBetaFeedbackRow[]
  );

  const searchHistory = correlateBetaSearchHistory(
    (allEventsForSummary ?? []) as RawBetaTelemetryRow[],
    (allOaForSummary ?? []) as RawOpenAlexLogRow[],
    (allFbForSummary ?? []) as RawBetaFeedbackRow[]
  ).filter((item) => {
    if (filters.actorRole && item.actorRole !== filters.actorRole) return false;
    if (filters.status && item.status !== filters.status) return false;
    if (filters.searchId && item.searchId !== filters.searchId) return false;
    return true;
  });

  return {
    ok: true as const,
    summary,
    searchHistory: searchHistory.slice(
      filters.offset,
      filters.offset + filters.limit
    ),
    events,
    openAlexLogs,
    feedback,
    ...(filters.searchId
      ? {
          searchDetail: {
            searchId: filters.searchId,
            events,
            openAlexLogs,
            feedback,
          },
        }
      : {}),
  };
}

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text =
    typeof value === 'object' ? JSON.stringify(value) : String(value);
  // Mitigación CSV formula injection (Excel/Sheets)
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function rowsToSafeCsv(
  columns: string[],
  rows: Array<Record<string, unknown>>
): string {
  const header = columns.map(escapeCsvCell).join(',');
  const lines = rows.map((row) =>
    columns.map((col) => escapeCsvCell(row[col])).join(',')
  );
  return [header, ...lines].join('\r\n');
}
