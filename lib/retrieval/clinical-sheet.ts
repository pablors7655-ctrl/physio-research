import type {
  ClinicalSheetField,
  ClinicalStudySheet,
  FullTextSection,
  NormalizedStudy,
} from '@/lib/types';

export const NOT_SPECIFIED_LABEL = 'No se ha podido verificar en el texto consultado';

interface TextChunk {
  label: string;
  text: string;
  origin: 'abstract' | 'full_text';
}

function notSpecified(): ClinicalSheetField {
  return {
    value: NOT_SPECIFIED_LABEL,
    specified: false,
    extractedFrom: 'none',
  };
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z0-9([])|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 10);
}

function buildExcerpt(sentence: string, maxLen = 260): string {
  const clean = sentence.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 3).trim()}...`;
}

function pickMatchingSentences(
  chunks: TextChunk[],
  preferredLabels: RegExp,
  sentencePattern: RegExp,
  maxSentences = 3,
  allowSectionFallback = true
): ClinicalSheetField {
  const matched: Array<{
    text: string;
    origin: 'abstract' | 'full_text';
    label: string;
  }> = [];
  const seen = new Set<string>();

  // 1. Priorizar secciones con encabezado afín y coincidencia explícita
  for (const chunk of chunks) {
    if (!preferredLabels.test(chunk.label)) continue;
    for (const sentence of splitSentences(chunk.text)) {
      if (sentencePattern.test(sentence) && !seen.has(sentence)) {
        seen.add(sentence);
        matched.push({
          text: sentence,
          origin: chunk.origin,
          label: chunk.label || (chunk.origin === 'abstract' ? 'Abstract' : 'Sección'),
        });
        if (matched.length >= maxSentences) break;
      }
    }
    if (matched.length >= maxSentences) break;
  }

  // 2. Buscar en cualquier sección si aún no hubo coincidencias
  if (matched.length === 0) {
    for (const chunk of chunks) {
      for (const sentence of splitSentences(chunk.text)) {
        if (sentencePattern.test(sentence) && !seen.has(sentence)) {
          seen.add(sentence);
          matched.push({
            text: sentence,
            origin: chunk.origin,
            label: chunk.label || (chunk.origin === 'abstract' ? 'Abstract' : 'Sección'),
          });
          if (matched.length >= maxSentences) break;
        }
      }
      if (matched.length >= maxSentences) break;
    }
  }

  // 3. Si hay una sección dedicada explícita (ej. "LIMITATIONS", "CONCLUSIONS")
  if (matched.length === 0 && allowSectionFallback) {
    for (const chunk of chunks) {
      if (!preferredLabels.test(chunk.label)) continue;
      for (const sentence of splitSentences(chunk.text)) {
        if (!seen.has(sentence)) {
          seen.add(sentence);
          matched.push({
            text: sentence,
            origin: chunk.origin,
            label: chunk.label || (chunk.origin === 'abstract' ? 'Abstract' : 'Sección'),
          });
          if (matched.length >= maxSentences) break;
        }
      }
      if (matched.length >= maxSentences) break;
    }
  }

  if (matched.length === 0) {
    return notSpecified();
  }

  const origin = matched.some((m) => m.origin === 'full_text')
    ? 'full_text'
    : 'abstract';

  const sectionHeading = Array.from(new Set(matched.map((m) => m.label))).join(
    ' / '
  );

  return {
    value: matched.map((m) => m.text).join(' '),
    specified: true,
    extractedFrom: origin,
    sectionHeading,
    sourceExcerpt: buildExcerpt(matched[0].text),
  };
}

/**
 * Extrae y organiza una ficha clínica estructurada de 14 campos utilizando
 * EXCLUSIVAMENTE el texto realmente consultado del estudio (abstract o texto
 * completo abierto/parcial). Todo campo sin respaldo literal explícito devuelve
 * "No se ha podido verificar en el texto consultado".
 */
export function extractClinicalSheet(
  study: NormalizedStudy,
  fullTextSections: FullTextSection[] = []
): ClinicalStudySheet {
  const provenanceStatus = study.fullTextProvenance?.status;
  const hasFullText =
    fullTextSections.length > 0 &&
    (study.consultationScope === 'full_text_open' ||
      provenanceStatus === 'full_text_open' ||
      provenanceStatus === 'full_text_partial');

  const isPartialFullText =
    hasFullText && provenanceStatus === 'full_text_partial';

  const analyzedScope: ClinicalStudySheet['analyzedScope'] = hasFullText
    ? isPartialFullText
      ? 'Texto completo parcial'
      : 'Texto completo'
    : study.hasAbstract
      ? 'Abstract'
      : 'Metadatos';

  if (!study.hasAbstract && !hasFullText) {
    return {
      studyId: study.id,
      analyzedScope,
      ...(study.fullTextProvenance ? { provenance: study.fullTextProvenance } : {}),
      objectives: notSpecified(),
      studyDesignDetails: notSpecified(),
      sampleCharacteristics: notSpecified(),
      inclusionCriteria: notSpecified(),
      intervention: notSpecified(),
      comparator: notSpecified(),
      followUpDuration: notSpecified(),
      primaryOutcomes: notSpecified(),
      mainResults: notSpecified(),
      effectSizes: notSpecified(),
      confidenceIntervals: notSpecified(),
      reportedLimitations: notSpecified(),
      adverseEvents: notSpecified(),
      authorsConclusions: notSpecified(),
    };
  }

  const chunks: TextChunk[] = [];

  if (hasFullText) {
    for (const sec of fullTextSections) {
      chunks.push({
        label: sec.heading,
        text: sec.text,
        origin: 'full_text',
      });
    }
  }

  if (study.abstractSections.length > 0) {
    for (const sec of study.abstractSections) {
      chunks.push({
        label: sec.label ?? 'Abstract',
        text: sec.text,
        origin: 'abstract',
      });
    }
  } else if (study.abstract) {
    chunks.push({
      label: 'Abstract',
      text: study.abstract,
      origin: 'abstract',
    });
  }

  // 1. Objetivos
  const objectives = pickMatchingSentences(
    chunks,
    /^(aims?|objectives?|purpose|background|introduction)$/i,
    /\b(aim|aims|aimed|objective|objectives|purpose|to evaluate|to determine|to compare|to investigate|to examine|to assess)\b/i,
    2,
    false
  );

  // 2. Diseño del estudio (textual)
  const studyDesignDetails = pickMatchingSentences(
    chunks,
    /^(methods?|study design|design|materials? and methods)$/i,
    /\b(randomized|randomised|double-?blind|single-?blind|assessor-?blinded|crossover|cohort|case-?control|systematic review|meta-?analysis|scoping review|preregistered|consort|prisma|multi-?center|parallel-?group|trial design|observational study)\b/i,
    2,
    false
  );

  // 3. Participantes
  const sampleCharacteristics = pickMatchingSentences(
    chunks,
    /^(participants?|population|patients?|subjects?|sample|methods?|materials? and methods)$/i,
    /\b(n\s*=\s*\d+|\d+\s+(patients|participants|subjects|adults|athletes|individuals|volunteers|trials|studies|rcts)|mean age|aged\s+\d+|recruited|enrolled|sample size)\b/i,
    3,
    false
  );

  // 4. Criterios de inclusión
  const inclusionCriteria = pickMatchingSentences(
    chunks,
    /^(inclusion|eligibility|selection criteria|participants?|methods?|materials? and methods)$/i,
    /\b(inclusion criteria|eligible|eligibility|included if|patients? with|aged\s+\d+|diagnosis of|diagnosed with|exclusion criteria|excluded if)\b/i,
    2,
    false
  );

  // 5. Intervenciones
  const intervention = pickMatchingSentences(
    chunks,
    /^(interventions?|methods?|materials? and methods|procedures?|treatment)$/i,
    /\b(intervention|received|underwent|assigned to|allocated to|treated with|exercise|training|therapy|shockwave|needling|mobilization|manipulation|protocol|sessions?|dosage|sets|repetitions)\b/i,
    3,
    true
  );

  // 6. Comparadores
  const comparator = pickMatchingSentences(
    chunks,
    /^(comparator|comparison|control|methods?|materials? and methods)$/i,
    /\b(control group|comparison group|comparator|placebo|sham|waitlist|usual care|standard care|conventional|versus|vs\.?|compared (with|to)|against|decompression|arthroscopy)\b/i,
    2,
    false
  );

  // 7. Duración del seguimiento
  const followUpDuration = pickMatchingSentences(
    chunks,
    /^(follow-?up|methods?|outcomes?|results?|study design)$/i,
    /\b(follow-?up|followed for|assessed at|after\s+\d+\s+(weeks?|months?|years?)|\d+[-\s]?(week|month|year)\s+follow-?up|post-?intervention|short-?term|mid-?term|long-?term)\b/i,
    2,
    false
  );

  // 8. Variables principales
  const primaryOutcomes = pickMatchingSentences(
    chunks,
    /^(outcomes?|primary outcomes?|measurements?|assessments?|methods?|materials? and methods)$/i,
    /\b(primary outcome|main outcome|outcome measures?|assessed using|measured with|visual analog|vas|nrs|ndi|visa-?p|visa-?a|oswestry|odi|dash|quickdash|constant|oxford shoulder|spadi|mcid|ppt|rom|strength|disability)\b/i,
    2,
    false
  );

  // 9. Resultados
  const mainResults = pickMatchingSentences(
    chunks,
    /^(results?|findings?|main results?|outcomes?|conclusions?|tabla)/i,
    /\b(significant|significantly|improved|improvement|reduction|reduced|increase|increased|mean difference|no (significant )?difference|superior|effective)\b/i,
    3,
    true
  );

  // 10. Tamaños del efecto
  const effectSizes = pickMatchingSentences(
    chunks,
    /^(results?|findings?|statistical|tabla)/i,
    /\b(effect size|cohen'?s?\s*d|hedges'?s?\s*g|\bsmd\b|standardized mean difference|standardised mean difference|mean difference|\bmd\b|\bor\b|\brr\b|odds ratio|risk ratio|hazard ratio|\bnnt\b|mcid|eta-?squared|d\s*=\s*-?\d)\b/i,
    2,
    false
  );

  // 11. Intervalos de confianza
  const confidenceIntervals = pickMatchingSentences(
    chunks,
    /^(results?|findings?|statistical|tabla)/i,
    /\b(95%\s*ci|95%\s*confidence interval|confidence interval|\bci\b\s*[:=,]?\s*\[?\s*-?\d|\bp\s*[<>=]\s*0\.\d+)/i,
    2,
    false
  );

  // 12. Limitaciones
  const reportedLimitations = pickMatchingSentences(
    chunks,
    /^(limitations?|strengths and limitations|discussion)$/i,
    /\b(limitation|limitations|risk of bias|heterogeneity|small sample|short follow-?up|low certainty|very low|underpowered|caution|confounding|blinding|dropout|loss to follow-?up)\b/i,
    2,
    false
  );

  // 13. Eventos adversos
  const adverseEvents = pickMatchingSentences(
    chunks,
    /^(adverse events?|safety|harms?|side effects?|results?|discussion)$/i,
    /\b(adverse events?|adverse effects?|side effects?|harms?|complications?|safety|no adverse|serious adverse|tolerability|soreness|bruising|bleeding)\b/i,
    2,
    false
  );

  // 14. Conclusiones de los autores
  const authorsConclusions = pickMatchingSentences(
    chunks,
    /^(conclusions?|summary|clinical implications?|discussion)$/i,
    /\b(in conclusion|we conclude|our findings suggest|these findings suggest|these results indicate|authors conclude|clinically|does not support|warranted|recommended|first-line)\b/i,
    2,
    true
  );

  return {
    studyId: study.id,
    analyzedScope,
    ...(study.fullTextProvenance ? { provenance: study.fullTextProvenance } : {}),
    objectives,
    studyDesignDetails,
    sampleCharacteristics,
    inclusionCriteria,
    intervention,
    comparator,
    followUpDuration,
    primaryOutcomes,
    mainResults,
    effectSizes,
    confidenceIntervals,
    reportedLimitations,
    adverseEvents,
    authorsConclusions,
  };
}
