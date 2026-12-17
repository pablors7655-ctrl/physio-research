import type { FullTextSection, NormalizedStudy } from '@/lib/types';
import type {
  ClinicalSynthesisBlocks,
  GeminiSynthesisOutput,
  SourceLocation,
  SynthesisGuardrailAudit,
  TraceableClaim,
} from '@/lib/synthesis/schema';

export interface EligibleSynthesisStudy {
  citationNumber: number;
  study: NormalizedStudy;
  consultationScope: 'abstract_only' | 'full_text_open';
  fullTextSections: FullTextSection[];
}

/**
 * Filtra únicamente los estudios que contienen evidencia textual real
 * (abstract o texto completo abierto efectivamente recuperado).
 * Excluye `metadata_only` para impedir inferencias desde solo el título.
 */
export function selectEligibleStudiesForSynthesis(
  studies: NormalizedStudy[],
  fullTextByStudyId: Record<string, FullTextSection[]> = {}
): {
  eligible: EligibleSynthesisStudy[];
  excludedMetadataOnlyCount: number;
  excludedProtocolsCount: number;
} {
  const eligible: EligibleSynthesisStudy[] = [];
  let excludedMetadataOnlyCount = 0;
  let excludedProtocolsCount = 0;

  for (const study of studies) {
    if (study.evaluation.studyDesign === 'protocol') {
      excludedProtocolsCount++;
      continue;
    }

    const loadedSections = fullTextByStudyId[study.id] ?? [];
    const hasVerifiedFullText =
      study.consultationScope === 'full_text_open' &&
      loadedSections.length > 0;
    const hasAbstract = Boolean(study.hasAbstract && study.abstract?.trim());

    if (!hasVerifiedFullText && !hasAbstract) {
      excludedMetadataOnlyCount++;
      continue;
    }

    eligible.push({
      citationNumber: eligible.length + 1,
      study,
      consultationScope: hasVerifiedFullText ? 'full_text_open' : 'abstract_only',
      fullTextSections: hasVerifiedFullText ? loadedSections : [],
    });
  }

  return { eligible, excludedMetadataOnlyCount, excludedProtocolsCount };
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

  if (!hasFullText) {
    return {
      value: 'abstract',
      corrected: requested !== 'abstract',
    };
  }

  if (hasAbstractOnly && hasFullText) {
    return {
      value: 'abstract_and_full_text',
      corrected: requested !== 'abstract_and_full_text',
    };
  }

  if (requested === 'abstract') {
    return { value: 'abstract', corrected: false };
  }
  return {
    value: 'full_text',
    corrected: requested !== 'full_text',
  };
}

function sanitizeTextAgainstFabrications(
  text: string,
  maxCitationNumber: number,
  validDois: Set<string>,
  validPmids: Set<string>
): {
  text: string;
  outOfRangeCitations: number;
  fabricatedIdentifiers: number;
} {
  let outOfRangeCitations = 0;
  let fabricatedIdentifiers = 0;

  // 1. Verificar citas numéricas tipo [1], [2], [99]
  let cleaned = text.replace(/\[(\d+)\]/g, (full, numStr: string) => {
    const num = Number(numStr);
    if (!Number.isInteger(num) || num < 1 || num > maxCitationNumber) {
      outOfRangeCitations++;
      return '';
    }
    return full;
  });

  // 2. Verificar DOIs literales mencionados en el texto generado
  cleaned = cleaned.replace(
    /\b10\.\d{4,9}\/[^\s,;)\]]+/gi,
    (matchedDoi: string) => {
      const normalized = matchedDoi.replace(/\.+$/, '').toLowerCase();
      if (!validDois.has(normalized)) {
        fabricatedIdentifiers++;
        return '[DOI no verificado omitido]';
      }
      return matchedDoi;
    }
  );

  // 3. Verificar PMIDs literales mencionados en el texto generado
  cleaned = cleaned.replace(
    /\bPMID\s*:?\s*(\d{5,9})\b/gi,
    (full: string, pmidDigits: string) => {
      if (!validPmids.has(pmidDigits)) {
        fabricatedIdentifiers++;
        return '[PMID no verificado omitido]';
      }
      return full;
    }
  );

  cleaned = cleaned.replace(/[ \t]{2,}/g, ' ').trim();
  return { text: cleaned, outOfRangeCitations, fabricatedIdentifiers };
}

/**
 * Guardrail determinista post-generación:
 * - Elimina cualquier study_id inventado o ajeno al paquete de entrada (incluyendo metadata_only).
 * - Elimina afirmaciones huérfanas sin ningún estudio válido asociado.
 * - Fuerza `source_location` a reflejar el `consultationScope` real consultado.
 * - Asegura coherencia de `evidence_relationship` si hay estudios contradictorios.
 * - Detecta y neutraliza citas [N] fuera de rango y DOIs/PMIDs no presentes en los estudios recuperados.
 */
