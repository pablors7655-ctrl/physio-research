import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { executeClinicalSearch } from '@/lib/search';
import { generateClinicalSynthesis } from '@/lib/synthesis';
import { PHASE5_BENCHMARK_QUESTIONS } from '@/lib/validation/benchmark-questions';
import {
  evaluateValidationCase,
  type ValidationCaseReport,
} from '@/lib/validation/evaluator';

const RUN_LIVE = process.env.RUN_LIVE_BENCHMARK === '1';

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadEnvLocalIfMissing() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (key && val && !process.env[key]) {
      process.env[key] = val;
    }
  }
}

function renderMarkdownReport(reports: ValidationCaseReport[]): string {
  const lines: string[] = [];
  lines.push('# Informe de Validación Empírica (20 Preguntas Clínicas) — PhysioResearch');
  lines.push('');
  lines.push(`- **Fecha de ejecución:** ${new Date().toISOString()}`);
  lines.push(`- **Total de preguntas evaluadas:** ${reports.length}`);
  lines.push(
    `- **Aviso metodológico:** Las métricas automáticas evalúan cobertura, precisión bibliográfica y trazabilidad estructural; no sustituyen la revisión clínica humana.`
  );
  lines.push('');

  const synthSuccessCount = reports.filter(
    (r) => r.automatedChecks.synthesisSucceeded
  ).length;
  const avgRetrieved = Math.round(
    reports.reduce((acc, r) => acc + r.automatedChecks.totalStudiesRetrieved, 0) /
      Math.max(1, reports.length)
  );
  const avgRelevanceTop5 = Math.round(
    reports.reduce(
      (acc, r) => acc + r.automatedChecks.top5LexicalRelevancePct,
      0
    ) / Math.max(1, reports.length)
  );
  const avgHighHierarchyTop10 = (
    reports.reduce(
      (acc, r) => acc + r.automatedChecks.top10HighHierarchyCount,
      0
    ) / Math.max(1, reports.length)
  ).toFixed(1);

  lines.push('## Resumen cuantitativo automático');
  lines.push('');
  lines.push(`- **Síntesis completadas sin error:** ${synthSuccessCount}/${reports.length}`);
  lines.push(`- **Promedio de estudios únicos recuperados:** ${avgRetrieved}`);
  lines.push(`- **Relevancia léxica media en Top-5:** ${avgRelevanceTop5}%`);
  lines.push(
    `- **Promedio de guías/revisiones/ECAs en Top-10:** ${avgHighHierarchyTop10}`
  );
  lines.push('');
  lines.push('| ID | Área | Estudios | Top-5 Rel. | Top-10 SR/ECA/Guía | Afirmaciones | Fuentes OK | Limitaciones |');
  lines.push('| :--- | :--- | ---: | ---: | ---: | ---: | :--- | :--- |');

  for (const r of reports) {
    lines.push(
      `| ${r.questionId} | ${r.area} | ${r.automatedChecks.totalStudiesRetrieved} | ${r.automatedChecks.top5LexicalRelevancePct}% | ${r.automatedChecks.top10HighHierarchyCount} | ${r.automatedChecks.claimsCount} | ${r.automatedChecks.sourcesSucceeded.join(', ')} | ${r.detectedLimitations.join(' / ') || 'Ninguna'} |`
    );
  }
  lines.push('');

  for (const r of reports) {
    lines.push(`## ${r.questionId} — ${r.area}`);
    lines.push('');
    lines.push(`- **1. Pregunta original:** ${r.originalQuestion}`);
    lines.push(
      `- **2. Estrategia generada (${r.searchStrategy.queryBuilderMode}):**`
    );
    lines.push(`  - Corrección: ${r.searchStrategy.correctedOriginal ?? 'N/A'}`);
    lines.push(`  - Inglés: \`${r.searchStrategy.englishQuery ?? ''}\``);
    lines.push(`  - MeSH: ${r.searchStrategy.meshTerms.join(', ') || 'Ninguno'}`);
    lines.push(`  - PubMed: \`${r.searchStrategy.pubmedQuery}\``);
    lines.push(`  - Europe PMC: \`${r.searchStrategy.europePmcQuery}\``);
    lines.push(`  - OpenAlex: \`${r.searchStrategy.openAlexQuery ?? ''}\``);
    lines.push(
      `- **3. Fuentes consultadas:** ${r.sourcesConsulted.map((s) => `${s.source} (${s.status}: ${s.fetchedCount}/${s.totalFound}, ${s.durationMs}ms)`).join(' | ')} | Deduplicados: ${r.deduplication.duplicatesRemoved} (DOI:${r.deduplication.matchedByDoi}, PMID:${r.deduplication.matchedByPmid}, PMCID:${r.deduplication.matchedByPmcid ?? 0}, Tit/Año:${r.deduplication.matchedByTitleYear ?? 0})`
    );
    lines.push(
      `- **4. Estudios recuperados (Top 5):** ${r.retrievedStudiesSummary.slice(0, 5).map((s) => `#${s.rank} [${s.design}] ${s.title} (${s.year ?? 's.f.'}, ${s.id})`).join(' ; ')}`
    );
    lines.push(
      `- **5. Estudios seleccionados para síntesis (${r.selectedStudiesForSynthesis.length}):** ${r.selectedStudiesForSynthesis.map((c) => `[${c.citationNumber}] ${c.studyId} (${c.consultationScope})`).join(', ') || 'Ninguno'}`
    );
    if (r.synthesisResponse) {
      lines.push(`- **6. Respuesta generada:**`);
      lines.push(`  - *Qué sabemos:* ${r.synthesisResponse.what_we_know}`);
      lines.push(`  - *Qué no sabemos:* ${r.synthesisResponse.what_we_do_not_know}`);
      lines.push(
        `  - *Contradicciones:* ${r.synthesisResponse.contradictory_results}`
      );
      lines.push(
        `  - *Estadística vs. clínica:* ${r.synthesisResponse.statistical_vs_clinical_relevance}`
      );
    } else {
      lines.push(
        `- **6. Respuesta generada:** Fallo (${r.automatedChecks.synthesisError ?? 'sin respuesta'})`
      );
    }
    lines.push(`- **7. Referencias por afirmación:**`);
    for (const c of r.claimReferences) {
      lines.push(
        `  - **${c.claimId}** (${c.relationship}, ${c.sourceLocation}): ${c.claimText} | Apoyo: [${c.supportingStudies.join(', ')}]${c.contradictingStudies.length > 0 ? ` | Contra: [${c.contradictingStudies.join(', ')}]` : ''}`
      );
    }
    lines.push(
      `- **8. Limitaciones detectadas:** ${r.detectedLimitations.join(' | ') || 'Ninguna automática'}`
    );
    lines.push('');
  }

  return lines.join('\n');
}

