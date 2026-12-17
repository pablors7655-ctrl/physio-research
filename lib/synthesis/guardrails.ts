import { PHYSIOTHERAPY_LEXICON } from '@/lib/search/clinical-lexicon';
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

export interface StatisticalGroundingAudit {
  isGrounded: boolean;
  ungroundedTokens: string[];
  claimsUnverifiedMcid: boolean;
}

export interface ClaimStudyOverlapResult {
  hasOverlap: boolean;
  matchedTerms: string[];
  checkedTermsCount: number;
  overlapRatio: number;
}

const CLAIM_STOPWORDS = new Set([
  'para', 'como', 'sobre', 'entre', 'frente', 'contra', 'desde', 'hasta',
  'estudio', 'estudios', 'evidencia', 'resultado', 'resultados', 'muestra',
  'muestran', 'indica', 'indican', 'sugiere', 'sugieren', 'observa', 'observan',
  'reporta', 'reportan', 'puede', 'pueden', 'mayor', 'menor', 'mejor', 'similar',
  'clinico', 'clinica', 'clinicos', 'clinicas', 'corto', 'medio', 'largo',
  'plazo', 'grupo', 'grupos', 'control', 'comparacion', 'diferencia',
  'diferencias', 'significativa', 'significativo', 'estadisticamente',
  'relevancia', 'pacientes', 'personas', 'sujetos', 'adultos', 'hombres',
  'mujeres', 'aplicacion', 'programa', 'protocolo', 'intervencion', 'tratamiento',
  'manejo', 'terapia', 'combinada', 'combinado', 'aislada', 'aislado', 'solo',
  'sola', 'adicion', 'respecto', 'seguimiento', 'semanas', 'meses', 'anos',
  'ningun', 'ninguna', 'existe', 'existen', 'embargo', 'aunque', 'mientras',
  'durante', 'mediante', 'traves', 'efectivo', 'efectiva', 'eficaz', 'superior',
  'beneficio', 'beneficios', 'mejora', 'mejoran', 'mejorar', 'mejoria',
  'reduce', 'reducen', 'reducir', 'reduccion', 'aumento', 'aumenta',
]);

/**
 * Equivalencias bilingües (ES <-> EN) de raíces clínicas para verificar
 * solapamiento real entre una afirmación en español y estudios en inglés.
 */
