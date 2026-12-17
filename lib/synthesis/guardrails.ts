import type { NormalizedStudy } from '@/lib/types';
import type {
  GeminiSynthesisOutput,
  SourceLocation,
  SynthesisGuardrailAudit,
  TraceableClaim,
} from '@/lib/synthesis/schema';

export interface EligibleSynthesisStudy {
  citationNumber: number;
  study: NormalizedStudy;
  consultationScope: 'abstract_only' | 'full_text_open';
}

/**
 * Filtra únicamente los estudios que contienen evidencia textual real
 * (abstract o texto completo abierto). Excluye `metadata_only` para impedir
 * que el modelo infiera resultados a partir solo del título.
 */
export function selectEligibleStudiesForSynthesis(studies: NormalizedStudy[]): {
  eligible: EligibleSynthesisStudy[];
  excludedMetadataOnlyCount: number;
} {
  const eligible: EligibleSynthesisStudy[] = [];
  let excludedMetadataOnlyCount = 0;

  for (const study of studies) {
    if (
      study.consultationScope === 'metadata_only' ||
      !study.hasAbstract ||
      !study.abstract
    ) {
      excludedMetadataOnlyCount++;
      continue;
    }

    eligible.push({
      citationNumber: eligible.length + 1,
      study,
      consultationScope:
        study.consultationScope === 'full_text_open'
          ? 'full_text_open'
          : 'abstract_only',
    });
  }

  return { eligible, excludedMetadataOnlyCount };
}

function resolveAllowedSourceLocation(
  requested: SourceLocation,
  referencedIds: string[],
  scopeById: Map<string, 'abstract_only' | 'full_text_open'>
): { value: SourceLocation; corrected: boolean } {
  let hasAbstractOnly = false;
  let hasFullText = false;

  for (const id of referencedIds) {
    const scope = scopeById.get(id);
    if (scope === 'full_text_open') hasFullText = true;
    else hasAbstractOnly = true;
  }

  // Si ningún estudio vinculado fue consultado a texto completo, es obligatorio marcar 'abstract'
  if (!hasFullText) {
    return {
      value: 'abstract',
      corrected: requested !== 'abstract',
    };
  }

  // Si hay mezcla de abstract y texto completo
  if (hasAbstractOnly && hasFullText) {
    return {
      value: 'abstract_and_full_text',
      corrected: requested !== 'abstract_and_full_text',
    };
  }

  // Solo texto completo
  if (requested === 'abstract') {
    return { value: 'abstract', corrected: false };
  }
  return {
    value: 'full_text',
    corrected: requested !== 'full_text',
  };
}

/**
 * Guardrail determinista post-generación:
 * - Elimina cualquier study_id inventado o ajeno al paquete de entrada.
 * - Elimina afirmaciones huérfanas sin ningún estudio válido asociado.
 * - Fuerza `source_location` a reflejar el `consultationScope` real consultado.
 * - Asegura coherencia de `evidence_relationship` si hay estudios contradictorios.
 */
export function validateAndSanitizeSynthesis(
  raw: GeminiSynthesisOutput,
  eligibleStudies: EligibleSynthesisStudy[]
): {
  sanitized: GeminiSynthesisOutput;
  audit: SynthesisGuardrailAudit;
} {
  const scopeById = new Map<string, 'abstract_only' | 'full_text_open'>();
  for (const item of eligibleStudies) {
    scopeById.set(item.study.id, item.consultationScope);
  }

  let removedInvalidStudyIds = 0;
  let droppedOrphanClaims = 0;
  let correctedSourceLocations = 0;
  let normalizedRelationships = 0;

  const validClaims: TraceableClaim[] = [];

  for (const claim of raw.claims) {
    const supporting: string[] = [];
    for (const id of claim.supporting_study_ids) {
      if (scopeById.has(id) && !supporting.includes(id)) {
        supporting.push(id);
      } else if (!scopeById.has(id)) {
        removedInvalidStudyIds++;
      }
    }

    const contradicting: string[] = [];
    for (const id of claim.contradicting_study_ids) {
      if (
        scopeById.has(id) &&
        !contradicting.includes(id) &&
        !supporting.includes(id)
      ) {
        contradicting.push(id);
      } else if (!scopeById.has(id)) {
        removedInvalidStudyIds++;
      }
    }

    const allReferenced = [...supporting, ...contradicting];
    if (allReferenced.length === 0) {
      droppedOrphanClaims++;
      continue;
    }

    const sourceCheck = resolveAllowedSourceLocation(
      claim.source_location,
      allReferenced,
      scopeById
    );
    if (sourceCheck.corrected) {
      correctedSourceLocations++;
    }

    let relationship = claim.evidence_relationship;
    if (contradicting.length > 0 && relationship !== 'contradictory') {
      relationship = 'contradictory';
      normalizedRelationships++;
    } else if (
      contradicting.length === 0 &&
      relationship === 'contradictory'
    ) {
      relationship = supporting.length > 1 ? 'direct_support' : 'partial_support';
      normalizedRelationships++;
    }

    validClaims.push({
      ...claim,
      claim_id: claim.claim_id.trim() || `C${validClaims.length + 1}`,
      supporting_study_ids: supporting,
      contradicting_study_ids: contradicting,
      evidence_relationship: relationship,
      source_location: sourceCheck.value,
    });
  }

  return {
    sanitized: {
      clinical_synthesis: raw.clinical_synthesis,
      claims: validClaims,
    },
    audit: {
      droppedOrphanClaims,
      removedInvalidStudyIds,
      correctedSourceLocations,
      normalizedRelationships,
    },
  };
}