describe.skipIf(!RUN_LIVE)('Fase 5 — Benchmark real de 20 preguntas clínicas', () => {
  it(
    'ejecuta búsqueda y síntesis reales sobre las 20 preguntas clínicas y genera informe',
    async () => {
      loadEnvLocalIfMissing();

      const reports: ValidationCaseReport[] = [];

      for (const q of PHASE5_BENCHMARK_QUESTIONS) {
        const searchPayload = await executeClinicalSearch(q.question, {
          studyTypes: [],
          openAccessOnly: false,
        });

        let synthesisPayload = null;
        let synthesisError: string | undefined;

        if (searchPayload.studies.some((s) => s.hasAbstract)) {
          try {
            synthesisPayload = await generateClinicalSynthesis(
              searchPayload.strategy.originalQuestion,
              searchPayload.studies
            );
          } catch (err) {
            synthesisError =
              err instanceof Error ? err.message : 'Error desconocido en síntesis';
          }
        } else {
          synthesisError = 'Sin abstracts recuperados para sintetizar';
        }

        reports.push(
          evaluateValidationCase(
            q,
            searchPayload,
            synthesisPayload,
            synthesisError
          )
        );

        // Pausa cortés entre consultas para respetar cuotas de APIs abiertas y Gemini
        await sleep(650);
      }

      const outDir = path.resolve(process.cwd(), 'validation');
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(
        path.join(outDir, 'phase5-validation-report.json'),
        JSON.stringify(reports, null, 2),
        'utf8'
      );
      fs.writeFileSync(
        path.join(outDir, 'phase5-validation-report.md'),
        renderMarkdownReport(reports),
        'utf8'
      );

      expect(reports).toHaveLength(20);
      const anySearchSucceeded = reports.some(
        (r) => r.automatedChecks.totalStudiesRetrieved > 0
      );
      expect(anySearchSucceeded).toBe(true);
    },
    600_000
  );
});
