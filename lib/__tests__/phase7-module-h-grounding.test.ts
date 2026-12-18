import { describe, expect, it } from 'vitest';
import {
  applyHumanCriticalAppraisalReview,
  buildAssistedCriticalAppraisalScaffold,
  evaluateStudyMetadata,
} from '@/lib/evaluation';
import {
  auditStatisticalGrounding,
  selectEligibleStudiesForSynthesis,
  validateAndSanitizeSynthesis,
} from '@/lib/synthesis/guardrails';
import type { GeminiSynthesisOutput } from '@/lib/synthesis/schema';
import type { FullTextSection, NormalizedStudy } from '@/lib/types';

function makeStudy(overrides: Partial<NormalizedStudy> = {}): NormalizedStudy {
  const title =
    overrides.title ??
    'Motor control exercise versus general exercise for chronic low back pain: RCT with 1-year follow-up';
  const abstract =
    overrides.abstract ??
    'Randomized controlled trial in 64 patients with 1-year follow-up. Pain improved (MD = -7.5, 95% CI -14.0 to -1.0, p = 0.023).';
  const publicationTypes = overrides.publicationTypes ?? [
    'Randomized Controlled Trial',
  ];

  return {
    id: 'pmid:700001',
    title,
    authors: ['A. Physio'],
    journal: 'Br J Sports Med',
    year: 2024,
    pmid: '700001',
    pmcid: 'PMC700001',
    doi: '10.1136/bjsm-2024-700001',
    sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/700001/',
    pubmedUrl: 'https://pubmed.ncbi.nlm.nih.gov/700001/',
    europePmcUrl: null,
    doiUrl: 'https://doi.org/10.1136/bjsm-2024-700001',
    sources: ['pubmed'],
    publicationTypes,
    meshTerms: ['Low Back Pain'],
    abstract,
    abstractSections: [{ text: abstract }],
    hasAbstract: true,
    openAccess: {
      isOpenAccess: true,
      pmcOpenAccess: true,
      fullTextUrl: 'https://europepmc.org/article/PMC/PMC700001',
      license: 'cc by',
    },
    availabilityStatus: 'open_access_full_text',
    availabilityLabel: 'Texto completo Open Access',
    consultationScope: 'abstract_only',
    evaluation: evaluateStudyMetadata({
      title,
      abstract,
      publicationTypes,
    }),
    ...overrides,
  };
}

