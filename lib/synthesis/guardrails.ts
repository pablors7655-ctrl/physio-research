import { PHYSIOTHERAPY_LEXICON } from '@/lib/search/clinical-lexicon';
import type { FullTextSection, NormalizedStudy } from '@/lib/types';
import type {
  ClinicalSynthesisBlocks,
  GeminiSynthesisOutput,
  NarrativeStatisticalAuditFlag,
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
  contextMismatchReasons?: string[];
  matchedUngroundedSpans?: Array<{
    token: string;
    rawMatch: string;
    kind: 'mcid' | 'stat' | 'context';
  }>;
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

function normalizePreservingCase(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘]/g, "'")
    .replace(/\u2212/g, '-')
    .replace(/(^|[=:\s(])[–—](?=\d)/g, '$1-')
    .replace(/[–—]/g, ' ');
}

function stripCitationBracketsPreservingText(input: string): string {
  return input.replace(/\[(?:\s*\d+\s*(?:,\s*\d+\s*)*)\]/g, ' ');
}

function buildStudyCorpusText(item: EligibleSynthesisStudy): string {
  const parts: string[] = [item.study.title];
  if (item.study.abstract) parts.push(item.study.abstract);
  for (const sec of item.fullTextSections) {
    parts.push(sec.heading, sec.text);
  }
  return normalizeForMatch(parts.join(' '));
}

