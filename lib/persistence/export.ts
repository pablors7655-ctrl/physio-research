import type { SynthesisResponsePayload } from '@/lib/synthesis/schema';
import type { SearchResponsePayload } from '@/lib/types';

export interface ExportableSessionData {
  title?: string;
  savedAt?: string;
  searchResult: SearchResponsePayload;
  synthesis: SynthesisResponsePayload | null;
}

function formatDateEs(iso?: string): string {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return iso ?? '';
  return date.toLocaleString('es-ES', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function relationshipLabel(
  rel: SynthesisResponsePayload['claims'][number]['evidence_relationship']
): string {
  switch (rel) {
    case 'direct_support':
      return 'Respaldo directo';
    case 'partial_support':
      return 'Respaldo parcial';
    case 'contradictory':
      return 'Contradictorio';
    case 'indirect_evidence':
      return 'Evidencia indirecta';
    case 'insufficient_evidence':
      return 'Evidencia insuficiente';
  }
}

function sourceLocationLabel(
  loc: SynthesisResponsePayload['claims'][number]['source_location']
): string {
  switch (loc) {
    case 'abstract':
      return 'Abstract';
    case 'full_text':
      return 'Texto completo';
    case 'abstract_and_full_text':
      return 'Abstract y texto completo';
  }
}

function buildCitationIndexMap(data: ExportableSessionData): Map<string, number> {
  const map = new Map<string, number>();
  if (data.synthesis?.study_citations?.length) {
    for (const c of data.synthesis.study_citations) {
      map.set(c.studyId, c.citationNumber);
    }
  } else {
    data.searchResult.studies.forEach((s, idx) => {
      map.set(s.id, idx + 1);
    });
  }
  return map;
}

/**
 * Exporta una sesión de investigación clínica completa en formato Markdown limpio,
 * conservando exclusivamente los datos reales recuperados, la estrategia y la trazabilidad.
 */
export function formatSessionAsMarkdown(data: ExportableSessionData): string {
  const { strategy, audit, studies } = data.searchResult;
  const citationMap = buildCitationIndexMap(data);
  const lines: string[] = [];

  lines.push(`# Nota de Investigación Clínica — PhysioResearch`);
  lines.push('');
  lines.push(`- **Pregunta clínica:** ${strategy.originalQuestion}`);
  lines.push(
    `- **Fecha de consulta:** ${formatDateEs(data.savedAt ?? audit.executedAt)}`
  );
  lines.push(
    `- **Estudios recuperados (deduplicados):** ${studies.length} (de ${audit.deduplication.rawTotal} registros brutos; ${audit.deduplication.duplicatesRemoved} duplicados eliminados)`
  );
  lines.push(`- **Nota metodológica:** ${strategy.disclaimer}`);
  lines.push('');

  lines.push(`## Estrategia de búsqueda utilizada`);
  lines.push('');
  if (strategy.meshTerms.length > 0) {
    lines.push(`- **Términos MeSH aplicados:** ${strategy.meshTerms.join(', ')}`);
  }
  lines.push(
    `- **Conceptos en inglés:** ${strategy.englishKeywords.slice(0, 12).join(', ')}`
  );
  for (const src of audit.sources) {
    lines.push(
      `- **${src.sourceLabel}:** ${src.status === 'success' ? `${src.fetchedCount} recuperados de ${src.totalFound} coincidencias` : `Error (${src.errorMessage ?? 'desconocido'})`}`
    );
  }
  lines.push(`- **Consulta PubMed:** \`${strategy.pubmedQuery}\``);
  lines.push(`- **Consulta Europe PMC:** \`${strategy.europePmcQuery}\``);
  if (strategy.openAlexQuery) {
    lines.push(`- **Consulta OpenAlex:** \`${strategy.openAlexQuery}\``);
  }
  if (strategy.repairAudit) {
    lines.push(
      `- **Estado de traducción clínica:** ${strategy.repairAudit.translationStatus} (confianza de recuperación: ${strategy.repairAudit.finalConfidence})`
    );
    if (strategy.repairAudit.translationFailureReason) {
      lines.push(
        `- **Motivo de fallback de traducción:** ${strategy.repairAudit.translationFailureReason}`
      );
    }
    if (strategy.repairAudit.steps.length > 0) {
      lines.push(`- **Historial de reparación de consultas:**`);
      for (const step of strategy.repairAudit.steps) {
        lines.push(
          `  - Paso ${step.step} (${step.stage}): ${step.reason} → ${step.action}`
        );
      }
    }
  }
  lines.push('');

  if (data.synthesis) {
    const { clinical_synthesis, claims, metadata } = data.synthesis;
    lines.push(`## Síntesis clínica basada en evidencia`);
    lines.push(
      `> Estudios analizados: ${metadata.studiesAnalyzedCount} (${metadata.abstractOnlyCount} solo abstract, ${metadata.fullTextCount} texto completo abierto; ${metadata.studiesExcludedMetadataOnlyCount} excluidos por tener solo metadatos).`
    );
    lines.push('');
    lines.push(`### Qué sabemos (consenso actual)`);
    lines.push(clinical_synthesis.what_we_know);
    lines.push('');
    lines.push(`### Qué no sabemos / lagunas de evidencia`);
    lines.push(clinical_synthesis.what_we_do_not_know);
    lines.push('');
    lines.push(`### Resultados contradictorios`);
    lines.push(clinical_synthesis.contradictory_results);
    lines.push('');
    lines.push(`### Significación estadística vs. relevancia clínica`);
    lines.push(clinical_synthesis.statistical_vs_clinical_relevance);
    lines.push('');

    lines.push(`## Afirmaciones trazables`);
    lines.push('');
    for (const claim of claims) {
      const supRefs = claim.supporting_study_ids
        .map((id) => `[${citationMap.get(id) ?? id}]`)
        .join(', ');
      const conRefs = claim.contradicting_study_ids
        .map((id) => `[${citationMap.get(id) ?? id}]`)
        .join(', ');

      lines.push(`- **${claim.claim_id}:** ${claim.claim_text}`);
      lines.push(
        `  - **Relación:** ${relationshipLabel(claim.evidence_relationship)} | **Origen:** ${sourceLocationLabel(claim.source_location)}`
      );
      if (claim.source_sections && claim.source_sections.length > 0) {
        lines.push(
          `  - **Secciones consultadas:** ${claim.source_sections.join(', ')}`
        );
      }
      if (claim.evidence_excerpt) {
        lines.push(`  - **Fragmento literal:** "${claim.evidence_excerpt}"`);
      }
      if (supRefs) lines.push(`  - **Respaldo:** ${supRefs}`);
      if (conRefs) lines.push(`  - **Contradicción:** ${conRefs}`);
      lines.push(`  - **Justificación:** ${claim.explanation}`);
      lines.push(
        `  - **Certeza/Limitaciones:** ${claim.confidence_or_uncertainty}`
      );
    }
    lines.push('');
  } else {
    lines.push(`## Síntesis clínica`);
    lines.push(
      `No se ha generado síntesis con IA para esta sesión; se adjuntan los estudios recuperados.`
    );
    lines.push('');
  }

  lines.push(`## Referencias bibliográficas`);
  lines.push('');
  for (const study of studies) {
    const num = citationMap.get(study.id);
    const prefix = num !== undefined ? `[${num}]` : '-';
    const authors =
      study.authors.length > 0
        ? study.authors.slice(0, 3).join(', ') +
          (study.authors.length > 3 ? ' et al.' : '')
        : 'Autores no especificados';
    const scopeText =
      study.consultationScope === 'full_text_open'
        ? 'Texto completo abierto'
        : study.consultationScope === 'abstract_only'
          ? 'Abstract'
          : 'Solo metadatos';
    const ids = [
      study.pmid ? `PMID: ${study.pmid}` : null,
      study.doi ? `DOI: ${study.doi}` : null,
    ]
      .filter(Boolean)
      .join(' | ');

    lines.push(
      `${prefix} **${study.title}** — ${authors}. *${study.journal ?? 'Revista no especificada'}* (${study.year ?? 's.f.'}). Diseño: ${study.evaluation.studyDesignLabel}. Alcance consultado: ${scopeText}.${ids ? ` (${ids})` : ''} Enlace: ${study.sourceUrl}`
    );
  }

  return lines.join('\n');
}

/**
 * Exporta la sesión en texto plano limpio listo para pegar en historia clínica o notas evolutivas.
 */
export function formatSessionAsClinicalText(
  data: ExportableSessionData
): string {
  const { strategy, audit, studies } = data.searchResult;
  const citationMap = buildCitationIndexMap(data);
  const lines: string[] = [];

  lines.push(`NOTA DE EVIDENCIA CLÍNICA — PHYSIORESEARCH`);
  lines.push(`==========================================`);
  lines.push(`Pregunta clínica: ${strategy.originalQuestion}`);
  lines.push(`Fecha: ${formatDateEs(data.savedAt ?? audit.executedAt)}`);
  lines.push(
    `Fuentes: ${audit.sources.map((s) => `${s.sourceLabel} (${s.fetchedCount}/${s.totalFound})`).join(' | ')}`
  );
  if (strategy.meshTerms.length > 0) {
    lines.push(`Términos MeSH: ${strategy.meshTerms.join(', ')}`);
  }
  if (strategy.openAlexQuery) {
    lines.push(`Consulta OpenAlex: ${strategy.openAlexQuery}`);
  }
  if (strategy.repairAudit?.steps?.length) {
    lines.push(
      `Reparaciones de consulta: ${strategy.repairAudit.steps
        .map((s) => `Paso ${s.step} (${s.stage}): ${s.action}`)
        .join(' | ')}`
    );
  }
  lines.push(`Aviso: ${strategy.disclaimer}`);
  lines.push('');

  if (data.synthesis) {
    const { clinical_synthesis, claims } = data.synthesis;
    lines.push(`1. QUÉ SABEMOS (CONSENSO ACTUAL)`);
    lines.push(clinical_synthesis.what_we_know);
    lines.push('');
    lines.push(`2. QUÉ NO SABEMOS / LAGUNAS DE EVIDENCIA`);
    lines.push(clinical_synthesis.what_we_do_not_know);
    lines.push('');
    lines.push(`3. RESULTADOS CONTRADICTORIOS`);
    lines.push(clinical_synthesis.contradictory_results);
    lines.push('');
    lines.push(`4. SIGNIFICACIÓN ESTADÍSTICA VS. RELEVANCIA CLÍNICA`);
    lines.push(clinical_synthesis.statistical_vs_clinical_relevance);
    lines.push('');
    lines.push(`AFIRMACIONES TRAZABLES`);
    for (const claim of claims) {
      const supRefs = claim.supporting_study_ids
        .map((id) => `[${citationMap.get(id) ?? id}]`)
        .join(', ');
      const conRefs = claim.contradicting_study_ids
        .map((id) => `[${citationMap.get(id) ?? id}]`)
        .join(', ');
      lines.push(
        `- ${claim.claim_id}: ${claim.claim_text} [${relationshipLabel(claim.evidence_relationship)} | Origen: ${sourceLocationLabel(claim.source_location)}${supRefs ? ` | Apoyo: ${supRefs}` : ''}${conRefs ? ` | Contra: ${conRefs}` : ''}]`
      );
    }
    lines.push('');
  }

  lines.push(`REFERENCIAS`);
  for (const study of studies) {
    const num = citationMap.get(study.id);
    const prefix = num !== undefined ? `[${num}]` : '-';
    const authors =
      study.authors.length > 0
        ? `${study.authors[0]}${study.authors.length > 1 ? ' et al.' : ''}`
        : 'Autores no especificados';
    const pmidPart = study.pmid ? ` PMID:${study.pmid}` : '';
    const doiPart = study.doi ? ` DOI:${study.doi}` : '';
    lines.push(
      `${prefix} ${authors} (${study.year ?? 's.f.'}). ${study.title}. ${study.journal ?? 'Revista no especificada'}.${pmidPart}${doiPart} - ${study.sourceUrl}`
    );
  }

  return lines.join('\n');
}
