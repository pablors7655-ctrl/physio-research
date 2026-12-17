import { describe, expect, it } from 'vitest';
import { evaluateStudyMetadata } from '@/lib/evaluation';
import {
  formatSessionAsClinicalText,
  formatSessionAsMarkdown,
} from '@/lib/persistence/export';
import {
  buildSessionTitle,
  rehydrateSessionDetail,
  type RawSessionClaimRow,
  type RawSessionRow,
  type RawSessionStudyRow,
} from '@/lib/persistence/sessions';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import type { NormalizedStudy } from '@/lib/types';

function makeStudy(): NormalizedStudy {
  return {
    id: 'pmid:777',
    title: 'Eccentric training vs shockwave in patellar tendinopathy',
    authors: ['L. Garcia', 'M. Perez'],
    journal: 'Br J Sports Med',
    year: 2024,
    pmid: '777',
    pmcid: 'PMC777',
    doi: '10.1136/bjsm-2024-777',
    sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/777/',
    pubmedUrl: 'https://pubmed.ncbi.nlm.nih.gov/777/',
    europePmcUrl: 'https://europepmc.org/article/MED/777',
    doiUrl: 'https://doi.org/10.1136/bjsm-2024-777',
    sources: ['pubmed', 'europe_pmc'],
    publicationTypes: ['Randomized Controlled Trial'],
    meshTerms: ['Tendinopathy', 'Exercise Therapy'],
    abstract: 'Pain improved at 12 weeks.',
    abstractSections: [{ label: 'RESULTS', text: 'Pain improved at 12 weeks.' }],
    hasAbstract: true,
    openAccess: {
      isOpenAccess: true,
      pmcOpenAccess: true,
      fullTextUrl: 'https://europepmc.org/article/PMC/PMC777',
      license: 'cc by',
    },
    availabilityStatus: 'open_access_full_text',
    availabilityLabel: 'Texto completo Open Access',
    consultationScope: 'abstract_only',
    evaluation: evaluateStudyMetadata({
      title: 'Eccentric training vs shockwave in patellar tendinopathy',
      abstract: 'Pain improved at 12 weeks.',
      publicationTypes: ['Randomized Controlled Trial'],
    }),
  };
}

describe('Fase 4 — Persistencia y Exportación', () => {
  it('rehidrata correctamente una sesión guardada con estrategia, estudios, texto completo y afirmaciones', () => {
    const study = makeStudy();

    const sessionRow: RawSessionRow = {
      id: 'sess-1',
      title: buildSessionTitle('Ejercicio excéntrico en tendinopatía rotuliana'),
      original_question: 'Ejercicio excéntrico en tendinopatía rotuliana',
      search_strategy: {
        originalQuestion: 'Ejercicio excéntrico en tendinopatía rotuliana',
        detectedLanguage: 'es',
        concepts: [],
        meshTerms: ['Tendinopathy', 'Exercise Therapy'],
        englishKeywords: ['patellar tendinopathy', 'eccentric exercise'],
        pubmedQuery: '"Tendinopathy"[MeSH Terms]',
        europePmcQuery: '"patellar tendinopathy"',
        appliedFilters: { studyTypes: [], openAccessOnly: false },
        disclaimer: 'Búsqueda exploratoria asistida.',
      },
      sources_consulted: {
        executedAt: '2026-12-17T12:00:00.000Z',
        sources: [
          {
            source: 'pubmed',
            sourceLabel: 'PubMed (NCBI E-utilities)',
            status: 'success',
            queryExecuted: '"Tendinopathy"[MeSH Terms]',
            totalFound: 20,
            fetchedCount: 1,
            durationMs: 420,
          },
        ],
        deduplication: {
          rawTotal: 1,
          deduplicatedTotal: 1,
          duplicatesRemoved: 0,
          matchedByDoi: 0,
          matchedByPmid: 0,
        },
      },
      clinical_synthesis: {
        what_we_know: 'El ejercicio excéntrico mejora el dolor [1].',
        what_we_do_not_know: 'Faltan datos a largo plazo.',
        contradictory_results: 'Sin contradicciones en la muestra.',
        statistical_vs_clinical_relevance:
          'Pendiente confirmar MCID en texto completo.',
      },
      synthesis_metadata: {
        study_citations: [
          {
            citationNumber: 1,
            studyId: 'pmid:777',
            title: study.title,
            year: 2024,
            pmid: '777',
            doi: study.doi,
            consultationScope: 'abstract_only',
          },
        ],
        metadata: {
          model: 'gemini-2.5-flash',
          generatedAt: '2026-12-17T12:01:00.000Z',
          studiesAnalyzedCount: 1,
          studiesExcludedMetadataOnlyCount: 0,
          abstractOnlyCount: 1,
          fullTextCount: 0,
          guardrailAudit: {
            droppedOrphanClaims: 0,
            removedInvalidStudyIds: 0,
            correctedSourceLocations: 0,
            normalizedRelationships: 0,
            removedOutOfRangeCitations: 0,
            removedFabricatedIdentifiers: 0,
          },
        },
      },
      created_at: '2026-12-17T12:00:00.000Z',
      updated_at: '2026-12-17T12:01:00.000Z',
    };

    const studyRows: RawSessionStudyRow[] = [
      {
        study_key: 'pmid:777',
        citation_number: 1,
        study_data: study,
        full_text_sections: [{ heading: 'Methods', text: 'Protocol details.' }],
        sort_order: 0,
      },
    ];

    const claimRows: RawSessionClaimRow[] = [
      {
        claim_id: 'C1',
        claim_text: 'El ejercicio excéntrico reduce el dolor a 12 semanas.',
        supporting_study_ids: ['pmid:777'],
        contradicting_study_ids: [],
        evidence_relationship: 'direct_support',
        source_location: 'abstract',
        confidence_or_uncertainty: 'Solo abstract consultado.',
        explanation: 'Reportado en resultados de [1].',
        sort_order: 0,
      },
    ];

    const detail = rehydrateSessionDetail(sessionRow, studyRows, claimRows);
    expect(detail.id).toBe('sess-1');
    expect(detail.searchResult.studies).toHaveLength(1);
    expect(detail.fullTextByStudyId['pmid:777']).toHaveLength(1);
    expect(detail.synthesis?.claims).toHaveLength(1);
    expect(detail.synthesis?.claims[0].claim_id).toBe('C1');

    const md = formatSessionAsMarkdown({
      savedAt: detail.updatedAt,
      searchResult: detail.searchResult,
      synthesis: detail.synthesis,
    });
    expect(md).toContain('# Nota de Investigación Clínica — PhysioResearch');
    expect(md).toContain('Tendinopathy, Exercise Therapy');
    expect(md).toContain('**C1:**');
    expect(md).toContain('PMID: 777');
    expect(md).toContain('DOI: 10.1136/bjsm-2024-777');

    const txt = formatSessionAsClinicalText({
      savedAt: detail.updatedAt,
      searchResult: detail.searchResult,
      synthesis: detail.synthesis,
    });
    expect(txt).toContain('NOTA DE EVIDENCIA CLÍNICA — PHYSIORESEARCH');
    expect(txt).toContain('1. QUÉ SABEMOS (CONSENSO ACTUAL)');
    expect(txt).toContain('PMID:777');
  });

  it('detecta correctamente si Supabase está configurado mediante variables de entorno', () => {
    const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const prevKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    expect(isSupabaseConfigured()).toBe(false);

    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key-test';
    expect(isSupabaseConfigured()).toBe(true);

    if (prevUrl !== undefined) process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    else delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (prevKey !== undefined) process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevKey;
    else delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  });
});
