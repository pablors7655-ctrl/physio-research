import { describe, expect, it } from 'vitest';
import { evaluateStudyMetadata } from '@/lib/evaluation';
import {
  formatSessionAsClinicalText,
  formatSessionAsMarkdown,
} from '@/lib/persistence/export';
import { rehydrateSessionDetail } from '@/lib/persistence/sessions';
import {
  auditStatisticalGrounding,
  selectEligibleStudiesForSynthesis,
  validateAndSanitizeSynthesis,
  verifyClaimStudyOverlap,
} from '@/lib/synthesis/guardrails';
import { buildSynthesisUserPrompt } from '@/lib/synthesis/prompt';
import type { GeminiSynthesisOutput } from '@/lib/synthesis/schema';
import type { FullTextSection, NormalizedStudy } from '@/lib/types';

function makeStudy(overrides: Partial<NormalizedStudy> = {}): NormalizedStudy {
  const title =
    overrides.title ??
    'Eccentric exercise versus shockwave therapy in patellar tendinopathy: randomized trial';
  const abstract =
    overrides.abstract ??
    'Randomized controlled trial in 64 patients with patellar tendinopathy. Pain improved significantly with eccentric training (MD = 14.2, 95% CI 6.1 to 22.3, p = 0.002).';
  return {
    id: 'pmid:500500',
    title,
    authors: ['L. Gomez'],
    journal: 'Br J Sports Med',
    year: 2024,
    pmid: '500500',
    pmcid: 'PMC500500',
    doi: '10.1136/bjsm-2024-500500',
    sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/500500/',
    pubmedUrl: 'https://pubmed.ncbi.nlm.nih.gov/500500/',
    europePmcUrl: 'https://europepmc.org/article/MED/500500',
    doiUrl: 'https://doi.org/10.1136/bjsm-2024-500500',
    sources: ['pubmed', 'openalex'],
    publicationTypes: ['Randomized Controlled Trial'],
    meshTerms: ['Tendinopathy'],
    abstract,
    abstractSections: [{ label: 'RESULTS', text: abstract }],
    hasAbstract: true,
    openAccess: {
      isOpenAccess: true,
      pmcOpenAccess: true,
      fullTextUrl: 'https://europepmc.org/article/PMC/PMC500500',
      license: 'cc by',
    },
    availabilityStatus: 'open_access_full_text',
    availabilityLabel: 'Texto completo Open Access',
    consultationScope: 'abstract_only',
    evaluation: evaluateStudyMetadata({
      title,
      abstract,
      publicationTypes: ['Randomized Controlled Trial'],
    }),
    ...overrides,
  };
}

