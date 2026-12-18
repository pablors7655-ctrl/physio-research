import { buildInternalUserId, type BetaAccessContext } from '@/lib/beta/auth';
import {
  computeKeyedTelemetryHmac,
  reportInvalidTelemetrySaltOnce,
  validateTelemetrySalt,
} from '@/lib/beta/salt';
import { PHYSIOTHERAPY_LEXICON } from '@/lib/search/clinical-lexicon';
import { PRESERVED_CLINICAL_TERMS } from '@/lib/search/query-repair';
import { evaluateOpenAlexOnlyRelevance } from '@/lib/search/ranking';
import { createSupabaseAdminClient } from '@/lib/supabase/server';
import type {
  SynthesisGuardrailAudit,
  SynthesisResponsePayload,
} from '@/lib/synthesis/schema';
import type {
  ClinicalConcept,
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

const LABELED_PII_CONNECTOR_SPLIT =
  /\s+(?=\[(?:EMAIL|URL|DATE_REDACTED|ID_REDACTED|CREDENTIAL_REDACTED|JWT_REDACTED|REDACTED)\]|(?:dni|nie|nhc|historia|telefono|teléfono|tel|correo|email|paciente|nombre|apellidos|usuario|patient|name|surname)\s*[:=]|(?:consulta|presenta|refiere|acude|tiene|padece|sufre|con|with|presents|suffers|who)\b)/i;

interface CanonicalConceptDefinition {
  role: ClinicalConceptRole;
  englishTerm: string;
  meshTerm: string | null;
}

function normalizeCanonicalConceptKey(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

const CANONICAL_LEXICON_CONCEPTS = (() => {
  const map = new Map<string, CanonicalConceptDefinition>();
  for (const entry of PHYSIOTHERAPY_LEXICON) {
    if (entry.role === 'general') continue;
    const def: CanonicalConceptDefinition = {
      role: entry.role,
      englishTerm: entry.englishTerm,
      meshTerm: entry.meshTerm ?? null,
    };
    map.set(normalizeCanonicalConceptKey(entry.englishTerm), def);
  }
  for (const entry of PHYSIOTHERAPY_LEXICON) {
    if (entry.role === 'general') continue;
    const def: CanonicalConceptDefinition = {
      role: entry.role,
      englishTerm: entry.englishTerm,
      meshTerm: entry.meshTerm ?? null,
    };
    for (const syn of entry.synonyms) {
      const key = normalizeCanonicalConceptKey(syn);
      if (key && !map.has(key)) {
        map.set(key, def);
      }
    }
  }
  return map;
})();

const CANONICAL_PRESERVED_CLINICAL_TERMS = (() => {
  const map = new Map<string, string>();
  for (const item of PRESERVED_CLINICAL_TERMS) {
    map.set(normalizeCanonicalConceptKey(item.canonical), item.canonical);
  }
  return map;
})();

/**
 * Frontera de privacidad para telemetría PICO:
 * descarta cualquier término libre, residual (`role: 'general'`) o generado por IA
 * que no coincida de forma exacta con una entrada canónica del lexicón clínico
 * o de la lista autorizada de términos clínicos preservados.
 */
export function sanitizeDetectedPicConceptsForTelemetry(
  concepts: ClinicalConcept[]
): DetectedPicConceptLog[] {
  const result: DetectedPicConceptLog[] = [];
  const seen = new Set<string>();

  for (const concept of concepts) {
    const key = normalizeCanonicalConceptKey(concept.englishTerm);
    if (!key) continue;

    let resolved: DetectedPicConceptLog | null = null;

    if (concept.role === 'general') {
      const canonicalPreserved = CANONICAL_PRESERVED_CLINICAL_TERMS.get(key);
      if (canonicalPreserved) {
        resolved = {
          role: 'general',
          englishTerm: canonicalPreserved,
          meshTerm: null,
        };
      }
    } else {
      const lexiconMatch = CANONICAL_LEXICON_CONCEPTS.get(key);
      if (lexiconMatch) {
        const preservedRole =
          (lexiconMatch.role === 'intervention' &&
            concept.role === 'comparator') ||
          (lexiconMatch.role === 'comparator' &&
            concept.role === 'intervention')
            ? concept.role
            : lexiconMatch.role;
        resolved = {
          role: preservedRole,
          englishTerm: lexiconMatch.englishTerm,
          meshTerm: lexiconMatch.meshTerm,
        };
      } else {
        const canonicalPreserved = CANONICAL_PRESERVED_CLINICAL_TERMS.get(key);
        if (canonicalPreserved) {
          resolved = {
            role: concept.role,
            englishTerm: canonicalPreserved,
            meshTerm: null,
          };
        }
      }
    }

    if (!resolved) continue;
    const dedupKey = `${resolved.role}:${resolved.englishTerm.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    result.push(resolved);
  }

  return result;
}

export function isRedactedQueryLoggingEnabled(): boolean {
  return process.env.BETA_LOG_REDACTED_QUERY === 'true';
}

export function isFeedbackCommentStorageEnabled(): boolean {
  return process.env.BETA_STORE_FEEDBACK_COMMENTS === 'true';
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

/**
 * Redacta patrones reconocibles de PII y credenciales.
 * IMPORTANTE: ninguna expresión regular garantiza eliminar todos los nombres propios
 * sin etiqueta; la redacción es una defensa adicional y no anonimiza texto libre.
 */
export function redactPotentialPiiAndCredentials(
  rawText: string,
  maxLength: number
): string {
  const noControl = rawText.replace(
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,
    ''
  );
  const collapsed = noControl.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';

  const redacted = collapsed
    // 1. Credenciales y tokens comunes
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[CREDENTIAL_REDACTED]')
    .replace(
      /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?\b/g,
      '[JWT_REDACTED]'
    )
    .replace(
      /\b(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|sb_(?:secret|publishable)_[A-Za-z0-9_-]+)\b/g,
      '[CREDENTIAL_REDACTED]'
    )
    .replace(
      /\b(api[_-]?key|apikey|key|token|secret|password|passwd|pwd|auth)\s*[:=]\s*[^\s&;,"']+/gi,
      '$1=[REDACTED]'
    )
    // 2. Correos y URLs
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]')
    .replace(/https?:\/\/[^\s]+/gi, '[URL]')
    // 3. Valores etiquetados (incluyendo nombres/apellidos de varias palabras sin devorar placeholders ya redactados)
    .replace(
      /\b(paciente|nombre|apellidos|usuario|patient|name|surname|dni|nie|nhc|historia|telefono|teléfono|tel|correo|email)\s*[:=]\s*([^,;.|()\n]{1,80})/gi,
      (fullMatch: string, label: string, value: string) => {
        const trimmedVal = value.trim();
        if (/^\[(?:EMAIL|URL|DATE_REDACTED|ID_REDACTED|CREDENTIAL_REDACTED|JWT_REDACTED|REDACTED)\]$/.test(trimmedVal)) {
          return `${label}: ${trimmedVal}`;
        }
        const parts = value.split(LABELED_PII_CONNECTOR_SPLIT);
        if (parts.length > 1) {
          const rest = parts.slice(1).join('');
          return `${label}: [REDACTED]${rest}`;
        }
        if (/^\[(?:EMAIL|URL)/.test(trimmedVal)) {
          return fullMatch;
        }
        return `${label}: [REDACTED]`;
      }
    )
    // 4. Fechas identificables (dd/mm/yyyy, dd-mm-yyyy, yyyy-mm-dd, "12 de marzo de 1985")
    .replace(
      /\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}[/-]\d{1,2}[/-]\d{1,2})\b/g,
      '[DATE_REDACTED]'
    )
    .replace(
      /\b\d{1,2}\s+de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+de\s+\d{2,4})?\b/gi,
      '[DATE_REDACTED]'
    )
    // 5. DNI / NIE y secuencias numéricas largas / teléfonos
    .replace(
      /\b(?:\d{8}[-\s]?[A-Za-z]|[XYZxyz][-\s]?\d{7}[-\s]?[A-Za-z])\b/g,
      '[ID_REDACTED]'
    )
    .replace(/(?:\+?\d[\d\s().-]{5,}\d)/g, '[ID_REDACTED]')
    .replace(/\s+/g, ' ')
    .trim();

  if (redacted.length <= maxLength) return redacted;
  return `${redacted.slice(0, Math.max(0, maxLength - 3))}...`;
}

export function sanitizeClinicalQueryForTelemetry(rawQuery: string): string {
  return redactPotentialPiiAndCredentials(rawQuery, 240);
}

export function sanitizeFeedbackCommentForTelemetry(rawComment: string): string {
  return redactPotentialPiiAndCredentials(rawComment, 2000);
}

export function hashQueryForTelemetry(
  rawQuery: string,
  rawSalt?: string
): string | null {
  const normalized = rawQuery.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!normalized) return null;
  return computeKeyedTelemetryHmac(normalized, rawSalt);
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
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[CREDENTIAL_REDACTED]')
    .replace(
      /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?\b/g,
      '[JWT_REDACTED]'
    )
    .replace(
      /\b(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|sb_(?:secret|publishable)_[A-Za-z0-9_-]+)\b/g,
      '[CREDENTIAL_REDACTED]'
    )
    .replace(
      /\b(api[_-]?key|apikey|key|token|secret|password|passwd|pwd|auth)\s*[:=]\s*[^\s&;,"']+/gi,
      '$1=[REDACTED]'
    )
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]')
    .replace(/\?[^\s"']+/g, '?[QUERY_REDACTED]')
    .replace(/[A-Za-z]:\\[^\s"']+/g, '[PATH_REDACTED]')
    .replace(/\/(?:var|home|Users|usr|app|opt|srv|etc)\/[^\s"']+/g, '[PATH_REDACTED]')
    .replace(/\s+/g, ' ')
    .trim();

  if (!sanitized) return null;
  return sanitized.length > 240 ? `${sanitized.slice(0, 237)}...` : sanitized;
}

export function buildSanitizedServerErrorResponse(options: {
  scope: string;
  correlationId: string;
  error: unknown;
  publicMessage: string;
  code: string;
  status?: number;
}): Response {
  const rawMessage =
    options.error instanceof Error
      ? options.error
      : options.error &&
          typeof options.error === 'object' &&
          'message' in options.error &&
          typeof (options.error as { message?: unknown }).message === 'string'
        ? (options.error as { message: string }).message
        : options.error;
  const sanitized = sanitizeErrorForTelemetry(rawMessage) ?? 'error interno';
  if (process.env.NODE_ENV !== 'test') {
    console.warn(
      `[PhysioResearch][${options.scope}] (${options.correlationId}) ${sanitized}`
    );
  }
  return Response.json(
    {
      error: options.publicMessage,
      code: options.code,
      correlationId: options.correlationId,
    },
    {
      status: options.status ?? 500,
      headers: { 'x-correlation-id': options.correlationId },
    }
  );
}

export function observeOpenAlexOnlyFilter(
  preFilterStudies: NormalizedStudy[],
  strategy: ClinicalSearchStrategy,
  passStage: OpenAlexPassStage
): OpenAlexFilterObservation {
  const exclusiveStudies = preFilterStudies.filter(
    (s) => s.sources?.length === 1 && s.sources[0] === 'openalex'
  );

  const detectedPicConcepts = sanitizeDetectedPicConceptsForTelemetry(
    strategy.concepts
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

/**
 * La escritura de telemetría se realiza exclusivamente desde el servidor
 * utilizando service_role; nunca hace fallback al cliente autenticado normal.
 */
function getTelemetryDbClient(userId: string | null) {
  if (!userId) return null;
  return createSupabaseAdminClient();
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

    const saltValidation = validateTelemetrySalt();
    if (!saltValidation.valid) {
      reportInvalidTelemetrySaltOnce(saltValidation.reason);
      return;
    }

    const internalUserId = buildInternalUserId(userId);
    const queryHash = hashQueryForTelemetry(input.question);
    if (!internalUserId || !queryHash) {
      return;
    }

    const db = getTelemetryDbClient(userId);
    if (!db) return;

    const actorRole =
      input.access.role === 'owner' ? 'owner' : 'participant';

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

    const queryRedacted = isRedactedQueryLoggingEnabled()
      ? sanitizeClinicalQueryForTelemetry(input.question)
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
        query_redacted: queryRedacted,
        query_hash: queryHash,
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
        detected_pic_concepts: sanitizeDetectedPicConceptsForTelemetry(
          obs.detectedPicConcepts.map((c) => ({
            originalTerm: c.englishTerm,
            englishTerm: c.englishTerm,
            ...(c.meshTerm ? { meshTerm: c.meshTerm } : {}),
            synonyms: [],
            role: c.role,
          }))
        ),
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

    const saltValidation = validateTelemetrySalt();
    if (!saltValidation.valid) {
      reportInvalidTelemetrySaltOnce(saltValidation.reason);
      return;
    }

    const internalUserId = buildInternalUserId(userId);
    if (!internalUserId) return;

    const db = getTelemetryDbClient(userId);
    if (!db) return;

    const actorRole =
      input.access.role === 'owner' ? 'owner' : 'participant';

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
