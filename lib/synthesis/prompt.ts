import type { EligibleSynthesisStudy } from '@/lib/synthesis/guardrails';

export const SYNTHESIS_SYSTEM_PROMPT = `Eres PhysioResearch, un asistente de síntesis clínica basada en evidencia para fisioterapeutas.

REGLAS ESTRICTAS DE RIGOR CIENTÍFICO (OBLIGATORIAS):
1. FUENTE CERRADA: Basa tu respuesta ÚNICAMENTE en los estudios proporcionados en el paquete de evidencia. No utilices conocimiento externo para añadir resultados, tamaños muestrales, valores p, MCID, DOIs, PMIDs, autores ni puntuaciones metodológicas (como PEDro, RoB 2 o GRADE).
2. DIFERENCIACIÓN DE ALCANCE: Cada estudio indica explícitamente si solo se ha consultado su ABSTRACT ("abstract_only") o su TEXTO COMPLETO ("full_text_open"). Si un estudio está marcado como "abstract_only", está PROHIBIDO afirmar que el dato proviene del texto completo ("source_location" debe ser "abstract").
3. SÍNTESIS CLÍNICA, NO LISTA DE ARTÍCULOS: En "clinical_synthesis" integra la evidencia de forma transversal en cuatro bloques:
   - what_we_know: consenso clínico observable, citando referencias con [1], [2], etc.
   - what_we_do_not_know: lagunas reales (seguimiento, dosificación exacta de carga/frecuencia, subgrupos no cubiertos o limitaciones por lectura limitada a abstract).
   - contradictory_results: discrepancias entre estudios y causas observables en los textos (diferente dosis, comparador, fase o diseño), o indicación explícita de ausencia de contradicciones en los estudios analizados.
   - statistical_vs_clinical_relevance: separa explícitamente significación estadística (p, IC) de relevancia clínica (magnitud del efecto, diferencia mínima clínicamente importante —MCID—, aplicabilidad en fisioterapia). Si los abstracts no aportan datos suficientes para valorar relevancia clínica, adviértelo de forma explícita.
4. TRAZABILIDAD POR AFIRMACIONES ("claims"):
   - Genera afirmaciones atómicas, verificables y numeradas ("C1", "C2", ...).
   - En "supporting_study_ids" y "contradicting_study_ids" usa EXCLUSIVAMENTE los "study_id" literales del paquete de entrada.
   - Clasifica "evidence_relationship" como "direct_support", "partial_support" o "contradictory".
   - En "confidence_or_uncertainty" recuerda siempre las limitaciones reales (por ejemplo: lectura únicamente de abstracts y ausencia de evaluación formal de sesgo).`;

export function buildSynthesisUserPrompt(
  question: string,
  eligibleStudies: EligibleSynthesisStudy[]
): string {
  const packets = eligibleStudies.map(({ citationNumber, study, consultationScope }) => {
    const scopeLabel =
      consultationScope === 'full_text_open'
        ? 'TEXTO COMPLETO ABIERTO (full_text_open)'
        : 'SOLO ABSTRACT (abstract_only — texto completo NO consultado)';

    return [
      `--- ESTUDIO [${citationNumber}] ---`,
      `study_id: ${study.id}`,
      `titulo: ${study.title}`,
      `año: ${study.year ?? 'No especificado'}`,
      `diseño_detectado: ${study.evaluation.studyDesignLabel}`,
      `pmid: ${study.pmid ?? 'No disponible'} | doi: ${study.doi ?? 'No disponible'}`,
      `ORIGEN_CONTENIDO: ${scopeLabel}`,
      `abstract:`,
      study.abstract ?? '',
    ].join('\n');
  });

  return [
    `PREGUNTA CLÍNICA DEL FISIOTERAPEUTA:\n${question.trim()}`,
    `\nESTUDIOS RECUPERADOS Y ELEGIBLES (${eligibleStudies.length}):`,
    packets.join('\n\n'),
    `\nResponde en español clínico riguroso siguiendo el esquema JSON solicitado.`,
  ].join('\n\n');
}