export function validateAndSanitizeSynthesis(
  raw: GeminiSynthesisOutput,
  eligibleStudies: EligibleSynthesisStudy[]
): {
  sanitized: GeminiSynthesisOutput;
  audit: SynthesisGuardrailAudit;
} {
  const scopeById = new Map<string, 'abstract_only' | 'full_text_open'>();
  const designById = new Map<string, NormalizedStudy['evaluation']['studyDesign']>();
  const validDois = new Set<string>();
  const validPmids = new Set<string>();
  const aliasToStudyId = new Map<string, string>();

  for (const item of eligibleStudies) {
    const sid = item.study.id;
    scopeById.set(sid, item.consultationScope);
    designById.set(sid, item.study.evaluation.studyDesign);
    aliasToStudyId.set(sid.toLowerCase(), sid);
    aliasToStudyId.set(`[${item.citationNumber}]`, sid);
    aliasToStudyId.set(String(item.citationNumber), sid);
    if (item.study.doi) {
      const cleanDoi = item.study.doi.trim().toLowerCase();
      validDois.add(cleanDoi);
      aliasToStudyId.set(cleanDoi, sid);
      aliasToStudyId.set(`doi:${cleanDoi}`, sid);
      aliasToStudyId.set(`https://doi.org/${cleanDoi}`, sid);
    }
    if (item.study.pmid) {
      const cleanPmid = item.study.pmid.trim();
      validPmids.add(cleanPmid);
      aliasToStudyId.set(cleanPmid, sid);
      aliasToStudyId.set(`pmid:${cleanPmid}`, sid);
    }
  }

  const resolveEligibleStudyId = (rawId: string): string | null => {
    const trimmed = rawId.trim();
    if (scopeById.has(trimmed)) return trimmed;
    const normalized = trimmed
      .toLowerCase()
      .replace(/^(pmid|doi)\s*:\s*/i, '$1:')
      .trim();
    return aliasToStudyId.get(normalized) ?? aliasToStudyId.get(trimmed) ?? null;
  };

  let removedInvalidStudyIds = 0;
  let droppedOrphanClaims = 0;
  let correctedSourceLocations = 0;
  let normalizedRelationships = 0;
  let removedOutOfRangeCitations = 0;
  let removedFabricatedIdentifiers = 0;

  const sanitizeBlock = (value: string): string => {
    const res = sanitizeTextAgainstFabrications(
      value,
      eligibleStudies.length,
      validDois,
      validPmids
    );
    removedOutOfRangeCitations += res.outOfRangeCitations;
    removedFabricatedIdentifiers += res.fabricatedIdentifiers;
    return res.text;
  };

  const sanitizedClinicalSynthesis: ClinicalSynthesisBlocks = {
    what_we_know: sanitizeBlock(raw.clinical_synthesis.what_we_know),
    what_we_do_not_know: sanitizeBlock(
      raw.clinical_synthesis.what_we_do_not_know
    ),
    contradictory_results: sanitizeBlock(
      raw.clinical_synthesis.contradictory_results
    ),
    statistical_vs_clinical_relevance: sanitizeBlock(
      raw.clinical_synthesis.statistical_vs_clinical_relevance
    ),
  };

  const validClaims: TraceableClaim[] = [];

  for (const claim of raw.claims) {
    const supporting: string[] = [];
    for (const rawId of claim.supporting_study_ids) {
      const id = resolveEligibleStudyId(rawId);
      if (id && !supporting.includes(id)) {
        supporting.push(id);
      } else if (!id) {
        removedInvalidStudyIds++;
      }
    }

    const contradicting: string[] = [];
    for (const rawId of claim.contradicting_study_ids) {
      const id = resolveEligibleStudyId(rawId);
      if (id && !contradicting.includes(id) && !supporting.includes(id)) {
        contradicting.push(id);
      } else if (!id) {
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
    const lowEvidenceDesigns = new Set<
      NormalizedStudy['evaluation']['studyDesign']
    >(['case_report', 'preprint']);
    const onlyLowEvidence =
      allReferenced.length > 0 &&
      allReferenced.every((id) => {
        const d = designById.get(id);
        return d !== undefined && lowEvidenceDesigns.has(d);
      });

    if (contradicting.length > 0 && relationship !== 'contradictory') {
      relationship = 'contradictory';
      normalizedRelationships++;
    } else if (
      contradicting.length === 0 &&
      relationship === 'contradictory'
    ) {
      relationship = onlyLowEvidence
        ? 'insufficient_evidence'
        : supporting.length > 1
          ? 'direct_support'
          : 'partial_support';
      normalizedRelationships++;
    } else if (
      onlyLowEvidence &&
      (relationship === 'direct_support' || relationship === 'partial_support')
    ) {
      relationship = 'insufficient_evidence';
      normalizedRelationships++;
    }

    validClaims.push({
      ...claim,
      claim_id: claim.claim_id.trim() || `C${validClaims.length + 1}`,
      claim_text: sanitizeBlock(claim.claim_text),
      explanation: sanitizeBlock(claim.explanation),
      confidence_or_uncertainty: sanitizeBlock(claim.confidence_or_uncertainty),
      supporting_study_ids: supporting,
      contradicting_study_ids: contradicting,
      evidence_relationship: relationship,
      source_location: sourceCheck.value,
    });
  }

  return {
    sanitized: {
      clinical_synthesis: sanitizedClinicalSynthesis,
      claims: validClaims,
    },
    audit: {
      droppedOrphanClaims,
      removedInvalidStudyIds,
      correctedSourceLocations,
      normalizedRelationships,
      removedOutOfRangeCitations,
      removedFabricatedIdentifiers,
    },
  };
}