const BILINGUAL_CONCEPT_EQUIVALENTS: Array<[RegExp, RegExp]> = [
  [/dolor/i, /\bpain\b|\banalges|\bhypoalges|\btenderness|\bsoreness/i],
  [/ejercicio|entrenamiento/i, /\bexercise\b|\btraining\b|\bloading\b|\bworkout/i],
  [/excentr/i, /\beccentric\b/i],
  [/fuerza/i, /\bstrength\b|\bresistance\b|\bpower\b/i],
  [/resistencia|heavy slow/i, /\bresistance\b|\bhsr\b|\bheavy slow/i],
  [/control motor|estabiliz/i, /\bmotor control\b|\bstabilization\b|\bcore\b/i],
  [/terapia manual|manipulacion|moviliz/i, /\bmanual therapy\b|\bmanipulat|\bmobiliz|\bmwm\b/i],
  [/puncion seca|aguja/i, /\bdry needling\b|\bneedling\b/i],
  [/ondas de choque|eswt/i, /\bshockwave\b|\bshock wave\b|\beswt\b/i],
  [/tendinopat|tendon|tendinit/i, /\btendinopath|\btendon\b|\btendinitis|\bjumper/i],
  [/rotul/i, /\bpatell/i],
  [/aquil/i, /\bachilles\b/i],
  [/hombro|subacrom|pinzamiento|manguito/i, /\bshoulder\b|\bsubacromial\b|\bimpingement\b|\brotator cuff/i],
  [/infraespin/i, /\binfraspinatus\b/i],
  [/supraespin/i, /\bsupraspinatus\b/i],
  [/trapecio/i, /\btrapezius\b/i],
  [/lumbar|lumbalgia/i, /\blumbar\b|\blow back\b|\bclbp\b|\blbp\b/i],
  [/cervical|cervicalgia|cuello/i, /\bcervical\b|\bneck\b/i],
  [/radiculopat/i, /\bradiculopath/i],
  [/rodilla|gonartrosis/i, /\bknee\b|\bpatellofemoral|\bgonarthrosis/i],
  [/cadera|coxartrosis/i, /\bhip\b|\bcoxarthrosis/i],
  [/tobillo|esguince|inestabilidad/i, /\bankle\b|\bsprain\b|\binstability\b|\bcai\b/i],
  [/artrosis|osteoartr/i, /\bosteoarthritis\b|\barthrosis/i],
  [/epicondil|codo/i, /\bepicondyl|\belbow\b|\btennis elbow/i],
  [/fibromialgia/i, /\bfibromyalgia\b/i],
  [/educacion|neurociencia|pne/i, /\beducation\b|\bneuroscience\b|\bpne\b/i],
  [/kinesiofobia|miedo/i, /\bkinesiophobia\b|\bfear/i],
  [/discapacidad|funcional|funcion/i, /\bdisability\b|\bfunction|\bndi\b|\bodi\b|\bvisa/i],
  [/rango de movimiento|movilidad|\brom\b/i, /\brange of motion\b|\bprom\b|\brom\b|\bmobility\b/i],
  [/retorno al deporte|\brts\b|vuelta/i, /\breturn to sport\b|\breturn to play\b|\brts\b/i],
  [/ligamento cruzado|\blca\b|\bacl/i, /\banterior cruciate\b|\bacl\b|\baclr\b/i],
  [/flujo sanguineo|\bbfr\b/i, /\bblood flow restriction\b|\bbfr\b/i],
  [/cirugia|quirurg|descompresion|artroscop/i, /\bsurgery\b|\bsurgical\b|\bdecompression\b|\barthroscop/i],
  [/placebo|simulado|sham/i, /\bplacebo\b|\bsham\b/i],
  [/aerob/i, /\baerobic\b|\bwalking\b|\bendurance\b/i],
  [/neuromuscular/i, /\bneuromuscular\b|\bbalance\b|\bpropriocept/i],
  [/graduado|graduada/i, /\bgraded\b/i],
  [/acuatico|agua|hidroterap/i, /\baquatic\b|\bwater\b|\bhydrotherapy\b/i],
  [/traccion/i, /\btraction\b/i],
  [/multimodal/i, /\bmultimodal\b|\bcombined\b/i],
  [/mulligan/i, /\bmulligan\b|\bmwm\b/i],
  [/paciente/i, /\bpatient|\bparticipant|\bsubject|\badult|\bathlete|\bfemale|\bmen\b|\bwomen\b/i],
  [/lesion|lesiones/i, /\binjur/i],
  [/ecograf/i, /\bultrasound\b|\bsonograph/i],
  [/acupuntura/i, /\bacupuncture\b/i],
  [/femur|fractura/i, /\bfemur\b|\bfemoral\b|\bfracture\b/i],
  [/laser/i, /\blaser\b/i],
  [/farmac|aines|medicamento/i, /\bdrug\b|\bmedication\b|\bnsaid/i],
];

