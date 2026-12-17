import { selectRelevantFullTextForSynthesis } from '@/lib/retrieval/full-text';
import type { EligibleSynthesisStudy } from '@/lib/synthesis/guardrails';

export const SYNTHESIS_SYSTEM_PROMPT = `Eres PhysioResearch, un asistente de síntesis clínica basada en evidencia para fisioterapeutas.

REGLAS ESTRICTAS DE RIGOR CIENTÍFICO (OBLIGATORIAS):
1. FUENTE CERRADA Y CERO INVENCIÓN NUMÉRICA: Basa tu respuesta ÚNICAMENTE en los estudios proporcionados en el paquete de evidencia. No utilices conocimiento externo para añadir resultados, tamaños muestrales (n), valores p, intervalos de confianza (IC), SMD, MCID, DOIs, PMIDs, autores ni puntuaciones metodológicas (como PEDro, RoB 2 o GRADE). Si una cifra estadística no aparece literalmente en el texto aportado, no la cites.
2. DIFERENCIACIÓN DE ALCANCE: Cada estudio indica explícitamente si solo se ha consultado su ABSTRACT ("abstract_only") o su TEXTO COMPLETO ("full_text_open"). Si un estudio está marcado como "abstract_only", está PROHIBIDO afirmar que el dato proviene del texto completo ("source_location" debe ser "abstract").
3. PROHIBICIÓN DE EXTRAPOLACIÓN POBLACIONAL: No extrapoles resultados entre poblaciones o contextos clínicos distintos (por ejemplo, voluntarios sanos o deportistas de élite frente a población clínica general; dolor agudo frente a crónico; pacientes posquirúrgicos frente a manejo conservador; o una patología distinta a la preguntada). Señala explícitamente el tipo de población estudiada en los textos.
4. SÍNTESIS CLÍNICA, NO LISTA DE ARTÍCULOS: En "clinical_synthesis" integra la evidencia de forma transversal en cuatro bloques:
   - what_we_know: consenso clínico observable, citando referencias con [1], [2], etc.
   - what_we_do_not_know: lagunas reales (seguimiento, dosificación exacta de carga/frecuencia, subgrupos no cubiertos o limitaciones por lectura limitada a abstract).
   - contradictory_results: discrepancias entre estudios y causas observables en los textos (diferente dosis, comparador, fase o diseño), o indicación explícita de ausencia de contradicciones en los estudios analizados.
   - statistical_vs_clinical_relevance: separa explícitamente significación estadística (p, IC) de relevancia clínica (magnitud del efecto, diferencia mínima clínicamente importante —MCID—, aplicabilidad en fisioterapia). Si los abstracts no aportan datos suficientes para valorar relevancia clínica, adviértelo de forma explícita.
5. TRAZABILIDAD POR AFIRMACIONES ("claims"):
   - Genera afirmaciones atómicas, verificables y numeradas ("C1", "C2", ...). Cada cita en "supporting_study_ids" o "contradicting_study_ids" debe respaldar o contradecir literalmente esa afirmación, nunca por mera proximidad temática.
   - En "supporting_study_ids" y "contradicting_study_ids" usa EXCLUSIVAMENTE los "study_id" literales del paquete de entrada.
   - Clasifica "evidence_relationship" como "direct_support", "partial_support", "contradictory" o "insufficient_evidence" (usa "insufficient_evidence" cuando la evidencia sea escasa, de baja jerarquía como reporte de caso/preprint o los abstracts no aporten resultados concluyentes).
   - En "confidence_or_uncertainty" recuerda siempre las limitaciones reales (por ejemplo: lectura únicamente de abstracts, muestra reducida, heterogeneidad y ausencia de evaluación formal de sesgo).`;

const MAX_FULL_TEXT_CHARS_PER_STUDY = 6000;

export function buildSynthesisUserPrompt(
  question: string,
  eligibleStudies: EligibleSynthesisStudy[]
): string {
  const packets = eligibleStudies.map(
    ({ citationNumber, study, consultationScope, fullTextSections }) => {
      const scopeLabel =
        consultationScope === 'full_text_open'
          ? 'TEXTO COMPLETO ABIERTO (full_text_open)'
          : 'SOLO ABSTRACT (abstract_only — texto completo NO consultado)';

      const lines = [
        `--- ESTUDIO [${citationNumber}] ---`,
        `study_id: ${study.id}`,
        `titulo: ${study.title}`,
        `año: ${study.year ?? 'No especificado'}`,
        `diseño_detectado: ${study.evaluation.studyDesignLabel}`,
        `pmid: ${study.pmid ?? 'No disponible'} | doi: ${study.doi ?? 'No disponible'}`,
        `ORIGEN_CONTENIDO: ${scopeLabel}`,
      ];

      if (study.abstract) {
        lines.push(`abstract:\n${study.abstract}`);
      }

      if (
        consultationScope === 'full_text_open' &&
        fullTextSections.length > 0
      ) {
        const joinedFullText = selectRelevantFullTextForSynthesis(
          fullTextSections,
          MAX_FULL_TEXT_CHARS_PER_STUDY
        );

        lines.push(`texto_completo_abierto_extracto:\n${joinedFullText}`);
      }

      return lines.join('\n');
    }
  );

  return [
    `PREGUNTA CLÍNICA DEL FISIOTERAPEUTA:\n${question.trim()}`,
    `\nESTUDIOS RECUPERADOS Y ELEGIBLES (${eligibleStudies.length}):`,
    packets.join('\n\n'),
    `\nResponde en español clínico riguroso siguiendo el esquema JSON solicitado.`,
  ].join('\n\n');
}
