import { createHash } from 'node:crypto';
import type { BetaAccessContext } from '@/lib/beta/auth';
import { evaluateOpenAlexOnlyRelevance } from '@/lib/search/ranking';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from '@/lib/supabase/server';
import type {
  SynthesisGuardrailAudit,
  SynthesisResponsePayload,
} from '@/lib/synthesis/schema';
import type {
  ClinicalConceptRole,
  ClinicalSearchStrategy,
  NormalizedStudy,
  SearchFilters,
  SearchResponsePayload,
} from '@/lib/types';

export type OpenAlexPassStage = 'initial' | 'repair' | 'merged' | 'final';

export interface OpenAlexEvaluatedStudyLog {
  studyId: string;
  pmid: string | null;
  doi: string | null;
  year: number | null;
  keep: boolean;
  reason: string;
  matchedPopulationCount: number;
  matchedActionCount: number;
  totalConceptsMatched: number;
  totalConcepts: number;
}

export interface DetectedPicConceptLog {
  role: ClinicalConceptRole;
  englishTerm: string;
  meshTerm: string | null;
}

export interface OpenAlexFilterObservation {
  passStage: OpenAlexPassStage;
  exclusiveBeforeCount: number;
  exclusiveKeptCount: number;
  exclusiveDiscardedCount: number;
  detectedPicConcepts: DetectedPicConceptLog[];
  evaluatedStudies: OpenAlexEvaluatedStudyLog[];
  discardReasonsSummary: Record<string, number>;
}

export function getAppVersionForTelemetry(): string | null {
  const candidates = [
    process.env.VERCEL_GIT_COMMIT_SHA,
    process.env.GIT_COMMIT_SHA,
    process.env.NEXT_PUBLIC_APP_VERSION,
    process.env.APP_VERSION,
    process.env.npm_package_version,
  ];
  for (const raw of candidates) {
    const trimmed = raw?.trim();
    if (trimmed) {
      return trimmed.length > 40 ? trimmed.slice(0, 12) : trimmed;
    }
  }
  return null;
}

export function sanitizeClinicalQueryForTelemetry(rawQuery: string): string {
  const collapsed = rawQuery.replace(/\s+/g, ' ').trim();
  const redacted = collapsed
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]')
    .replace(/https?:\/\/[^\s]+/gi, '[URL]')
    .replace(
      /\b(paciente|nombre|apellidos|dni|nie|nhc|telefono|teléfono|correo|email)\s*[:=]\s*[^\s,;]+/gi,
      '$1:[REDACTED]'
    )
    .replace(/\b(?:\d{8}[A-Za-z]|[XYZxyz]\d{7}[A-Za-z])\b/g, '[ID_REDACTED]')
    .replace(/(?:\+?\d[\d\s().-]{5,}\d)/g, '[ID_REDACTED]');

  return redacted.length > 240 ? `${redacted.slice(0, 237)}...` : redacted;
}

export function hashQueryForTelemetry(rawQuery: string): string {
  const normalized = rawQuery.replace(/\s+/g, ' ').trim().toLowerCase();
  return createHash('sha256').update(normalized).digest('hex');
}