function normalizeForMatch(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[−–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildCitedCorpusText(citedStudies: EligibleSynthesisStudy[]): string {
  const parts: string[] = [];
  for (const item of citedStudies) {
    parts.push(item.study.title);
    if (item.study.abstract) parts.push(item.study.abstract);
    for (const sec of item.fullTextSections) {
      parts.push(sec.heading, sec.text);
    }
  }
  return normalizeForMatch(parts.join(' '));
}

function normalizeNumberToken(raw: string): string {
  const cleaned = raw.trim().replace(',', '.').replace(/^\+/, '');
  const asFloat = Number(cleaned);
  if (Number.isFinite(asFloat)) {
    // Normalizar ".05" <-> "0.05" preservando precisión significativa
    if (cleaned.startsWith('.')) return `0${cleaned}`;
    return cleaned;
  }
  return cleaned;
}

function corpusContainsNumber(corpus: string, numStr: string): boolean {
  const norm = normalizeNumberToken(numStr);
  if (corpus.includes(norm)) return true;
  if (norm.startsWith('0.')) {
    const withoutLeadingZero = norm.slice(1); // .05
    if (corpus.includes(withoutLeadingZero)) return true;
  }
  // También comparar versión float sin ceros a la derecha (p. ej. 0.50 vs 0.5)
  const parsed = Number(norm);
  if (Number.isFinite(parsed)) {
    const compact = String(parsed);
    if (corpus.includes(compact)) return true;
  }
  return false;
}

/**
 * Audita si las cifras estadísticas concretas citadas en una afirmación
 * (p-valores, IC 95%, MD, SMD, RR, OR, HR, MCID) aparecen realmente en los
 * documentos consultados de los estudios citados.
 */
export function auditStatisticalGrounding(
  claimText: string,
  citedStudies: EligibleSynthesisStudy[]
): StatisticalGroundingAudit {
  if (citedStudies.length === 0) {
    return {
      isGrounded: true,
      ungroundedTokens: [],
      claimsUnverifiedMcid: false,
    };
  }

  const corpus = buildCitedCorpusText(citedStudies);
  const normClaim = normalizeForMatch(claimText);
  const ungroundedTokens: string[] = [];

  // 1. Valores p: p < 0.05, p = 0.002, p <= .01
  for (const m of normClaim.matchAll(/\bp\s*[<>=≤≥]+\s*(\d*[.,]\d+)\b/g)) {
    const num = m[1];
    if (!corpusContainsNumber(corpus, num)) {
      ungroundedTokens.push(m[0].trim());
    }
  }

  // 2. Intervalos de confianza: 95% CI / IC 95% con límites numéricos
  for (const m of normClaim.matchAll(
    /(?:95%\s*(?:ci|ic)|(?:ci|ic)\s*95%)\s*[:[(]?\s*(-?\d+(?:[.,]\d+)?)\s*(?:a|to|-|,|;)\s*(-?\d+(?:[.,]\d+)?)/g
  )) {
    const low = m[1];
    const high = m[2];
    if (!corpusContainsNumber(corpus, low) || !corpusContainsNumber(corpus, high)) {
      ungroundedTokens.push(m[0].trim());
    }
  }

  // 3. Tamaños del efecto con valor numérico: MD, SMD, RR, OR, HR, d = ...
  for (const m of normClaim.matchAll(
    /\b(smd|md|rr|or|hr|cohen'?s?\s*d)\s*(?:=|de|:)?\s*(-?\d+(?:[.,]\d+)?)\b/g
  )) {
    const num = m[2];
    if (!corpusContainsNumber(corpus, num)) {
      ungroundedTokens.push(m[0].trim());
    }
  }

  // 4. Afirmación numérica o positiva de MCID cuando ningún estudio citado lo menciona
  let claimsUnverifiedMcid = false;
  const numericMcid = normClaim.match(
    /\bmcid\b[^.]{0,30}?\b(\d+(?:[.,]\d+)?)\b/
  );
  if (numericMcid) {
    const hasMcidConceptInCorpus =
      /\bmcid\b|minimal(?:ly)? clinically important|clinically important difference|minimal important change/i.test(
        corpus
      );
    if (!hasMcidConceptInCorpus || !corpusContainsNumber(corpus, numericMcid[1])) {
      claimsUnverifiedMcid = true;
      ungroundedTokens.push(`MCID ${numericMcid[1]}`);
    }
  } else if (
    /\b(supera(?:ron|n)?|alcanz[oa](?:ron)?|exced[ei](?:ron)?)\b[^.]{0,35}\bmcid\b/.test(
      normClaim
    )
  ) {
    const hasMcidInCorpus =
      /\bmcid\b|minimal(?:ly)? clinically important|clinically important difference|minimal important change/i.test(
        corpus
      );
    if (!hasMcidInCorpus) {
      claimsUnverifiedMcid = true;
      ungroundedTokens.push('MCID no reportado en textos citados');
    }
  }

  return {
    isGrounded: ungroundedTokens.length === 0 && !claimsUnverifiedMcid,
    ungroundedTokens: Array.from(new Set(ungroundedTokens)),
    claimsUnverifiedMcid,
  };
}

/**
 * Comprueba que los conceptos clínicos y palabras clave de la afirmación tengan
 * correspondencia verificable en los estudios citados (soportando equivalencia ES<->EN).
 */
export function verifyClaimStudyOverlap(
  claimText: string,
  citedStudies: EligibleSynthesisStudy[]
): ClaimStudyOverlapResult {
  if (citedStudies.length === 0) {
    return {
      hasOverlap: false,
      matchedTerms: [],
      checkedTermsCount: 0,
      overlapRatio: 0,
    };
  }

  const corpus = buildCitedCorpusText(citedStudies);
  const normClaim = normalizeForMatch(claimText);

  const matchedConcepts: string[] = [];
  let checkedConceptSlots = 0;

  // 1. Verificar conceptos del léxico bilingüe / tabla ES<->EN
  for (const [esPattern, enPattern] of BILINGUAL_CONCEPT_EQUIVALENTS) {
    if (esPattern.test(normClaim)) {
      checkedConceptSlots++;
      if (enPattern.test(corpus) || esPattern.test(corpus)) {
        matchedConcepts.push(esPattern.source);
      }
    }
  }

  // 2. Verificar patrones explícitos de PHYSIOTHERAPY_LEXICON
  for (const entry of PHYSIOTHERAPY_LEXICON) {
    const hitPattern = entry.patterns.find((p) => normClaim.includes(p));
    if (hitPattern) {
      checkedConceptSlots++;
      const englishCandidates = [entry.englishTerm, ...entry.synonyms];
      if (
        englishCandidates.some((cand) =>
          corpus.includes(normalizeForMatch(cand))
        )
      ) {
        matchedConcepts.push(entry.englishTerm);
      }
    }
  }

  // 3. Tokens significativos no cubiertos por la tabla bilingüe (epónimos, fármacos, escalas, prefijos latinos >=5)
  const rawTokens = normClaim
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 4 && !CLAIM_STOPWORDS.has(t));

  for (const token of rawTokens) {
    const coveredByBilingual = BILINGUAL_CONCEPT_EQUIVALENTS.some(([es]) =>
      es.test(token)
    );
    if (coveredByBilingual) continue;

    checkedConceptSlots++;
    const stem = token.length >= 6 ? token.slice(0, 5) : token;
    if (corpus.includes(token) || (stem.length >= 5 && corpus.includes(stem))) {
      matchedConcepts.push(token);
    }
  }

  if (checkedConceptSlots === 0) {
    return {
      hasOverlap: true,
      matchedTerms: [],
      checkedTermsCount: 0,
      overlapRatio: 1,
    };
  }

  const uniqueMatched = Array.from(new Set(matchedConcepts));
  const overlapRatio = Math.min(1, uniqueMatched.length / checkedConceptSlots);

  // Si la afirmación contiene conceptos clínicos concretos y NINGUNO aparece en los estudios citados, no tiene respaldo verificable
  const hasOverlap =
    uniqueMatched.length > 0 || checkedConceptSlots <= 1;

  return {
    hasOverlap,
    matchedTerms: uniqueMatched,
    checkedTermsCount: checkedConceptSlots,
    overlapRatio: Number(overlapRatio.toFixed(2)),
  };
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

  let cleaned = text.replace(/\[(\d+)\]/g, (full, numStr: string) => {
    const num = Number(numStr);
    if (!Number.isInteger(num) || num < 1 || num > maxCitationNumber) {
      outOfRangeCitations++;
      return '';
    }
    return full;
  });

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

function verifySourceSectionsAndExcerpt(
  claim: TraceableClaim,
  citedStudies: EligibleSynthesisStudy[],
  resolvedLocation: SourceLocation
): {
  sourceSections?: string[];
  evidenceExcerpt?: string;
} {
  if (resolvedLocation === 'abstract') {
    return {};
  }

  const realHeadings = new Set<string>();
  const fullTextCorpusParts: string[] = [];

  for (const item of citedStudies) {
    if (item.consultationScope !== 'full_text_open') continue;
    for (const sec of item.fullTextSections) {
      realHeadings.add(sec.heading.toLowerCase());
      fullTextCorpusParts.push(sec.text);
    }
  }

  const verifiedSections = (claim.source_sections ?? []).filter((sec) => {
    const lower = sec.trim().toLowerCase();
    for (const real of realHeadings) {
      if (real.includes(lower) || lower.includes(real)) return true;
    }
    return false;
  });

  let verifiedExcerpt: string | undefined;
  if (claim.evidence_excerpt && claim.evidence_excerpt.trim().length >= 12) {
    const normExcerpt = normalizeForMatch(claim.evidence_excerpt);
    const fullTextCorpus = normalizeForMatch(fullTextCorpusParts.join(' '));
    // Comprobar que al menos un fragmento sustancial aparece literalmente en el texto completo
    const probe = normExcerpt.slice(0, Math.min(48, normExcerpt.length));
    if (fullTextCorpus.includes(probe)) {
      verifiedExcerpt = claim.evidence_excerpt.trim();
    }
  }

  return {
    ...(verifiedSections.length > 0 ? { sourceSections: verifiedSections } : {}),
    ...(verifiedExcerpt ? { evidenceExcerpt: verifiedExcerpt } : {}),
  };
}

/**
 * Guardrail determinista post-generación:
 * - Elimina cualquier study_id inventado o ajeno al paquete de entrada (incluyendo metadata_only).
 * - Elimina afirmaciones huérfanas sin ningún estudio válido asociado.
 * - Fuerza `source_location` a reflejar el `consultationScope` real consultado.
 * - Verifica `source_sections` y `evidence_excerpt` contra texto completo real.
 * - Audita anclaje estadístico (`auditStatisticalGrounding`) y solapamiento temático (`verifyClaimStudyOverlap`).
 * - Degrada claims sin respaldo o con cifras no verificadas y bloquea citas/IDs fabricados.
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
  const studyById = new Map<string, EligibleSynthesisStudy>();
  const validDois = new Set<string>();
  const validPmids = new Set<string>();
  const aliasToStudyId = new Map<string, string>();

  for (const item of eligibleStudies) {
    const sid = item.study.id;
    scopeById.set(sid, item.consultationScope);
    designById.set(sid, item.study.evaluation.studyDesign);
    studyById.set(sid, item);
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
  let unverifiedStatisticalClaims = 0;
  let downgradedForLowOverlap = 0;
  const unverifiedStatsFlags: string[] = [];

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

    const citedStudies = allReferenced
      .map((id) => studyById.get(id))
      .filter((s): s is EligibleSynthesisStudy => Boolean(s));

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
      (relationship === 'direct_support' ||
        relationship === 'partial_support' ||
        relationship === 'indirect_evidence')
    ) {
      relationship = 'insufficient_evidence';
      normalizedRelationships++;
    }

    const sanitizedClaimText = sanitizeBlock(claim.claim_text);
    const sanitizedExplanation = sanitizeBlock(claim.explanation);
    let sanitizedConfidence = sanitizeBlock(claim.confidence_or_uncertainty);

    // Control estadístico y MCID
    const statsAudit = auditStatisticalGrounding(
      `${sanitizedClaimText} ${sanitizedExplanation}`,
      citedStudies
    );
    if (!statsAudit.isGrounded) {
      unverifiedStatisticalClaims++;
      unverifiedStatsFlags.push(
        `${claim.claim_id}: ${statsAudit.ungroundedTokens.join(', ')}`
      );
      if (relationship === 'direct_support') {
        relationship = 'partial_support';
        normalizedRelationships++;
      }
      sanitizedConfidence = `${sanitizedConfidence} [Aviso estadístico: valores o umbral MCID no verificables literalmente en los estudios citados (${statsAudit.ungroundedTokens.join(', ')})]`.trim();
    }

    // Control de solapamiento conceptual entre claim y estudios citados
    const overlap = verifyClaimStudyOverlap(sanitizedClaimText, citedStudies);
    if (!overlap.hasOverlap && relationship !== 'insufficient_evidence') {
      downgradedForLowOverlap++;
      relationship = 'insufficient_evidence';
      normalizedRelationships++;
      sanitizedConfidence = `${sanitizedConfidence} [Trazabilidad degradada: no se verificó coincidencia temática directa en los estudios citados]`.trim();
    }

    const provenanceFields = verifySourceSectionsAndExcerpt(
      claim,
      citedStudies,
      sourceCheck.value
    );

    validClaims.push({
      claim_id: claim.claim_id.trim() || `C${validClaims.length + 1}`,
      claim_text: sanitizedClaimText,
      supporting_study_ids: supporting,
      contradicting_study_ids: contradicting,
      evidence_relationship: relationship,
      source_location: sourceCheck.value,
      ...(provenanceFields.sourceSections
        ? { source_sections: provenanceFields.sourceSections }
        : {}),
      ...(provenanceFields.evidenceExcerpt
        ? { evidence_excerpt: provenanceFields.evidenceExcerpt }
        : {}),
      confidence_or_uncertainty: sanitizedConfidence,
      explanation: sanitizedExplanation,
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
      unverifiedStatisticalClaims,
      downgradedForLowOverlap,
      unverifiedStatsFlags,
    },
  };
}
