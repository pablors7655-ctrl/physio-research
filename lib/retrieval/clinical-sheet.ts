import type {
  ClinicalSheetField,
  ClinicalStudySheet,
  FullTextSection,
  NormalizedStudy,
} from '@/lib/types';

export const NOT_SPECIFIED_LABEL = 'No especificado en el texto consultado';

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
    .split(/(?<=[.!?])\s+(?=[A-Z0-9([])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 12);
}

function pickMatchingSentences(
  chunks: TextChunk[],
  preferredLabels: RegExp,
  sentencePattern: RegExp,
  maxSentences = 3
): ClinicalSheetField {
  const matched: Array<{ text: string; origin: 'abstract' | 'full_text' }> = [];
  const seen = new Set<string>();

  // 1. Priorizar secciones con encabezado afín y coincidencia de patrón
  for (const chunk of chunks) {
    if (!preferredLabels.test(chunk.label)) continue;
    for (const sentence of splitSentences(chunk.text)) {
      if (sentencePattern.test(sentence) && !seen.has(sentence)) {
        seen.add(sentence);
        matched.push({ text: sentence, origin: chunk.origin });
        if (matched.length >= maxSentences) break;
      }
    }
    if (matched.length >= maxSentences) break;
  }

  // 2. Buscar en cualquier sección si aún faltan frases
  if (matched.length === 0) {
    for (const chunk of chunks) {
      for (const sentence of splitSentences(chunk.text)) {
        if (sentencePattern.test(sentence) && !seen.has(sentence)) {
          seen.add(sentence);
          matched.push({ text: sentence, origin: chunk.origin });
          if (matched.length >= maxSentences) break;
        }
      }
      if (matched.length >= maxSentences) break;
    }
  }

  // 3. Si hay una sección dedicada explícita (ej. "RESULTS", "INTERVENTION", "LIMITATIONS")
  // pero el patrón regex no capturó frases específicas, usar las primeras frases literales de esa sección.
  if (matched.length === 0) {
    for (const chunk of chunks) {
      if (!preferredLabels.test(chunk.label)) continue;
      for (const sentence of splitSentences(chunk.text)) {
        if (!seen.has(sentence)) {
          seen.add(sentence);
          matched.push({ text: sentence, origin: chunk.origin });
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

  return {
    value: matched.map((m) => m.text).join(' '),
    specified: true,
    extractedFrom: origin,
  };
}

/**
 * Extrae y organiza una ficha clínica estructurada utilizando EXCLUSIVAMENTE
 * el texto realmente consultado del estudio (abstract o texto completo abierto).
 * Todo campo sin respaldo literal explícito devuelve "No especificado en el texto consultado".
 */
export function extractClinicalSheet(
  study: NormalizedStudy,
  fullTextSections: FullTextSection[] = []
): ClinicalStudySheet {
  const hasFullText =
    study.consultationScope === 'full_text_open' && fullTextSections.length > 0;

  const analyzedScope: ClinicalStudySheet['analyzedScope'] = hasFullText
    ? 'Texto completo'
    : study.hasAbstract
      ? 'Abstract'
      : 'Metadatos';

  if (!study.hasAbstract && !hasFullText) {
    return {
      studyId: study.id,
      analyzedScope,
      sampleCharacteristics: notSpecified(),
      intervention: notSpecified(),
      comparator: notSpecified(),
      mainResults: notSpecified(),
      reportedLimitations: notSpecified(),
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
        label: sec.label ?? '',
        text: sec.text,
        origin: 'abstract',
      });
    }
  } else if (study.abstract) {
    chunks.push({
      label: '',
      text: study.abstract,
      origin: 'abstract',
    });
  }

  const sampleCharacteristics = pickMatchingSentences(
    chunks,
    /^(participants|population|patients|subjects|sample|eligibility|methods|materials? and methods)$/i,
    /\b(n\s*=\s*\d+|\d+\s+(patients|participants|subjects|adults|athletes|individuals|volunteers|trials|studies|rcts)|mean age|aged\s+\d+|inclusion|diagnosed with|recruited|enrolled|sample size)\b/i,
    3
  );

  const intervention = pickMatchingSentences(
    chunks,
    /^(intervention|interventions|methods|materials? and methods|procedures?)$/i,
    /\b(intervention|received|underwent|assigned to|allocated to|treated with|exercise|training|therapy|shockwave|needling|mobilization|manipulation|protocol|sessions?|weeks?|dosage|sets|repetitions)\b/i,
    3
  );

  const comparator = pickMatchingSentences(
    chunks,
    /^(comparator|comparison|control|methods|materials? and methods)$/i,
    /\b(control group|comparison group|comparator|placebo|sham|waitlist|usual care|standard care|conventional|versus|vs\.?|compared (with|to)|against)\b/i,
    2
  );

  const mainResults = pickMatchingSentences(
    chunks,
    /^(results?|findings?|main results?|outcomes?|conclusions?)$/i,
    /\b(significant|significantly|improved|improvement|reduction|reduced|increase|increased|effect size|mean difference|smd|md|confidence interval|95%\s*ci|p\s*[<>=]\s*0\.\d+|no (significant )?difference|superior|effective)\b/i,
    3
  );

  const reportedLimitations = pickMatchingSentences(
    chunks,
    /^(limitations?|strengths and limitations|discussion)$/i,
    /\b(limitation|limitations|risk of bias|heterogeneity|small sample|short follow-?up|low certainty|very low|underpowered|caution|confounding|blinding)\b/i,
    2
  );

  return {
    studyId: study.id,
    analyzedScope,
    sampleCharacteristics,
    intervention,
    comparator,
    mainResults,
    reportedLimitations,
  };
}