export function sanitizeErrorForTelemetry(error: unknown): string | null {
  if (!error) return null;
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Error técnico no especificado';

  const sanitized = raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(
      /\b(api[_-]?key|apikey|key|token|secret|password)\s*[:=]\s*[^\s&;,"']+/gi,
      '$1=[REDACTED]'
    )
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]')
    .replace(/\?[^\s"']+/g, '?[QUERY_REDACTED]')
    .replace(/\s+/g, ' ')
    .trim();

  if (!sanitized) return null;
  return sanitized.length > 240 ? `${sanitized.slice(0, 237)}...` : sanitized;
}

export function observeOpenAlexOnlyFilter(
  preFilterStudies: NormalizedStudy[],
  strategy: ClinicalSearchStrategy,
  passStage: OpenAlexPassStage
): OpenAlexFilterObservation {
  const exclusiveStudies = preFilterStudies.filter(
    (s) => s.sources?.length === 1 && s.sources[0] === 'openalex'
  );

  const detectedPicConcepts: DetectedPicConceptLog[] = strategy.concepts.map(
    (c) => ({
      role: c.role,
      englishTerm: c.englishTerm,
      meshTerm: c.meshTerm ?? null,
    })
  );

  const evaluatedStudies: OpenAlexEvaluatedStudyLog[] = [];
  const discardReasonsSummary: Record<string, number> = {};
  let exclusiveKeptCount = 0;
  let exclusiveDiscardedCount = 0;

  for (const study of exclusiveStudies) {
    const evaluation = evaluateOpenAlexOnlyRelevance(study, strategy);
    if (evaluation.keep) {
      exclusiveKeptCount += 1;
    } else {
      exclusiveDiscardedCount += 1;
      discardReasonsSummary[evaluation.reason] =
        (discardReasonsSummary[evaluation.reason] ?? 0) + 1;
    }

    if (evaluatedStudies.length < 50) {
      evaluatedStudies.push({
        studyId: study.id,
        pmid: study.pmid ?? null,
        doi: study.doi ?? null,
        year: study.year ?? null,
        keep: evaluation.keep,
        reason: evaluation.reason,
        matchedPopulationCount: evaluation.matchedPopulationCount,
        matchedActionCount: evaluation.matchedActionCount,
        totalConceptsMatched: evaluation.totalConceptsMatched,
        totalConcepts: evaluation.totalConcepts,
      });
    }
  }

  return {
    passStage,
    exclusiveBeforeCount: exclusiveStudies.length,
    exclusiveKeptCount,
    exclusiveDiscardedCount,
    detectedPicConcepts,
    evaluatedStudies,
    discardReasonsSummary,
  };
}

function sanitizeGuardrailAuditForTelemetry(
  audit: SynthesisGuardrailAudit
): Record<string, number> {
  return {
    droppedOrphanClaims: audit.droppedOrphanClaims,
    removedInvalidStudyIds: audit.removedInvalidStudyIds,
    correctedSourceLocations: audit.correctedSourceLocations,
    normalizedRelationships: audit.normalizedRelationships,
    removedOutOfRangeCitations: audit.removedOutOfRangeCitations,
    removedFabricatedIdentifiers: audit.removedFabricatedIdentifiers,
    unverifiedStatisticalClaims: audit.unverifiedStatisticalClaims ?? 0,
    downgradedForLowOverlap: audit.downgradedForLowOverlap ?? 0,
    unverifiedNarrativeStatsCount: audit.unverifiedNarrativeStatsCount ?? 0,
  };
}

function buildClaimBackingTelemetry(synthesis: SynthesisResponsePayload) {
  const citationById = new Map(
    synthesis.study_citations.map((c) => [c.studyId, c])
  );
  const referencedIds = new Set<string>();

  const claimLinks = synthesis.claims.map((claim) => {
    for (const id of claim.supporting_study_ids) referencedIds.add(id);
    for (const id of claim.contradicting_study_ids) referencedIds.add(id);
    return {
      claimId: claim.claim_id,
      supportingStudyIds: claim.supporting_study_ids,
      contradictingStudyIds: claim.contradicting_study_ids,
      sourceLocation: claim.source_location,
    };
  });

  const backedStudies = Array.from(referencedIds).map((studyId) => {
    const ref = citationById.get(studyId);
    return {
      studyId,
      pmid: ref?.pmid ?? null,
      doi: ref?.doi ?? null,
      consultationScope: ref?.consultationScope ?? null,
    };
  });

  return {
    claimsCount: synthesis.claims.length,
    claimLinks,
    backedStudies,
  };
}

async function getTelemetryDbClient(userId: string | null) {
  if (!userId) return null;

  const admin = createSupabaseAdminClient();
  if (admin) return admin;

  if (!isSupabaseConfigured()) return null;
  try {
    return await createSupabaseServerClient();
  } catch {
    return null;
  }
}

export interface SearchTelemetryInput {
  access: BetaAccessContext;
  correlationId: string;
  searchId: string | null;
  question: string;
  filters?: SearchFilters;
  status: 'success' | 'partial_error' | 'error';
  httpStatus: number;
  durationMs: number;
  errorCode?: string;
  errorMessage?: unknown;
  payload?: SearchResponsePayload;
  openAlexObservations?: OpenAlexFilterObservation[];
}

export async function recordSearchTelemetrySafe(
  input: SearchTelemetryInput
): Promise<void> {
  try {
    const userId = input.access.userId;
    if (!userId) return;

    const db = await getTelemetryDbClient(userId);
    if (!db) return;

    const actorRole =
      input.access.role === 'owner' ? 'owner' : 'participant';
    const internalUserId = input.access.internalUserId ?? 'usr_unknown';

    const sourcesSummary = input.payload
      ? input.payload.audit.sources.map((s) => ({
          source: s.source,
          status: s.status,
          totalFound: s.totalFound,
          fetchedCount: s.fetchedCount,
          durationMs: s.durationMs,
          usedRelaxedFallback: Boolean(s.usedRelaxedFallback),
          ...(s.errorMessage
            ? { errorMessage: sanitizeErrorForTelemetry(s.errorMessage) }
            : {}),
        }))
      : null;

    const { data: insertedEvent, error: insertError } = await db
      .from('beta_telemetry_events')
      .insert({
        event_type: 'search',
        search_id: input.searchId,
        correlation_id: input.correlationId,
        user_id: userId,
        internal_user_id: internalUserId,
        actor_role: actorRole,
        app_version: getAppVersionForTelemetry(),
        status: input.status,
        http_status: input.httpStatus,
        error_code: input.errorCode ?? null,
        error_message: sanitizeErrorForTelemetry(input.errorMessage),
        duration_ms: Math.max(0, Math.round(input.durationMs)),
        query_redacted: sanitizeClinicalQueryForTelemetry(input.question),
        query_hash: hashQueryForTelemetry(input.question),
        query_length: input.question.trim().length,
        filters_applied: input.filters ?? null,
        query_builder_mode: input.payload?.strategy.queryBuilderMode ?? null,
        translation_status:
          input.payload?.strategy.repairAudit?.translationStatus ?? null,
        repair_applied: input.payload?.strategy.repairAudit?.repaired ?? null,
        sources_summary: sourcesSummary,
        raw_total: input.payload?.audit.deduplication.rawTotal ?? null,
        deduplicated_total:
          input.payload?.audit.deduplication.deduplicatedTotal ?? null,
        duplicates_removed:
          input.payload?.audit.deduplication.duplicatesRemoved ?? null,
        final_studies_count: input.payload?.studies.length ?? null,
      })
      .select('id')
      .single();

    if (insertError) {
      if (process.env.NODE_ENV !== 'test') {
        console.warn(
          `[PhysioResearch][BetaTelemetry] Error registrando evento search: ${insertError.message}`
        );
      }
      return;
    }

    const observations = input.openAlexObservations ?? [];
    if (observations.length > 0 && insertedEvent?.id) {
      const openAlexRows = observations.map((obs) => ({
        telemetry_event_id: insertedEvent.id as string,
        search_id: input.searchId,
        correlation_id: input.correlationId,
        user_id: userId,
        internal_user_id: internalUserId,
        pass_stage: obs.passStage,
        exclusive_before_count: obs.exclusiveBeforeCount,
        exclusive_kept_count: obs.exclusiveKeptCount,
        exclusive_discarded_count: obs.exclusiveDiscardedCount,
        detected_pic_concepts: obs.detectedPicConcepts,
        evaluated_studies: obs.evaluatedStudies,
        discard_reasons_summary: obs.discardReasonsSummary,
      }));

      const { error: oaError } = await db
        .from('beta_openalex_filter_logs')
        .insert(openAlexRows);

      if (oaError && process.env.NODE_ENV !== 'test') {
        console.warn(
          `[PhysioResearch][BetaTelemetry] Error registrando filtro OpenAlex: ${oaError.message}`
        );
      }
    }
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn(
        `[PhysioResearch][BetaTelemetry] Excepción en telemetría search: ${sanitizeErrorForTelemetry(err) ?? 'desconocida'}`
      );
    }
  }
}

export interface SynthesisTelemetryInput {
  access: BetaAccessContext;
  correlationId: string;
  searchId: string | null;
  status: 'success' | 'error';
  httpStatus: number;
  durationMs: number;
  errorCode?: string;
  errorMessage?: unknown;
  studiesSelectedCount?: number;
  fullTextAudit?: {
    attempted: number;
    succeededOpen: number;
    partial: number;
    notAccessible: number;
    failed: number;
  } | null;
  synthesis?: SynthesisResponsePayload;
}

export async function recordSynthesisTelemetrySafe(
  input: SynthesisTelemetryInput
): Promise<void> {
  try {
    const userId = input.access.userId;
    if (!userId) return;

    const db = await getTelemetryDbClient(userId);
    if (!db) return;

    const actorRole =
      input.access.role === 'owner' ? 'owner' : 'participant';
    const internalUserId = input.access.internalUserId ?? 'usr_unknown';

    const { error } = await db.from('beta_telemetry_events').insert({
      event_type: 'synthesis',
      search_id: input.searchId,
      correlation_id: input.correlationId,
      user_id: userId,
      internal_user_id: internalUserId,
      actor_role: actorRole,
      app_version: getAppVersionForTelemetry(),
      status: input.status,
      http_status: input.httpStatus,
      error_code: input.errorCode ?? null,
      error_message: sanitizeErrorForTelemetry(input.errorMessage),
      duration_ms: Math.max(0, Math.round(input.durationMs)),
      studies_used_count:
        input.synthesis?.metadata.studiesAnalyzedCount ??
        input.studiesSelectedCount ??
        null,
      studies_excluded_metadata_only:
        input.synthesis?.metadata.studiesExcludedMetadataOnlyCount ?? null,
      excluded_protocols_count:
        input.synthesis?.metadata.excludedProtocolsCount ?? null,
      abstract_only_count: input.synthesis?.metadata.abstractOnlyCount ?? null,
      full_text_count: input.synthesis?.metadata.fullTextCount ?? null,
      full_text_audit_summary: input.fullTextAudit
        ? {
            attempted: input.fullTextAudit.attempted,
            succeededOpen: input.fullTextAudit.succeededOpen,
            partial: input.fullTextAudit.partial,
            notAccessible: input.fullTextAudit.notAccessible,
            failed: input.fullTextAudit.failed,
          }
        : null,
      claim_supporting_study_ids: input.synthesis
        ? buildClaimBackingTelemetry(input.synthesis)
        : null,
      guardrail_audit: input.synthesis
        ? sanitizeGuardrailAuditForTelemetry(
            input.synthesis.metadata.guardrailAudit
          )
        : null,
      synthesis_model: input.synthesis?.metadata.model ?? null,
    });

    if (error && process.env.NODE_ENV !== 'test') {
      console.warn(
        `[PhysioResearch][BetaTelemetry] Error registrando evento synthesis: ${error.message}`
      );
    }
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn(
        `[PhysioResearch][BetaTelemetry] Excepción en telemetría synthesis: ${sanitizeErrorForTelemetry(err) ?? 'desconocida'}`
      );
    }
  }
}