function buildCitedCorpusText(citedStudies: EligibleSynthesisStudy[]): string {
  return citedStudies.map(buildStudyCorpusText).join(' ');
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
  const candidates = [norm];
  if (norm.startsWith('0.')) {
    candidates.push(norm.slice(1)); // .05
  }
  const parsed = Number(norm);
  if (Number.isFinite(parsed)) {
    const compact = String(parsed);
    if (!candidates.includes(compact)) {
      candidates.push(compact);
    }
  }

  for (const cand of candidates) {
    if (!cand) continue;
    const escaped = cand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![\\d.])${escaped}(?!\\d)`, 'i');
    if (re.test(corpus)) return true;
  }
  return false;
}

const MCID_CONCEPT_REGEX =
  /\b(?:mcid|mid|mdc(?:9[05])?)\b|minimal(?:ly)? clinically important|clinically important difference|minimal important (?:difference|change)|minimal detectable change|diferencia minima(?:mente)?(?: clinicamente)? importante/i;

function corpusContainsMcidNearNumber(
  studyCorpus: string,
  numStr: string
): boolean {
  if (!MCID_CONCEPT_REGEX.test(studyCorpus)) return false;
  const norm = normalizeNumberToken(numStr);
  const escaped = norm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const numRegex = new RegExp(`(?<![\\d.])${escaped}(?!\\d)`);

  for (const m of studyCorpus.matchAll(
    /\b(?:mcid|mid|mdc(?:9[05])?)\b|minimal(?:ly)? clinically important|clinically important difference|minimal important (?:difference|change)|minimal detectable change|diferencia minima(?:mente)?(?: clinicamente)? importante/gi
  )) {
    const idx = m.index ?? 0;
    const windowStart = Math.max(0, idx - 120);
    const windowEnd = Math.min(studyCorpus.length, idx + m[0].length + 180);
    const slice = studyCorpus.slice(windowStart, windowEnd);
    if (numRegex.test(slice)) {
      return true;
    }
  }
  return false;
}

function isNumberSolelyTimeOrSampleInCorpus(
  studyCorpus: string,
  numStr: string
): boolean {
  const norm = normalizeNumberToken(numStr);
  const parsed = Number(norm);
  // Solo aplicar heurística de coincidencia temporal/muestral a enteros >= 5 sin decimales
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || Math.abs(parsed) < 5) {
    return false;
  }
  const escaped = norm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const occRegex = new RegExp(`(?<![\\d.])${escaped}(?!\\d)`, 'g');
  let sawAny = false;
  let sawNonTimeSample = false;

  for (const m of studyCorpus.matchAll(occRegex)) {
    sawAny = true;
    const idx = m.index ?? 0;
    const before = studyCorpus.slice(Math.max(0, idx - 25), idx);
    const after = studyCorpus.slice(
      idx + m[0].length,
      Math.min(studyCorpus.length, idx + m[0].length + 30)
    );
    const isSamplePrefix = /\bn\s*=\s*$/.test(before);
    const isTimeOrSampleSuffix =
      /^\s*(?:weeks?|wk|months?|mo|years?|yr|days?|hours?|semanas?|mes(?:es)?|anos?|dias?|patients?|participants?|subjects?|cases?|studies|trials?|pacientes)\b/.test(
        after
      );
    if (!isSamplePrefix && !isTimeOrSampleSuffix) {
      sawNonTimeSample = true;
    }
  }
  return sawAny && !sawNonTimeSample;
}

const CLINICAL_SCALE_SPECS: Array<{
  label: string;
  claimPattern: RegExp;
  corpusPattern: RegExp;
}> = [
  {
    label: 'VAS/EVA',
    claimPattern: /\b(?:vas|eva)\b|\bescala visual analog/i,
    corpusPattern: /\b(?:vas|eva)\b|visual analog(?:ue)? scale|escala visual analog/i,
  },
  {
    label: 'NPRS/NRS',
    claimPattern: /\b(?:nprs|nrs)\b/i,
    corpusPattern: /\b(?:nprs|nrs)\b|numeric(?:al)? (?:pain )?rating scale/i,
  },
  { label: 'VISA-P', claimPattern: /\bvisa-p\b/i, corpusPattern: /\bvisa-p\b/i },
  { label: 'VISA-A', claimPattern: /\bvisa-a\b/i, corpusPattern: /\bvisa-a\b/i },
  { label: 'SPADI', claimPattern: /\bspadi\b/i, corpusPattern: /\bspadi\b/i },
  { label: 'NDI', claimPattern: /\bndi\b/i, corpusPattern: /\bndi\b|neck disability index/i },
  { label: 'ODI', claimPattern: /\bodi\b/i, corpusPattern: /\bodi\b|oswestry disability/i },
  { label: 'RMDQ', claimPattern: /\brmdq\b/i, corpusPattern: /\brmdq\b|roland[- ]morris/i },
  { label: 'QuickDASH', claimPattern: /\bquickdash\b/i, corpusPattern: /\bquickdash\b/i },
  { label: 'DASH', claimPattern: /\bdash\b/i, corpusPattern: /\bdash\b|disabilities of the arm/i },
  { label: 'PRTEE', claimPattern: /\bprtee\b/i, corpusPattern: /\bprtee\b/i },
  { label: 'WOMAC', claimPattern: /\bwomac\b/i, corpusPattern: /\bwomac\b/i },
  { label: 'KOOS', claimPattern: /\bkoos\b/i, corpusPattern: /\bkoos\b/i },
  { label: 'LEFS', claimPattern: /\blefs\b/i, corpusPattern: /\blefs\b/i },
  { label: 'Constant-Murley', claimPattern: /\bconstant[- ]murley\b/i, corpusPattern: /\bconstant[- ]murley\b|\bcms\b/i },
  { label: 'FIQ', claimPattern: /\bfiq\b/i, corpusPattern: /\bfiq\b|fibromyalgia impact questionnaire/i },
  { label: '6MWT', claimPattern: /\b6mwt\b/i, corpusPattern: /\b6mwt\b|6[- ]min(?:ute)? walk/i },
  { label: 'TUG', claimPattern: /\btug\b/i, corpusPattern: /\btug\b|timed up and go/i },
  { label: 'FABQ', claimPattern: /\bfabq\b/i, corpusPattern: /\bfabq\b|fear[- ]avoidance beliefs/i },
  { label: 'TSK', claimPattern: /\btsk\b/i, corpusPattern: /\btsk\b|tampa scale/i },
  { label: 'GROC', claimPattern: /\bgroc\b/i, corpusPattern: /\bgroc\b|global rating of change/i },
  { label: 'PPT', claimPattern: /\bppt\b/i, corpusPattern: /\bppt\b|pressure pain threshold/i },
  { label: 'SF-36', claimPattern: /\bsf-?36\b/i, corpusPattern: /\bsf-?36\b|short form[- ]36/i },
  { label: 'EQ-5D', claimPattern: /\beq-?5d\b/i, corpusPattern: /\beq-?5d\b|euroqol/i },
];

const NUMBER_WORD_MAP: Record<string, string[]> = {
  '2': ['two'],
  '3': ['three'],
  '4': ['four'],
  '6': ['six'],
  '8': ['eight'],
  '10': ['ten'],
  '12': ['twelve'],
  '24': ['twenty-four', 'twenty four'],
};

function buildFollowUpCorpusPattern(numStr: string, unitRaw: string): RegExp {
  const normNum = normalizeNumberToken(numStr);
  const numAlternatives = [normNum.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')];
  const wordEquivs = NUMBER_WORD_MAP[normNum] ?? [];
  for (const w of wordEquivs) {
    numAlternatives.push(w);
  }

  if (/^semana|^week/.test(unitRaw)) {
    const unitGroup = '(?:weeks?|wks?|semanas?)';
    const base = `(?<![\\d.])(?:${numAlternatives.join('|')})\\s*-?\\s*${unitGroup}\\b`;
    if (normNum === '24' || normNum === '26') {
      return new RegExp(`${base}|(?<![\\d.])(?:6|six)\\s*-?\\s*(?:months?|mo|mes(?:es)?)\\b`, 'i');
    }
    return new RegExp(base, 'i');
  }

  if (/^mes|^month/.test(unitRaw)) {
    const unitGroup = '(?:months?|mos?|mes(?:es)?)';
    const base = `(?<![\\d.])(?:${numAlternatives.join('|')})\\s*-?\\s*${unitGroup}\\b`;
    if (normNum === '12') {
      return new RegExp(`${base}|(?<![\\d.])(?:1|one)\\s*-?\\s*(?:years?|yr|anos?)\\b`, 'i');
    }
    if (normNum === '24') {
      return new RegExp(`${base}|(?<![\\d.])(?:2|two)\\s*-?\\s*(?:years?|yr|anos?)\\b`, 'i');
    }
    return new RegExp(base, 'i');
  }

  const unitGroup = '(?:years?|yrs?|anos?)';
  return new RegExp(
    `(?<![\\d.])(?:${numAlternatives.join('|')})\\s*-?\\s*${unitGroup}\\b`,
    'i'
  );
}

function checkStatisticalContextCorrespondence(
  cleanText: string,
  studyCorpora: string[],
  options: { checkScalesAndFollowUp: boolean; checkSampleSize: boolean }
): string[] {
  const norm = normalizeForMatch(cleanText);
  const reasons: string[] = [];

  if (options.checkScalesAndFollowUp) {
    // 1. Escalas clínicas nombradas junto a un enunciado estadístico positivo
    const isNegatedScaleMention =
      /\b(?:no|sin|falta(?:n)?|carece(?:n)?)\s+(?:se\s+)?(?:detalla|reporta|especifica|incluye|compara|aporta|evalua|mide|muestra|dispone)/i.test(
        norm
      ) ||
      /\b(?:sin|faltan|carecen\s+de)\s+(?:datos|resultados|umbrales?|registros?)\s+(?:de|en|para)\b/i.test(
        norm
      );
    if (!isNegatedScaleMention) {
      for (const scale of CLINICAL_SCALE_SPECS) {
        if (scale.claimPattern.test(norm)) {
          const anyStudyHasScale = studyCorpora.some((c) => scale.corpusPattern.test(c));
          if (!anyStudyHasScale) {
            reasons.push(`escala ${scale.label} no presente en los estudios citados`);
          }
        }
      }
    }

    // 2. Seguimiento temporal numérico explícito unido a resultado (p. ej. "a las 52 semanas", "durante 24 semanas")
    const followUpRegex =
      /\b(?:a\s+l[ao]s|at|after|tras|durante|during|follow-?up\s+(?:at|of)|seguimiento\s+(?:a|de))\s+(\d+(?:[.,]\d+)?)\s*(semanas?|weeks?|mes(?:es)?|months?|anos?|years?)\b/gi;
    for (const m of norm.matchAll(followUpRegex)) {
      const num = m[1];
      const unitRaw = m[2];
      const corpusMatch = buildFollowUpCorpusPattern(num, unitRaw);
      if (!studyCorpora.some((c) => corpusMatch.test(c))) {
        reasons.push(`seguimiento ${num} ${unitRaw} no verificado en los estudios citados`);
      }
    }
  }

  if (options.checkSampleSize) {
    // 3. Tamaño muestral explícito (n = X / X pacientes)
    const sampleRegex =
      /\bn\s*=\s*(\d+)\b|\b(\d+)\s+(?:pacientes|participantes|sujetos|patients|participants|subjects)\b/gi;
    for (const m of norm.matchAll(sampleRegex)) {
      const num = m[1] ?? m[2];
      if (!num) continue;
      if (!studyCorpora.some((c) => corpusContainsNumber(c, num))) {
        reasons.push(`tamaño muestral (${num}) no verificado en los estudios citados`);
      }
    }
  }

  return Array.from(new Set(reasons));
}

function isLikelyYearOrPercentCiArtifact(
  numStr: string,
  aroundText: string
): boolean {
  const num = Number(normalizeNumberToken(numStr));
  if (!Number.isFinite(num)) return true;
  if (Number.isInteger(num) && num >= 1980 && num <= 2035) {
    if (!/\b(?:puntos?|points?|mm|cm|mets?|%|vas|eva|ndi|odi|visa|spadi)\b/i.test(aroundText)) {
      return true;
    }
  }
  if ((num === 95 || num === 90) && /\b(?:ci|ic|mdc)\b/i.test(aroundText)) {
    return true;
  }
  return false;
}

/**
 * Audita si las cifras estadísticas concretas citadas en una afirmación o bloque
 * (p-valores, IC 95%, MD, SMD, RR, OR, HR, MCID/MID/MDC) aparecen realmente en los
 * documentos consultados de los estudios citados, verificando correspondencia contextual.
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
      contextMismatchReasons: [],
      matchedUngroundedSpans: [],
    };
  }

  const studyCorpora = citedStudies.map(buildStudyCorpusText);
  const fullCorpus = studyCorpora.join(' ');
  const rawWithoutCitations = stripCitationBracketsPreservingText(claimText);
  const caseNormalized = normalizePreservingCase(rawWithoutCitations);
  const normClaim = normalizeForMatch(rawWithoutCitations);

  const ungroundedTokens: string[] = [];
  const matchedUngroundedSpans: Array<{
    token: string;
    rawMatch: string;
    kind: 'mcid' | 'stat' | 'context';
  }> = [];
  let hasAnyStatisticalClaim = false;

  // 1. Valores p: p < 0.05, p = 0.002, p <= .01, valor p = 0.03
  for (const m of normClaim.matchAll(
    /\b(?:valor\s+)?p(?:\s*-?\s*val(?:ue|or))?\s*[<>=≤≥]+\s*(\d*[.,]\d+)\b/g
  )) {
    hasAnyStatisticalClaim = true;
    const num = m[1];
    if (!studyCorpora.some((c) => corpusContainsNumber(c, num))) {
      const token = m[0].trim();
      ungroundedTokens.push(token);
      matchedUngroundedSpans.push({ token, rawMatch: m[0], kind: 'stat' });
    }
  }

  // 2. Intervalos de confianza: 95% CI / IC 95% / IC del 95% / 95% confidence interval
  for (const m of normClaim.matchAll(
    /(?:\d{2}%\s*(?:ci|ic|confidence\s+interval)|(?:ci|ic|intervalo\s+de\s+confianza)\s*(?:del\s+)?\d{2}%)\s*[:[(\s]*(-?\d+(?:[.,]\d+)?)\s*(?:a|to|-|,|;)\s*(-?\d+(?:[.,]\d+)?)/g
  )) {
    hasAnyStatisticalClaim = true;
    const low = m[1];
    const high = m[2];
    const matchesSameStudy = studyCorpora.some(
      (c) => corpusContainsNumber(c, low) && corpusContainsNumber(c, high)
    );
    if (!matchesSameStudy) {
      const token = m[0].trim();
      ungroundedTokens.push(token);
      matchedUngroundedSpans.push({ token, rawMatch: m[0], kind: 'stat' });
    }
  }

  // 3. Tamaños del efecto con valor numérico: MD, WMD, SMD, RR, OR, HR, RD, Risk difference, Cohen's d, Hedges' g
  const effectRegex =
    /\b(?:(SMD|WMD|MD|RR|OR|HR|RD)\s*(?:=|de|of|:)?\s*(-?\d+(?:[.,]\d+)?)|(smd|wmd|md|rr|or|hr|rd)\s*(?:=|:)\s*(-?\d+(?:[.,]\d+)?)|(risk\s+difference|diferencia\s+de\s+riesgos|d\s+de\s+cohen|cohen'?s?\s*d|hedges'?\s*g|g\s+de\s+hedges)\s*(?:=|de|of|:)?\s*(-?\d+(?:[.,]\d+)?))\b/gi;
  for (const m of caseNormalized.matchAll(effectRegex)) {
    const rawMatched = m[0];
    const label = m[1] ?? m[3] ?? m[5];
    const num = m[2] ?? m[4] ?? m[6];
    if (!label || !num) continue;
    // Evitar falso positivo con minúsculas sin '=' / ':' en siglas cortas (p. ej. "or 4 weeks")
    if (m[1] && m[1] !== m[1].toUpperCase()) continue;
    hasAnyStatisticalClaim = true;
    const groundedInStudy = studyCorpora.some(
      (c) =>
        corpusContainsNumber(c, num) && !isNumberSolelyTimeOrSampleInCorpus(c, num)
    );
    if (!groundedInStudy) {
      const token = `${label} ${num}`.trim();
      ungroundedTokens.push(token);
      matchedUngroundedSpans.push({ token, rawMatch: rawMatched, kind: 'stat' });
    }
  }

  // 4. MCID / MID / MDC con matchAll (valor después O antes del indicador)
  let claimsUnverifiedMcid = false;
  const seenMcidNums = new Set<string>();

  const forwardMcidRegex =
    /\b(?:mcid|mid|mdc(?:9[05])?|diferencia minima(?:mente)?(?: clinicamente)? importante|minimal(?:ly)? clinically important difference|minimal important (?:difference|change)|minimal detectable change)\b[^.;\n]{0,75}?\b(\d+(?:[.,]\d+)?)\b(?:\s*(?:%|puntos?|points?|mm|cm|vas|eva|ndi|odi|spadi|visa-p|visa-a|rmdq|dash|prtee|fiq|mets?(?:-min)?))?/gi;
  for (const m of normClaim.matchAll(forwardMcidRegex)) {
    const num = m[1];
    if (!num || isLikelyYearOrPercentCiArtifact(num, m[0])) continue;
    hasAnyStatisticalClaim = true;
    const normNum = normalizeNumberToken(num);
    if (seenMcidNums.has(normNum)) continue;
    seenMcidNums.add(normNum);

    if (!studyCorpora.some((c) => corpusContainsMcidNearNumber(c, num))) {
      claimsUnverifiedMcid = true;
      const token = `MCID/MID ${num}`;
      ungroundedTokens.push(token);
      matchedUngroundedSpans.push({ token, rawMatch: m[0], kind: 'mcid' });
    }
  }

  const backwardMcidRegex =
    /\b(\d+(?:[.,]\d+)?)\s*(?:%|puntos?|points?|mm|cm|vas|eva|ndi|odi|spadi|visa-p|visa-a|rmdq|dash|prtee|fiq|mets?(?:-min(?:\/[a-z]+)?)?|unidades?)[^.;\n\d]{0,45}?\b(?:mcid|mid|mdc(?:9[05])?|diferencia minima(?:mente)?(?: clinicamente)? importante|minimal(?:ly)? clinically important difference|minimal important (?:difference|change))\b/gi;
  for (const m of normClaim.matchAll(backwardMcidRegex)) {
    const num = m[1];
    if (!num || isLikelyYearOrPercentCiArtifact(num, m[0])) continue;
    hasAnyStatisticalClaim = true;
    const normNum = normalizeNumberToken(num);
    if (seenMcidNums.has(normNum)) continue;
    seenMcidNums.add(normNum);

    if (!studyCorpora.some((c) => corpusContainsMcidNearNumber(c, num))) {
      claimsUnverifiedMcid = true;
      const token = `MCID/MID ${num}`;
      ungroundedTokens.push(token);
      matchedUngroundedSpans.push({ token, rawMatch: m[0], kind: 'mcid' });
    }
  }

  // Afirmación cualitativa positiva (no negada) de superación de MCID/MID/MDC sin soporte en corpus
  if (!claimsUnverifiedMcid) {
    for (const m of normClaim.matchAll(
      /\b(supera(?:ron|n)?|alcanz[oa](?:ron)?|exced[ei](?:ron)?)\b[^.;\n]{0,40}\b(?:mcid|mid|mdc(?:9[05])?)\b/g
    )) {
      const prefixWindow = normClaim.slice(
        Math.max(0, (m.index ?? 0) - 20),
        m.index ?? 0
      );
      if (/\b(?:no|sin|ni|apenas|tampoco)\s*$/i.test(prefixWindow)) {
        continue;
      }
      hasAnyStatisticalClaim = true;
      if (!MCID_CONCEPT_REGEX.test(fullCorpus)) {
        claimsUnverifiedMcid = true;
        const token = 'MCID no reportado en textos citados';
        ungroundedTokens.push(token);
        matchedUngroundedSpans.push({ token, rawMatch: m[0], kind: 'mcid' });
      }
    }
  }

  // 5. Correspondencia contextual (escala, unidad/seguimiento, tamaño muestral)
  const hasExplicitSampleMention =
    /\bn\s*=\s*\d+\b|\b\d+\s+(?:pacientes|participantes|sujetos|patients|participants|subjects)\b/i.test(
      normClaim
    );
  const contextMismatchReasons =
    hasAnyStatisticalClaim || hasExplicitSampleMention
      ? checkStatisticalContextCorrespondence(rawWithoutCitations, studyCorpora, {
          checkScalesAndFollowUp: hasAnyStatisticalClaim,
          checkSampleSize: hasAnyStatisticalClaim || hasExplicitSampleMention,
        })
      : [];
  for (const reason of contextMismatchReasons) {
    ungroundedTokens.push(reason);
  }

  return {
    isGrounded:
      ungroundedTokens.length === 0 &&
      !claimsUnverifiedMcid &&
      contextMismatchReasons.length === 0,
    ungroundedTokens: Array.from(new Set(ungroundedTokens)),
    claimsUnverifiedMcid,
    contextMismatchReasons,
    matchedUngroundedSpans,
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

  let cleaned = text.replace(
    /\[(\d+(?:\s*,\s*\d+)*)\]/g,
    (_full, groupStr: string) => {
      const nums = groupStr
        .split(',')
        .map((part) => Number(part.trim()))
        .filter((n) => Number.isInteger(n));
      const kept: number[] = [];
      for (const n of nums) {
        if (n < 1 || n > maxCitationNumber) {
          outOfRangeCitations++;
        } else {
          kept.push(n);
        }
      }
      if (kept.length === 0) return '';
      return `[${kept.join(', ')}]`;
    }
  );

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

function splitClinicalSentences(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\n') {
      const seg = text.slice(start, i + 1);
      if (seg.trim()) parts.push(seg);
      start = i + 1;
      continue;
    }
    if (ch === '.' || ch === '!' || ch === '?') {
      const prev = i > 0 ? text[i - 1] : '';
      const next = i + 1 < text.length ? text[i + 1] : '';
      // Evitar cortar decimales (0.05) o abreviaturas comunes (et al., p. ej.)
      if (ch === '.' && /\d/.test(prev) && /\d/.test(next)) continue;
      const tail = text.slice(Math.max(0, i - 6), i + 1).toLowerCase();
      if (/(?:\bet\s+al\.|p\.\s*ej\.|e\.g\.|i\.e\.|vs\.)$/.test(tail)) {
        continue;
      }
      if (next === '' || /\s/.test(next)) {
        let end = i + 1;
        while (end < text.length && text[end] === ' ') end++;
        parts.push(text.slice(start, end));
        start = end;
      }
    }
  }
  if (start < text.length) {
    parts.push(text.slice(start));
  }
  return parts;
}

function extractCitationNumbersFromText(text: string): number[] {
  const nums: number[] = [];
  for (const m of text.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)) {
    for (const piece of m[1].split(',')) {
      const n = Number(piece.trim());
      if (Number.isInteger(n) && n >= 1) nums.push(n);
    }
  }
  return Array.from(new Set(nums));
}

function neutralizeUngroundedNarrativeSentence(
  sentence: string,
  audit: StatisticalGroundingAudit
): {
  text: string;
  actionTaken: 'neutralized_quantitative_value' | 'annotated_ungrounded';
} {
  let updated = sentence;
  let changed = false;

  if (audit.claimsUnverifiedMcid) {
    const mcidNumbers = new Set(
      (audit.matchedUngroundedSpans ?? [])
        .filter((s) => s.kind === 'mcid')
        .map((s) => {
          const m = s.token.match(/(\d+(?:[.,]\d+)?)/);
          return m ? normalizeNumberToken(m[1]) : null;
        })
        .filter((v): v is string => Boolean(v))
    );

    if (mcidNumbers.size > 0) {
      // 1. Neutralizar paréntesis explicativos que fijan un umbral numérico MCID/MID/MDC no verificado
      updated = updated.replace(
        /\([^()]*\b(?:mcid|mid|mdc(?:9[05])?|diferencia\s+m[ií]nima(?:mente)?(?:\s+cl[ií]nicamente)?\s+importante|minimal(?:ly)?\s+clinically\s+important)\b[^()]*\)/gi,
        (parenMatch) => {
          const parenNorm = normalizeForMatch(parenMatch);
          const containsUnverifiedNum = Array.from(mcidNumbers).some((n) =>
            corpusContainsNumber(parenNorm, n)
          );
          if (!containsUnverifiedNum) return parenMatch;
          changed = true;
          return '(umbral MCID/MID no especificado numéricamente en los estudios citados)';
        }
      );

      // 2. Neutralizar menciones lineales forward (MCID/MID/MDC ... N puntos/mm/VAS)
      updated = updated.replace(
        /\b(?:mcid|mid|mdc(?:9[05])?|diferencia\s+m[ií]nima(?:mente)?(?:\s+cl[ií]nicamente)?\s+importante)\b[^.;\n()]{0,75}?\b(\d+(?:[.,]\d+)?)(?:\s*(?:%|puntos?|points?|mm|cm|vas|eva|ndi|odi|spadi|visa-p|visa-a|rmdq|dash|prtee|fiq|mets?(?:-min)?))?/gi,
        (fullMatch, numStr: string) => {
          if (!mcidNumbers.has(normalizeNumberToken(numStr))) return fullMatch;
          changed = true;
          return 'umbral MCID/MID no verificado numéricamente en los estudios citados';
        }
      );

      // 3. Neutralizar menciones lineales backward (N puntos ... alcanzan MCID/MID)
      updated = updated.replace(
        /\b(\d+(?:[.,]\d+)?)\s*(?:%|puntos?|points?|mm|cm|vas|eva|ndi|odi|spadi|visa-p|visa-a|rmdq|dash|prtee|fiq|mets?(?:-min(?:\/[a-z]+)?)?|unidades?)[^.;\n()\d]{0,45}?\b(?:mcid|mid|mdc(?:9[05])?|diferencia\s+m[ií]nima(?:mente)?(?:\s+cl[ií]nicamente)?\s+importante)\b/gi,
        (fullMatch, numStr: string) => {
          if (!mcidNumbers.has(normalizeNumberToken(numStr))) return fullMatch;
          changed = true;
          return 'un umbral clínico (MCID/MID no verificado numéricamente en los estudios citados)';
        }
      );
    }

    if (
      !changed &&
      audit.ungroundedTokens.some((t) => t.includes('MCID no reportado'))
    ) {
      updated = updated.replace(
        /\b(supera(?:ron|n)?|alcanz[oa](?:ron)?|exced[ei](?:ron)?)\b([^.;\n]{0,40})\b(?:mcid|mid|mdc(?:9[05])?)\b/gi,
        (_m, verb: string, mid: string) => {
          changed = true;
          return `${verb}${mid}relevancia clínica (MCID no reportado literalmente en los textos citados)`;
        }
      );
    }
  }

  // Neutralizar spans estadísticos concretos (p, IC, MD, SMD, RR, OR, HR) no verificados
  for (const span of audit.matchedUngroundedSpans ?? []) {
    if (span.kind !== 'stat') continue;
    const escapedRaw = span.rawMatch
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/'/g, "['’‘]")
      .replace(/-/g, '[-−–—]')
      .replace(/\s+/g, '\\s+');
    if (!escapedRaw) continue;
    const re = new RegExp(escapedRaw, 'i');
    if (re.test(updated)) {
      updated = updated.replace(
        re,
        '[dato estadístico no verificado en los estudios citados]'
      );
      changed = true;
    }
  }

  if (changed) {
    const contextNotes = audit.contextMismatchReasons ?? [];
    if (contextNotes.length > 0) {
      return {
        text: `${updated.trimEnd()} [Nota de auditoría estadística: ${contextNotes.join('; ')}] `,
        actionTaken: 'neutralized_quantitative_value',
      };
    }
    return { text: updated, actionTaken: 'neutralized_quantitative_value' };
  }

  const reasonNote = audit.ungroundedTokens.join('; ');
  return {
    text: `${updated.trimEnd()} [Nota de auditoría estadística: ${reasonNote}] `,
    actionTaken: 'annotated_ungrounded',
  };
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

  const studyByCitationNumber = new Map<number, EligibleSynthesisStudy>();
  for (const item of eligibleStudies) {
    studyByCitationNumber.set(item.citationNumber, item);
  }

  let unverifiedNarrativeStatsCount = 0;
  const unverifiedNarrativeStatsFlags: NarrativeStatisticalAuditFlag[] = [];

  const auditAndSanitizeNarrativeBlock = (
    blockKey: keyof ClinicalSynthesisBlocks,
    rawText: string
  ): string => {
    const basicSanitized = sanitizeBlock(rawText);
    const blockCitations = extractCitationNumbersFromText(basicSanitized)
      .map((n) => studyByCitationNumber.get(n))
      .filter((s): s is EligibleSynthesisStudy => Boolean(s));

    const sentences = splitClinicalSentences(basicSanitized);
    const processedSentences: string[] = [];

    for (const sentence of sentences) {
      if (!sentence.trim()) {
        processedSentences.push(sentence);
        continue;
      }

      const sentenceCitations = extractCitationNumbersFromText(sentence)
        .map((n) => studyByCitationNumber.get(n))
        .filter((s): s is EligibleSynthesisStudy => Boolean(s));

      const targetStudies =
        sentenceCitations.length > 0
          ? sentenceCitations
          : blockCitations.length > 0
            ? blockCitations
            : eligibleStudies;

      const statsAudit = auditStatisticalGrounding(sentence, targetStudies);
      if (statsAudit.isGrounded) {
        processedSentences.push(sentence);
        continue;
      }

      const neutralized = neutralizeUngroundedNarrativeSentence(
        sentence,
        statsAudit
      );
      processedSentences.push(neutralized.text);
      unverifiedNarrativeStatsCount++;
      unverifiedNarrativeStatsFlags.push({
        block: blockKey,
        ungroundedTokens: statsAudit.ungroundedTokens,
        reason: statsAudit.claimsUnverifiedMcid
          ? `Valor o umbral MCID/MID/MDC no verificado en los estudios citados (${statsAudit.ungroundedTokens.join(', ')})`
          : `Cifras o correspondencia estadística no verificables literalmente en los estudios citados (${statsAudit.ungroundedTokens.join(', ')})`,
        actionTaken: neutralized.actionTaken,
        referencedStudyIds: targetStudies.map((s) => s.study.id),
      });
    }

    return processedSentences
      .join('')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
  };

  const sanitizedClinicalSynthesis: ClinicalSynthesisBlocks = {
    what_we_know: auditAndSanitizeNarrativeBlock(
      'what_we_know',
      raw.clinical_synthesis.what_we_know
    ),
    what_we_do_not_know: auditAndSanitizeNarrativeBlock(
      'what_we_do_not_know',
      raw.clinical_synthesis.what_we_do_not_know
    ),
    contradictory_results: auditAndSanitizeNarrativeBlock(
      'contradictory_results',
      raw.clinical_synthesis.contradictory_results
    ),
    statistical_vs_clinical_relevance: auditAndSanitizeNarrativeBlock(
      'statistical_vs_clinical_relevance',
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

    // Control estadístico y MCID (incluyendo claim_text, explanation y confidence_or_uncertainty)
    const statsAudit = auditStatisticalGrounding(
      `${sanitizedClaimText} ${sanitizedExplanation} ${sanitizedConfidence}`,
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
      unverifiedNarrativeStatsCount,
      unverifiedNarrativeStatsFlags,
    },
  };
}
