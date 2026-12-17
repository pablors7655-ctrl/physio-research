import { describe, expect, it } from 'vitest';
import { evaluateStudyMetadata } from '@/lib/evaluation';
import {
  extractClinicalSheet,
  NOT_SPECIFIED_LABEL,
} from '@/lib/retrieval/clinical-sheet';
import type { FullTextSection, NormalizedStudy } from '@/lib/types';

function makeStudy(
  overrides: Partial<NormalizedStudy> = {}
): NormalizedStudy {
  const evaluation = evaluateStudyMetadata({
    title: overrides.title ?? 'Randomized trial of eccentric exercise vs shockwave',
    abstract: overrides.abstract ?? null,
    publicationTypes: overrides.publicationTypes ?? ['Randomized Controlled Trial'],
  });

  return {
    id: 'pmid:555',
    title: 'Randomized trial of eccentric exercise vs shockwave',
    authors: ['J. Doe', 'A. Smith'],
    journal: 'J Orthop Sports Phys Ther',
    year: 2024,
    pmid: '555',
    pmcid: 'PMC555',
    doi: '10.1000/jospt.2024',
    sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/555/',
    pubmedUrl: 'https://pubmed.ncbi.nlm.nih.gov/555/',
    europePmcUrl: null,
    doiUrl: 'https://doi.org/10.1000/jospt.2024',
    sources: ['pubmed'],
    publicationTypes: ['Randomized Controlled Trial'],
    meshTerms: ['Tendinopathy'],
    abstract: null,
    abstractSections: [],
    hasAbstract: false,
    openAccess: {
      isOpenAccess: true,
      pmcOpenAccess: true,
      fullTextUrl: 'https://europepmc.org/article/PMC/PMC555',
      license: 'cc by',
    },
    availabilityStatus: 'metadata_only',
    availabilityLabel: 'Solo metadatos',
    consultationScope: 'metadata_only',
    evaluation,
    ...overrides,
  };
}

describe('/lib/evaluation Phase 3 frameworks', () => {
  it('prepara dominios de RoB 2, ROBINS-I, AMSTAR 2 y GRADE sin puntuaciones simuladas', () => {
    const rctEval = evaluateStudyMetadata({
      title: 'Eccentric training trial',
      abstract: 'Methods and results',
      publicationTypes: ['Randomized Controlled Trial'],
    });

    expect(rctEval.criticalAppraisal.rob2.applicableToDesign).toBe(true);
    expect(rctEval.criticalAppraisal.rob2.overallRating).toBeNull();
    expect(rctEval.criticalAppraisal.rob2.domains).toHaveLength(5);
    expect(
      rctEval.criticalAppraisal.rob2.domains.every(
        (d) => d.judgment === 'not_assessed' && d.rationale === null
      )
    ).toBe(true);

    expect(rctEval.criticalAppraisal.amstar2.applicableToDesign).toBe(false);
    expect(rctEval.criticalAppraisal.grade.applicableToDesign).toBe(true);
    expect(rctEval.criticalAppraisal.grade.domains).toHaveLength(5);

    const srEval = evaluateStudyMetadata({
      title: 'Systematic review of dry needling',
      abstract: null,
      publicationTypes: ['Systematic Review'],
    });
    expect(srEval.criticalAppraisal.amstar2.applicableToDesign).toBe(true);
    expect(srEval.criticalAppraisal.amstar2.domains).toHaveLength(7);
    expect(srEval.criticalAppraisal.amstar2.overallRating).toBeNull();
  });
});

describe('extractClinicalSheet', () => {
  it('marca todos los campos como "No especificado en el texto consultado" cuando solo hay metadatos', () => {
    const study = makeStudy({
      hasAbstract: false,
      consultationScope: 'metadata_only',
    });

    const sheet = extractClinicalSheet(study);
    expect(sheet.analyzedScope).toBe('Metadatos');
    expect(sheet.sampleCharacteristics.specified).toBe(false);
    expect(sheet.sampleCharacteristics.value).toBe(NOT_SPECIFIED_LABEL);
    expect(sheet.intervention.value).toBe(NOT_SPECIFIED_LABEL);
    expect(sheet.comparator.value).toBe(NOT_SPECIFIED_LABEL);
    expect(sheet.mainResults.value).toBe(NOT_SPECIFIED_LABEL);
    expect(sheet.reportedLimitations.value).toBe(NOT_SPECIFIED_LABEL);
  });

  it('extrae únicamente lo presente en el abstract y señala lo ausente sin inventar', () => {
    const study = makeStudy({
      hasAbstract: true,
      consultationScope: 'abstract_only',
      abstract:
        'Sixty patients with patellar tendinopathy were randomized. Participants received 12 weeks of eccentric exercise protocol versus sham ultrasound control group. Pain improved significantly (p = 0.02).',
      abstractSections: [
        {
          label: 'METHODS',
          text: 'Sixty patients with patellar tendinopathy (n = 60) were enrolled. Participants received a 12-week eccentric exercise protocol compared with a sham control group.',
        },
        {
          label: 'RESULTS',
          text: 'Pain intensity improved significantly at 12 weeks (p = 0.02, 95% CI 1.2 to 3.4).',
        },
      ],
    });

    const sheet = extractClinicalSheet(study);
    expect(sheet.analyzedScope).toBe('Abstract');
    expect(sheet.sampleCharacteristics.specified).toBe(true);
    expect(sheet.sampleCharacteristics.value).toContain('n = 60');
    expect(sheet.intervention.specified).toBe(true);
    expect(sheet.intervention.value).toContain('eccentric exercise');
    expect(sheet.comparator.specified).toBe(true);
    expect(sheet.comparator.value).toContain('sham control group');
    expect(sheet.mainResults.specified).toBe(true);
    expect(sheet.mainResults.value).toContain('p = 0.02');
    // Limitaciones no aparecían en el abstract -> no se inventan
    expect(sheet.reportedLimitations.specified).toBe(false);
    expect(sheet.reportedLimitations.value).toBe(NOT_SPECIFIED_LABEL);
  });

  it('prioriza secciones de texto completo abierto cuando consultationScope es full_text_open', () => {
    const study = makeStudy({
      hasAbstract: true,
      consultationScope: 'full_text_open',
      abstract: 'Brief summary.',
      abstractSections: [{ text: 'Brief summary.' }],
    });

    const fullText: FullTextSection[] = [
      {
        heading: 'Methods',
        text: 'We recruited 48 adults diagnosed with chronic low back pain (n = 48). The intervention group performed motor control exercise twice weekly versus usual care.',
      },
      {
        heading: 'Limitations',
        text: 'Main limitations include short follow-up duration and small sample size.',
      },
    ];

    const sheet = extractClinicalSheet(study, fullText);
    expect(sheet.analyzedScope).toBe('Texto completo');
    expect(sheet.reportedLimitations.specified).toBe(true);
    expect(sheet.reportedLimitations.extractedFrom).toBe('full_text');
    expect(sheet.reportedLimitations.value).toContain('short follow-up');
  });
});