describe('Fase 7 Módulo H — Auditoría Q01/Q02/Q10/Q15/Q05, fidelidad estadística y RoB/GRADE asistido', () => {
  it('conserva cifras legítimas (p, IC, MD/WMD/SMD, RR/OR/HR, Risk difference, Cohen d, MCID, escalas, muestra y seguimiento) y detecta invenciones', () => {
    const study = makeStudy({
      title: 'Exercise trial in fibromyalgia with 1-year follow-up',
      abstract:
        'Randomized trial in 80 patients followed for 1 year (24 weeks core phase). Results showed FIQ improvement (WMD = -8.4, SMD = −0.42, 95% CI -12.1 to -4.7, p = 0.004; RR = 1.62; OR = 2.10; HR = 0.74; Risk difference = 0.18; Cohen d = 0.65). 6MWT distance increased with MCID = 25 points.',
    });
    const { eligible } = selectEligibleStudiesForSynthesis([study]);

    // Todas las cifras legítimas (incluyendo signo menos Unicode, Risk difference, d de Cohen, IC del 95%, 12 meses <-> 1 year, FIQ y 6MWT) deben conservarse
    const legitimate = auditStatisticalGrounding(
      'En 80 pacientes a los 12 meses (durante 24 semanas iniciales), FIQ y 6MWT mejoraron con WMD = -8.4, SMD = −0.42, IC del 95%: [-12.1, -4.7], p = 0.004, RR = 1.62, OR = 2.10, HR = 0.74, diferencia de riesgos = 0.18, d de Cohen = 0.65 y MCID de 25 puntos.',
      eligible
    );
    expect(legitimate.isGrounded).toBe(true);
    expect(legitimate.ungroundedTokens).toEqual([]);

    // Valores inventados deben detectarse sin falsos negativos
    const fabricated = auditStatisticalGrounding(
      'Risk difference = 0.41, Cohen’s d = 1.35, IC del 95%: [0.20, 0.90], p = 0.0001, diferencia mínima clínicamente importante de 14 puntos en escala NDI en 150 pacientes a las 52 semanas.',
      eligible
    );
    expect(fabricated.isGrounded).toBe(false);
    expect(fabricated.claimsUnverifiedMcid).toBe(true);
    expect(fabricated.ungroundedTokens).toEqual(
      expect.arrayContaining([
        'Risk difference 0.41',
        "Cohen's d 1.35",
        'p = 0.0001',
        'MCID/MID 14',
        'escala NDI no presente en los estudios citados',
        'seguimiento 52 semanas no verificado en los estudios citados',
        'tamaño muestral (150) no verificado en los estudios citados',
      ])
    );
  });

  it('regresión Q01/Q02/Q10/Q15/Q05: audita los 4 bloques narrativos y confidence_or_uncertainty, evitando falsos positivos y manteniendo notas contextuales', () => {
    // [1] Estudio tipo Q02 con SMD = -0.25 (signo Unicode) y n = 9
    const s1 = makeStudy({
      id: 'pmid:201',
      pmid: '201',
      title: 'Spinal manipulation in acute low back pain: motor unit study',
      abstract:
        'Exploratory study in 9 patients (n = 9) showing small function improvement (SMD = −0.25) at 6 weeks.',
    });
    // [2] Estudio tipo Q10 sin mención de VAS ni PRTEE ni p < 0.05
    const s2 = makeStudy({
      id: 'pmid:202',
      pmid: '202',
      title: 'Mulligan MWM in lateral elbow pain',
      abstract:
        'Trial comparing MWM vs MET in 30 patients measuring pain-free grip strength.',
    });
    // [3] Estudio tipo Q05 con texto completo real que SÍ contiene MCID = 15 en VAS
    const s3 = makeStudy({
      id: 'pmid:203',
      pmid: '203',
      consultationScope: 'full_text_open',
      title: 'FIMPACT trial: subacromial decompression vs exercise',
      abstract: 'Long-term trial comparing ASD vs exercise in shoulder pain.',
    });
    const fullText3: FullTextSection[] = [
      {
        heading: 'Primary outcomes',
        text: 'At 24 months, the mean difference in VAS pain did not exceed the pre-specified minimal clinically important difference of 15 points.',
        category: 'results',
        kind: 'section',
      },
    ];

    const { eligible } = selectEligibleStudiesForSynthesis([s1, s2, s3], {
      'pmid:203': fullText3,
    });

    const output: GeminiSynthesisOutput = {
      clinical_synthesis: {
        // Legítimo: SMD -0.25 en [1], 6 semanas en [1], y frase negativa cauta en what_we_do_not_know
        what_we_know:
          'La manipulación mostró SMD = −0.25 a las 6 semanas [1], y en dolor subacromial no se superó la MCID de 15 puntos en VAS [3].',
        what_we_do_not_know:
          'En [2] no se evaluó la escala VAS ni se aportan datos de PRTEE.',
        contradictory_results:
          'Sin contradicciones numéricas entre [1] y [3], aunque [2] reportó efecto nulo con p = 0.001.',
        // Caso tipo Q10: mezcla p < 0.05 inventado + escalas VAS y PRTEE ausentes en [2]
        statistical_vs_clinical_relevance:
          'Algunos análisis reportan p < 0.05 en la reducción del dolor (VAS) y mejora funcional (PRTEE) [2]. En [1] se observó SMD -0.25.',
      },
      claims: [
        {
          claim_id: 'C1',
          claim_text:
            'La manipulación redujo la variabilidad motora en lumbalgia aguda [1].',
          supporting_study_ids: ['pmid:201'],
          contradicting_study_ids: [],
          evidence_relationship: 'direct_support',
          source_location: 'abstract',
          // Muestra inventada en confidence_or_uncertainty -> debe ser auditada
          confidence_or_uncertainty: 'Muestra pequeña (n = 999) basada en abstract.',
          explanation: 'Resultados exploratorios [1].',
        },
        {
          claim_id: 'C2',
          claim_text:
            'La diferencia media entre cirugía y ejercicio en hombro no superó la diferencia mínima clínicamente importante de 15 puntos en VAS [3].',
          supporting_study_ids: ['pmid:203'],
          contradicting_study_ids: [],
          evidence_relationship: 'direct_support',
          source_location: 'full_text',
          source_sections: ['Primary outcomes'],
          confidence_or_uncertainty: 'Texto completo abierto consultado.',
          explanation: 'El texto completo especifica explícitamente MCID = 15 en VAS.',
        },
      ],
    };

    const { sanitized, audit } = validateAndSanitizeSynthesis(output, eligible);

    // 1. what_we_know conserva las cifras legítimas SMD = −0.25 [1] y MCID de 15 puntos en VAS [3]
    expect(sanitized.clinical_synthesis.what_we_know).toContain('SMD = −0.25');
    expect(sanitized.clinical_synthesis.what_we_know).toContain('MCID de 15 puntos en VAS');

    // 2. what_we_do_not_know NO genera falso positivo sobre frase negativa ("no se evaluó la escala VAS")
    expect(sanitized.clinical_synthesis.what_we_do_not_know).toBe(
      'En [2] no se evaluó la escala VAS ni se aportan datos de PRTEE.'
    );

    // 3. contradictory_results neutraliza p = 0.001 inventado en [2]
    expect(sanitized.clinical_synthesis.contradictory_results).not.toContain('0.001');
    expect(sanitized.clinical_synthesis.contradictory_results).toContain(
      'dato estadístico no verificado'
    );

    // 4. statistical_vs_clinical_relevance neutraliza p < 0.05 Y además conserva nota de escala VAS/PRTEE para [2], sin tocar SMD -0.25 de [1]
    expect(sanitized.clinical_synthesis.statistical_vs_clinical_relevance).not.toContain(
      'p < 0.05'
    );
    expect(sanitized.clinical_synthesis.statistical_vs_clinical_relevance).toContain(
      'escala VAS/EVA no presente en los estudios citados'
    );
    expect(sanitized.clinical_synthesis.statistical_vs_clinical_relevance).toContain(
      'escala PRTEE no presente en los estudios citados'
    );
    expect(sanitized.clinical_synthesis.statistical_vs_clinical_relevance).toContain(
      'SMD -0.25'
    );

    // 5. C1: n = 999 fabricado en confidence_or_uncertainty es auditado y degradado; C2 (MCID=15 real) intacto
    expect(audit.unverifiedStatisticalClaims).toBe(1);
    expect(sanitized.claims[0].evidence_relationship).toBe('partial_support');
    expect(sanitized.claims[0].confidence_or_uncertainty).toContain('999');
    expect(sanitized.claims[0].confidence_or_uncertainty).toContain('Aviso estadístico');
    expect(sanitized.claims[1].evidence_relationship).toBe('direct_support');
    expect(sanitized.claims[1].confidence_or_uncertainty).not.toContain('Aviso estadístico');
  });

  it('prepara estructura asistida y revisable para RoB 2, ROBINS-I, AMSTAR 2 y GRADE sin emitir juicios definitivos automáticos', () => {
    const rct = makeStudy({
      consultationScope: 'full_text_open',
      publicationTypes: ['Randomized Controlled Trial'],
    });
    const fullText: FullTextSection[] = [
      {
        heading: 'Methods',
        text: 'Participants were randomized using computer-generated sequences with allocation concealment in sealed envelopes. Outcome assessors were blinded.',
        category: 'methods',
      },
      {
        heading: 'Results',
        text: 'Intention-to-treat analysis showed narrow 95% confidence interval with n = 80.',
        category: 'results',
      },
    ];

    const scaffold = buildAssistedCriticalAppraisalScaffold(rct, fullText);
    expect(scaffold.rob2.applicableToDesign).toBe(true);
    expect(scaffold.rob2.overallRating).toBeNull();
    expect(scaffold.rob2.humanReviewStatus).toBe('pending_human_review');
    expect(scaffold.rob2.evidenceSource).toBe('full_text_open');
    expect(scaffold.rob2.uncertaintyNote).toContain('requiere verificación humana');

    const d1 = scaffold.rob2.domains.find((d) => d.id === 'D1');
    expect(d1?.judgment).toBe('not_assessed');
    expect(d1?.sourceSection).toBe('Methods');
    expect(d1?.sourceCue).toContain('allocation concealment');
    expect(d1?.humanReviewStatus).toBe('pending_human_review');

    // Revisión sistemática activa AMSTAR 2 + GRADE; estudio observacional activa ROBINS-I + GRADE
    const sr = makeStudy({
      id: 'pmid:700002',
      consultationScope: 'abstract_only',
      publicationTypes: ['Systematic Review'],
      abstract:
        'Systematic review registered in PROSPERO searching PubMed and Cochrane; risk of bias evaluated with RoB 2 and heterogeneity I2 = 62%.',
    });
    const srScaffold = buildAssistedCriticalAppraisalScaffold(sr);
    expect(srScaffold.amstar2.applicableToDesign).toBe(true);
    expect(srScaffold.amstar2.evidenceSource).toBe('abstract_only');
    expect(srScaffold.amstar2.overallRating).toBeNull();
    expect(srScaffold.amstar2.domains.find((d) => d.id === 'I2')?.sourceCue).toContain(
      'PROSPERO'
    );
    expect(srScaffold.amstar2.uncertaintyNote).toContain('Solo abstract consultado');

    const obs = makeStudy({
      id: 'pmid:700003',
      consultationScope: 'metadata_only',
      hasAbstract: false,
      abstract: null,
      publicationTypes: ['Observational Study'],
    });
    const obsScaffold = buildAssistedCriticalAppraisalScaffold(obs);
    expect(obsScaffold.robinsI.applicableToDesign).toBe(true);
    expect(obsScaffold.robinsI.evidenceSource).toBe('metadata_only');
    expect(obsScaffold.robinsI.domains.every((d) => d.sourceCue === null)).toBe(true);

    // Aplicación explícita de revisión humana (in_review vs human_verified)
    const inReview = applyHumanCriticalAppraisalReview(scaffold, 'rob2', {
      domainUpdates: [
        {
          id: 'D1',
          judgment: 'low',
          rationale: 'Ocultación verificada por sobre sellado y secuencia informática.',
        },
      ],
      overallRating: 'low',
      markVerified: false,
    });
    expect(inReview.rob2.humanReviewStatus).toBe('in_review');
    expect(inReview.rob2.overallRating).toBeNull(); // No definitivo mientras markVerified sea false

    const verified = applyHumanCriticalAppraisalReview(inReview, 'rob2', {
      overallRating: 'low',
      reviewerNote: 'Evaluación RoB 2 verificada por revisor clínico.',
      markVerified: true,
    });
    expect(verified.rob2.status).toBe('human_reviewed');
    expect(verified.rob2.humanReviewStatus).toBe('human_verified');
    expect(verified.rob2.overallRating).toBe('low');
  });
});
