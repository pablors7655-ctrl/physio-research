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

  it('regresión Q05: audita los 4 bloques narrativos y neutraliza MCID=15 VAS no respaldado ni por coincidencia numérica', () => {
    // Estudio [1] menciona "15 months" de seguimiento para verificar que NO se confunde coincidencia numérica con MCID=15 VAS
    const s1 = makeStudy({
      id: 'pmid:1001',
      pmid: '1001',
      title: 'Subacromial decompression versus structured exercise therapy in shoulder pain',
      abstract:
        'Randomized trial with follow-up at 15 months comparing arthroscopic subacromial decompression vs exercise therapy. Pain improved slightly (MD = 3.2, 95% CI -1.1 to 7.5, p = 0.14).',
    });
    const s2 = makeStudy({
      id: 'pmid:1002',
      pmid: '1002',
      title: 'Arthroscopic subacromial decompression for shoulder impingement: Cochrane review',
      abstract:
        'Systematic review of shoulder pain finding high certainty evidence of no clinically important benefit of surgery over exercise.',
      publicationTypes: ['Systematic Review'],
    });
    const s3 = makeStudy({
      id: 'pmid:1003',
      pmid: '1003',
      title: 'Long-term outcomes of exercise vs decompression in subacromial pain syndrome',
      abstract:
        'No statistically significant difference in pain VAS between surgical decompression and exercise.',
    });
    const { eligible } = selectEligibleStudiesForSynthesis([s1, s2, s3]);

    const output: GeminiSynthesisOutput = {
      clinical_synthesis: {
        what_we_know:
          'El ejercicio terapéutico obtiene resultados similares a la descompresión subacromial [1, 2, 3]. Además alcanzó SMD = 1.90 en dolor lumbar [1].',
        what_we_do_not_know:
          'Faltan comparaciones homogéneas a largo plazo y los abstracts no reportan comparaciones sistemáticas con MCID.',
        contradictory_results: 'Sin contradicciones principales entre [1] y [2].',
        statistical_vs_clinical_relevance:
          'Los análisis estadísticos en varios estudios muestran reducciones de dolor que alcanzan significación estadística puntual (MD = 3.2, IC 95% -1.1 a 7.5, p = 0.14); sin embargo, al contrastarlas con el umbral predeterminado de la diferencia mínimamente importante (MID o MCID establecida habitualmente en 15 puntos en la escala VAS), no superan dicho criterio de relevancia clínica [1, 2, 3].',
      },
      claims: [
        {
          claim_id: 'C1',
          claim_text:
            'En dolor subacromial, la cirugía y el ejercicio muestran eficacia comparable [1, 2].',
          supporting_study_ids: ['pmid:1001', 'pmid:1002'],
          contradicting_study_ids: [],
          evidence_relationship: 'direct_support',
          source_location: 'abstract',
          confidence_or_uncertainty: 'Solo abstracts consultados.',
          explanation: 'Resultados consistentes entre el ECA y la revisión [1, 2].',
        },
      ],
    };

    const { sanitized, audit } = validateAndSanitizeSynthesis(output, eligible);

    // 1. La cifra "15" inventada como MCID/MID en VAS queda neutralizada (incluso habiendo "15 months" en s1)
    expect(sanitized.clinical_synthesis.statistical_vs_clinical_relevance).not.toContain('15 puntos');
    expect(sanitized.clinical_synthesis.statistical_vs_clinical_relevance).toContain(
      'umbral MCID/MID no especificado numéricamente en los estudios citados'
    );
    // 2. Se conserva la explicación clínica respaldada y las cifras SÍ respaldadas (MD = 3.2, IC 95% -1.1 a 7.5, p = 0.14)
    expect(sanitized.clinical_synthesis.statistical_vs_clinical_relevance).toContain(
      'no superan dicho criterio de relevancia clínica [1, 2, 3]'
    );
    expect(sanitized.clinical_synthesis.statistical_vs_clinical_relevance).toContain('MD = 3.2');
    expect(sanitized.clinical_synthesis.statistical_vs_clinical_relevance).toContain('p = 0.14');

    // 3. No false positive sobre frase cauta negativa en what_we_do_not_know ("no reportan ... MCID")
    expect(sanitized.clinical_synthesis.what_we_do_not_know).toBe(
      'Faltan comparaciones homogéneas a largo plazo y los abstracts no reportan comparaciones sistemáticas con MCID.'
    );

    // 4. Sí neutraliza SMD = 1.90 inventado en what_we_know
    expect(sanitized.clinical_synthesis.what_we_know).not.toContain('1.90');
    expect(sanitized.clinical_synthesis.what_we_know).toContain('dato estadístico no verificado');

    // 5. Registro estructurado en guardrailAudit
    expect(audit.unverifiedNarrativeStatsCount).toBe(2);
    expect(audit.unverifiedNarrativeStatsFlags).toHaveLength(2);
    expect(
      audit.unverifiedNarrativeStatsFlags?.some(
        (f) =>
          f.block === 'statistical_vs_clinical_relevance' &&
          f.actionTaken === 'neutralized_quantitative_value' &&
          f.ungroundedTokens.some((t) => t.includes('15'))
      )
    ).toBe(true);
  });

  it('detecta múltiples cifras con matchAll, MID/MDC forward y backward, p/IC/RR/OR y correspondencia de escala o seguimiento', () => {
    const study = makeStudy({
      title: 'Exercise therapy in patellar tendinopathy: 12-week RCT',
      abstract:
        'Randomized trial in 64 patients at 12 weeks follow-up. VISA-P improved (MD = 14.2, 95% CI 6.1 to 22.3, p = 0.002; RR = 1.85; OR = 2.40). Reported MCID for VISA-P was 13 points.',
    });
    const { eligible } = selectEligibleStudiesForSynthesis([study]);

    // Caso 1: todo respaldado (incluyendo MCID = 13 en VISA-P, 12 semanas, 64 pacientes, RR, OR, p)
    const valid = auditStatisticalGrounding(
      'En 64 pacientes a las 12 semanas, VISA-P mejoró (MD = 14.2, IC 95% 6.1 a 22.3, p = 0.002, RR = 1.85, OR = 2.40) superando los 13 puntos de MCID.',
      eligible
    );
    expect(valid.isGrounded).toBe(true);

    // Caso 2: múltiples cifras en la misma frase (forward MID, MDC95, backward MCID y segundo p-valor)
    const multiBad = auditStatisticalGrounding(
      'Mostró p = 0.002 y p = 0.041, MD = 14.2, SMD = 0.99, MID de 4.5 puntos, MDC95 = 7.2 mm y 210 METs-min/semana alcanzan MCID.',
      eligible
    );
    expect(multiBad.isGrounded).toBe(false);
    expect(multiBad.claimsUnverifiedMcid).toBe(true);
    expect(multiBad.ungroundedTokens).toEqual(
      expect.arrayContaining(['p = 0.041', 'SMD 0.99', 'MCID/MID 4.5', 'MCID/MID 7.2', 'MCID/MID 210'])
    );
    expect(multiBad.ungroundedTokens).not.toContain('p = 0.002');
    expect(multiBad.ungroundedTokens).not.toContain('MD 14.2');

    // Caso 3: escala o seguimiento incompatibles aunque los números coincidan
    const wrongContext = auditStatisticalGrounding(
      'A las 52 semanas la escala NDI mejoró con MD = 14.2 (IC 95% 6.1 a 22.3).',
      eligible
    );
    expect(wrongContext.isGrounded).toBe(false);
    expect(wrongContext.contextMismatchReasons?.some((r) => r.includes('NDI'))).toBe(true);
    expect(wrongContext.contextMismatchReasons?.some((r) => r.includes('52 semanas'))).toBe(true);

    // Caso 4: construcción inglesa coloquial con "or" ("3 or 4 weeks") no genera falso positivo OR
    const benignOr = auditStatisticalGrounding(
      'Follow-up ranged between 3 or 4 sessions without numeric threshold.',
      eligible
    );
    expect(benignOr.isGrounded).toBe(true);
  });
});