describe('Fase 6 Módulo D — Trazabilidad de afirmaciones y control estadístico', () => {
  it('auditStatisticalGrounding verifica cifras reales y detecta p-valores, IC 95%, SMD o MCID inventados', () => {
    const study = makeStudy();
    const { eligible } = selectEligibleStudiesForSynthesis([study]);

    const grounded = auditStatisticalGrounding(
      'El ejercicio excéntrico mejoró el dolor (MD = 14.2, IC 95% 6.1 a 22.3, p = 0.002).',
      eligible
    );
    expect(grounded.isGrounded).toBe(true);
    expect(grounded.ungroundedTokens).toHaveLength(0);

    const hallucinated = auditStatisticalGrounding(
      'El ejercicio mostró SMD = 1.45 (95% CI 0.90 to 2.10, p < 0.0001) y superó la MCID de 15 puntos.',
      eligible
    );
    expect(hallucinated.isGrounded).toBe(false);
    expect(hallucinated.claimsUnverifiedMcid).toBe(true);
    expect(hallucinated.ungroundedTokens.length).toBeGreaterThanOrEqual(3);
  });

  it('verifyClaimStudyOverlap reconoce equivalencia bilingüe ES<->EN y detecta afirmaciones sin respaldo temático', () => {
    const study = makeStudy({
      title: 'Subacromial decompression versus exercise therapy for shoulder impingement',
      abstract:
        'Randomized trial comparing arthroscopic subacromial decompression against supervised exercise therapy in shoulder pain.',
    });
    const { eligible } = selectEligibleStudiesForSynthesis([study]);

    const validCrossLingual = verifyClaimStudyOverlap(
      'El ejercicio terapéutico se comparó con la descompresión subacromial en pacientes con dolor de hombro.',
      eligible
    );
    expect(validCrossLingual.hasOverlap).toBe(true);
    expect(validCrossLingual.matchedTerms.length).toBeGreaterThan(0);

    const unrelated = verifyClaimStudyOverlap(
      'La acupuntura láser consolida la fractura aguda de fémur.',
      eligible
    );
    expect(unrelated.hasOverlap).toBe(false);
  });

  it('degrada claims sin solapamiento a insufficient_evidence y marca cifras estadísticas o MCID no verificados', () => {
    const fullText: FullTextSection[] = [
      {
        heading: 'Results',
        text: 'At 12 weeks, VISA-P improved by 14.2 points (95% CI 6.1 to 22.3, p = 0.002) with eccentric training in patellar tendinopathy.',
        category: 'results',
        kind: 'section',
      },
    ];
    const study = makeStudy({ consultationScope: 'full_text_open' });
    const { eligible } = selectEligibleStudiesForSynthesis([study], {
      [study.id]: fullText,
    });

    const prompt = buildSynthesisUserPrompt('Tendinopatía rotuliana', eligible);
    expect(prompt).toContain('secciones_disponibles: Results');

    const output: GeminiSynthesisOutput = {
      clinical_synthesis: {
        what_we_know: 'El ejercicio excéntrico mejora VISA-P [1].',
        what_we_do_not_know: 'Faltan comparaciones a largo plazo.',
        contradictory_results: 'Sin contradicciones directas.',
        statistical_vs_clinical_relevance:
          'Se observó significación estadística (p = 0.002) y MD = 14.2; el texto no define umbral MCID.',
      },
      claims: [
        {
          claim_id: 'C1',
          claim_text:
            'El ejercicio excéntrico en tendinopatía rotuliana mejoró el dolor con p = 0.0001 y superó la MCID de 20 puntos.',
          supporting_study_ids: [study.id],
          contradicting_study_ids: [],
          evidence_relationship: 'direct_support',
          source_location: 'full_text',
          source_sections: ['Results', 'SeccionInventada'],
          evidence_excerpt: 'VISA-P improved by 14.2 points (95% CI 6.1 to 22.3',
          confidence_or_uncertainty: 'Basado en un ECA.',
          explanation: 'Resultados del ECA [1].',
        },
        {
          claim_id: 'C2',
          claim_text:
            'La acupuntura láser consolida la fractura aguda de fémur.',
          supporting_study_ids: [study.id],
          contradicting_study_ids: [],
          evidence_relationship: 'direct_support',
          source_location: 'full_text',
          confidence_or_uncertainty: 'Evidencia reportada.',
          explanation: 'Supuesto resultado [1].',
        },
      ],
    };

    const { sanitized, audit } = validateAndSanitizeSynthesis(output, eligible);

    expect(audit.unverifiedStatisticalClaims).toBe(1);
    expect(audit.downgradedForLowOverlap).toBe(1);

    // C1: degradado a partial_support por cifras estadísticas/MCID no presentes; solo sección real verificada
    expect(sanitized.claims[0].evidence_relationship).toBe('partial_support');
    expect(sanitized.claims[0].source_sections).toEqual(['Results']);
    expect(sanitized.claims[0].evidence_excerpt).toContain('14.2 points');
    expect(sanitized.claims[0].confidence_or_uncertainty).toContain(
      'Aviso estadístico'
    );

    // C2: degradado a insufficient_evidence por ausencia total de solapamiento con el estudio citado
    expect(sanitized.claims[1].evidence_relationship).toBe(
      'insufficient_evidence'
    );
  });

  it('soporta indirect_evidence e insufficient_evidence de extremo a extremo en rehidratación y exportación (incluyendo OpenAlex y reparaciones)', () => {
    const study = makeStudy();
    const detail = rehydrateSessionDetail(
      {
        id: 'sess-d1',
        title: 'Validación Módulo D',
        original_question: '¿Funciona el ejercicio en tendinopatía?',
        search_strategy: {
          originalQuestion: '¿Funciona el ejercicio en tendinopatía?',
          englishQuery: 'eccentric exercise patellar tendinopathy',
          openAlexQuery: 'eccentric exercise patellar tendinopathy',
          repairAudit: {
            translationStatus: 'gemini_success',
            linguisticValidation: {
              isValidEnglishQuery: true,
              hasSpanishLeakage: false,
              flaggedSpanishTokens: [],
              preservedAcronymsOrProperNames: [],
              warnings: [],
            },
            repaired: true,
            steps: [
              {
                step: 1,
                stage: 'source_zero_hits',
                reason: 'Consulta inicial muy restrictiva.',
                action: 'Se mantuvieron población e intervención.',
                englishQuery: 'eccentric exercise patellar tendinopathy',
              },
            ],
            finalConfidence: 'high',
          },
          detectedLanguage: 'es',
          concepts: [],
          meshTerms: ['Tendinopathy'],
          englishKeywords: ['patellar tendinopathy'],
          pubmedQuery: '"Tendinopathy"[MeSH Terms]',
          europePmcQuery: 'TITLE:("patellar tendinopathy")',
          appliedFilters: { studyTypes: [], openAccessOnly: false },
          disclaimer: 'Exploratoria.',
        },
        sources_consulted: {
          executedAt: '2026-12-17T18:00:00.000Z',
          sources: [],
          deduplication: {
            rawTotal: 1,
            deduplicatedTotal: 1,
            duplicatesRemoved: 0,
            matchedByDoi: 0,
            matchedByPmid: 0,
          },
        },
        clinical_synthesis: {
          what_we_know: 'Consenso en [1].',
          what_we_do_not_know: 'Faltan estudios directos.',
          contradictory_results: 'Sin contradicciones.',
          statistical_vs_clinical_relevance: 'Sin MCID reportado.',
        },
        synthesis_metadata: {
          study_citations: [
            {
              citationNumber: 1,
              studyId: study.id,
              title: study.title,
              year: 2024,
              pmid: study.pmid,
              doi: study.doi,
              consultationScope: 'abstract_only',
            },
          ],
          metadata: {
            model: 'gemini-test',
            generatedAt: '2026-12-17T18:05:00.000Z',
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
        created_at: '2026-12-17T18:00:00.000Z',
        updated_at: '2026-12-17T18:05:00.000Z',
      },
      [
        {
          study_key: study.id,
          citation_number: 1,
          study_data: study,
          full_text_sections: null,
          sort_order: 0,
        },
      ],
      [
        {
          claim_id: 'C1',
          claim_text: 'Evidencia indirecta procedente de población atlética.',
          supporting_study_ids: [study.id],
          contradicting_study_ids: [],
          evidence_relationship: 'indirect_evidence',
          source_location: 'full_text',
          source_sections: ['Results'],
          evidence_excerpt: 'VISA-P improved by 14.2 points',
          confidence_or_uncertainty: 'Población deportiva específica.',
          explanation: 'No extrapolable automáticamente.',
          sort_order: 0,
        },
        {
          claim_id: 'C2',
          claim_text: 'Evidencia insuficiente sobre seguimiento a 5 años.',
          supporting_study_ids: [study.id],
          contradicting_study_ids: [],
          evidence_relationship: 'insufficient_evidence',
          source_location: 'abstract',
          confidence_or_uncertainty: 'Seguimiento limitado a 12 semanas.',
          explanation: 'No consta seguimiento largo.',
          sort_order: 1,
        },
      ]
    );

    expect(detail.synthesis?.claims[0].evidence_relationship).toBe(
      'indirect_evidence'
    );
    expect(detail.synthesis?.claims[0].source_sections).toEqual(['Results']);
    expect(detail.synthesis?.claims[1].evidence_relationship).toBe(
      'insufficient_evidence'
    );

    const md = formatSessionAsMarkdown({
      savedAt: detail.updatedAt,
      searchResult: detail.searchResult,
      synthesis: detail.synthesis,
    });
    expect(md).toContain('Evidencia indirecta');
    expect(md).toContain('Evidencia insuficiente');
    expect(md).toContain('Consulta OpenAlex');
    expect(md).toContain('Historial de reparación de consultas');
    expect(md).toContain('Secciones consultadas:** Results');

    const txt = formatSessionAsClinicalText({
      savedAt: detail.updatedAt,
      searchResult: detail.searchResult,
      synthesis: detail.synthesis,
    });
    expect(txt).toContain('Evidencia indirecta');
    expect(txt).toContain('Consulta OpenAlex');
  });
});
