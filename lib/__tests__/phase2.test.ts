import { describe, expect, it } from 'vitest';
import { evaluateStudyMetadata } from '@/lib/evaluation';
import {
  generateClinicalSynthesis,
  InsufficientEvidenceError,
  SynthesisConfigError,
} from '@/lib/synthesis';
import {
  selectEligibleStudiesForSynthesis,
  validateAndSanitizeSynthesis,
} from '@/lib/synthesis/guardrails';
import { buildSynthesisUserPrompt } from '@/lib/synthesis/prompt';
import type { GeminiSynthesisOutput } from '@/lib/synthesis/schema';
import type { NormalizedStudy } from '@/lib/types';

function makeStudy(
  overrides: Partial<NormalizedStudy> & { id: string }
): NormalizedStudy {
  return {
    title: `Study ${overrides.id}`,
    authors: ['Author A'],
    journal: 'Physiotherapy Journal',
    year: 2024,
    pmid: '11111111',
    pmcid: null,
    doi: '10.1000/test',
    sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/11111111/',
    pubmedUrl: 'https://pubmed.ncbi.nlm.nih.gov/11111111/',
    europePmcUrl: null,
    doiUrl: 'https://doi.org/10.1000/test',
    sources: ['pubmed'],
    publicationTypes: ['Randomized Controlled Trial'],
    meshTerms: ['Exercise Therapy'],
    abstract: 'Randomized trial comparing eccentric loading vs shockwave.',
    abstractSections: [
      { text: 'Randomized trial comparing eccentric loading vs shockwave.' },
    ],
    hasAbstract: true,
    openAccess: {
      isOpenAccess: false,
      pmcOpenAccess: false,
      fullTextUrl: null,
      license: null,
    },
    availabilityStatus: 'abstract_available',
    availabilityLabel: 'Abstract disponible',
    consultationScope: 'abstract_only',
    evaluation: evaluateStudyMetadata({
      title: overrides.title ?? `Study ${overrides.id}`,
      abstract:
        overrides.abstract ??
        'Randomized trial comparing eccentric loading vs shockwave.',
      publicationTypes: overrides.publicationTypes ?? [
        'Randomized Controlled Trial',
      ],
    }),
    ...overrides,
  };
}

describe('/lib/synthesis guardrails', () => {
  it('excluye estudios metadata_only y etiqueta explícitamente el alcance en el prompt', () => {
    const studies = [
      makeStudy({ id: 'pmid:100', consultationScope: 'abstract_only' }),
      makeStudy({
        id: 'pmid:200',
        hasAbstract: false,
        abstract: null,
        abstractSections: [],
        availabilityStatus: 'metadata_only',
        availabilityLabel: 'Solo metadatos',
        consultationScope: 'metadata_only',
      }),
      makeStudy({ id: 'pmid:300', consultationScope: 'full_text_open' }),
    ];

    const { eligible, excludedMetadataOnlyCount } =
      selectEligibleStudiesForSynthesis(studies, {
        'pmid:300': [
          {
            heading: 'Results',
            text: 'Full-text outcome measurements confirmed pain reduction.',
          },
        ],
      });

    expect(eligible).toHaveLength(2);
    expect(excludedMetadataOnlyCount).toBe(1);
    expect(eligible[0].citationNumber).toBe(1);
    expect(eligible[1].citationNumber).toBe(2);

    const prompt = buildSynthesisUserPrompt(
      '¿Es útil el ejercicio excéntrico?',
      eligible
    );
    expect(prompt).toContain('SOLO ABSTRACT (abstract_only');
    expect(prompt).toContain('TEXTO COMPLETO ABIERTO (full_text_open)');
    expect(prompt).not.toContain('pmid:200');
  });

  it('bloquea study_id inventados, corrige source_location falso y descarta afirmaciones huérfanas', () => {
    const studies = [
      makeStudy({ id: 'pmid:100', consultationScope: 'abstract_only' }),
      makeStudy({ id: 'pmid:101', consultationScope: 'abstract_only' }),
    ];
    const { eligible } = selectEligibleStudiesForSynthesis(studies);

    const rawModelOutput: GeminiSynthesisOutput = {
      clinical_synthesis: {
        what_we_know: 'Consenso observado en [1] y [2].',
        what_we_do_not_know: 'Faltan seguimientos superiores a 12 meses.',
        contradictory_results: 'El estudio [2] mostró menor diferencia.',
        statistical_vs_clinical_relevance:
          'Los abstracts no reportan MCID para valorar relevancia clínica.',
      },
      claims: [
        {
          claim_id: 'C1',
          claim_text: 'El ejercicio excéntrico redujo el dolor a corto plazo.',
          supporting_study_ids: ['pmid:100', 'pmid:999999'], // pmid:999999 es inventado
          contradicting_study_ids: ['pmid:101'],
          evidence_relationship: 'direct_support', // incoherente porque hay contradicción
          source_location: 'full_text', // falso porque ambos son abstract_only
          confidence_or_uncertainty: 'Limitado a lectura de abstract.',
          explanation: 'El estudio [1] reporta mejoría mientras [2] difiere.',
        },
        {
          claim_id: 'C2',
          claim_text: 'Afirmación totalmente alucinada sin soporte válido.',
          supporting_study_ids: ['doi:10.9999/inventado'],
          contradicting_study_ids: [],
          evidence_relationship: 'direct_support',
          source_location: 'abstract',
          confidence_or_uncertainty: 'N/A',
          explanation: 'Cita inexistente.',
        },
      ],
    };

    const { sanitized, audit } = validateAndSanitizeSynthesis(
      rawModelOutput,
      eligible
    );

    expect(audit.removedInvalidStudyIds).toBe(2);
    expect(audit.droppedOrphanClaims).toBe(1);
    expect(audit.correctedSourceLocations).toBe(1);
    expect(audit.normalizedRelationships).toBe(1);

    expect(sanitized.claims).toHaveLength(1);
    const c1 = sanitized.claims[0];
    expect(c1.supporting_study_ids).toEqual(['pmid:100']);
    expect(c1.contradicting_study_ids).toEqual(['pmid:101']);
    expect(c1.source_location).toBe('abstract');
    expect(c1.evidence_relationship).toBe('contradictory');
  });

  it('lanza errores tipados claros cuando falta API key o no hay estudios con abstract', async () => {
    const prevGoogleKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    const prevGeminiKey = process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    await expect(
      generateClinicalSynthesis('Pregunta clínica', [
        makeStudy({ id: 'pmid:1' }),
      ])
    ).rejects.toBeInstanceOf(SynthesisConfigError);

    process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'dummy-key-for-unit-test';
    await expect(
      generateClinicalSynthesis('Pregunta clínica', [
        makeStudy({
          id: 'pmid:2',
          hasAbstract: false,
          abstract: null,
          consultationScope: 'metadata_only',
        }),
      ])
    ).rejects.toBeInstanceOf(InsufficientEvidenceError);

    if (prevGoogleKey !== undefined) {
      process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevGoogleKey;
    } else {
      delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    }
    if (prevGeminiKey !== undefined) {
      process.env.GEMINI_API_KEY = prevGeminiKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  });
});
