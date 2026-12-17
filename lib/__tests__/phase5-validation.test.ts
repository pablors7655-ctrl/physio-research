import { describe, expect, it } from 'vitest';
import { evaluateStudyMetadata } from '@/lib/evaluation';
import { deduplicateRecords } from '@/lib/search/deduplicate';
import { reconstructAbstractFromInvertedIndex } from '@/lib/search/openalex';
import { rankRetrievedStudies } from '@/lib/search/ranking';
import {
  selectEligibleStudiesForSynthesis,
  validateAndSanitizeSynthesis,
} from '@/lib/synthesis/guardrails';
import type { GeminiSynthesisOutput } from '@/lib/synthesis/schema';
import type {
  ClinicalSearchStrategy,
  NormalizedStudy,
  RawRetrievedRecord,
} from '@/lib/types';
import { PHASE5_BENCHMARK_QUESTIONS } from '@/lib/validation/benchmark-questions';
import { evaluateValidationCase } from '@/lib/validation/evaluator';

function makeNormalizedStudy(
  overrides: Partial<NormalizedStudy> & {
    id: string;
    title: string;
    publicationTypes: string[];
  }
): NormalizedStudy {
  const abstract =
    overrides.abstract === undefined
      ? 'Randomized controlled trial of dry needling in infraspinatus shoulder pain.'
      : overrides.abstract;
  const evaluation = evaluateStudyMetadata({
    title: overrides.title,
    abstract,
    publicationTypes: overrides.publicationTypes,
  });

  return {
    authors: ['A. Researcher'],
    journal: 'Physiotherapy',
    year: 2024,
    pmid: '111111',
    pmcid: null,
    doi: '10.1000/test',
    sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/111111/',
    pubmedUrl: 'https://pubmed.ncbi.nlm.nih.gov/111111/',
    europePmcUrl: null,
    doiUrl: 'https://doi.org/10.1000/test',
    openAlexUrl: null,
    citedByCount: null,
    sources: ['pubmed'],
    meshTerms: [],
    abstract,
    abstractSections: abstract ? [{ text: abstract }] : [],
    hasAbstract: Boolean(abstract),
    openAccess: {
      isOpenAccess: false,
      pmcOpenAccess: false,
      fullTextUrl: null,
      license: null,
    },
    availabilityStatus: abstract ? 'abstract_available' : 'metadata_only',
    availabilityLabel: abstract ? 'Abstract disponible' : 'Solo metadatos',
    consultationScope: abstract ? 'abstract_only' : 'metadata_only',
    evaluation,
    ...overrides,
  };
}

describe('Fase 5 — OpenAlex, deduplicación, ranking y rigor científico', () => {
  it('reconstruye determinísticamente abstract_inverted_index de OpenAlex', () => {
    const reconstructed = reconstructAbstractFromInvertedIndex({
      Exercise: [0],
      therapy: [1],
      reduced: [2],
      'pain.': [3],
    });
    expect(reconstructed).toBe('Exercise therapy reduced pain.');
    expect(reconstructAbstractFromInvertedIndex(null)).toBeNull();
  });

  it('deduplica registros de OpenAlex/PubMed/Europe PMC por PMCID y título+año+primer autor', () => {
    const rec1: RawRetrievedRecord = {
      source: 'pubmed',
      title: 'Dry needling of the infraspinatus muscle in chronic shoulder pain',
      authors: ['M. Garcia', 'J. Lopez'],
      journal: 'Phys Ther',
      year: 2023,
      pmid: null,
      pmcid: 'PMC987654',
      doi: null,
      sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/',
      publicationTypes: ['Randomized Controlled Trial'],
      meshTerms: [],
      abstract: 'Short abstract.',
      abstractSections: [{ text: 'Short abstract.' }],
      isOpenAccess: false,
      pmcOpenAccess: true,
      openAccessUrl: null,
      license: null,
    };

    const rec2SamePmcid: RawRetrievedRecord = {
      ...rec1,
      source: 'europe_pmc',
      pmcid: 'pmc987654',
      isOpenAccess: true,
      abstract: 'Longer complete abstract from Europe PMC.',
      abstractSections: [
        { label: 'RESULTS', text: 'Longer complete abstract from Europe PMC.' },
      ],
    };

    const rec3SameTitleYearAuthor: RawRetrievedRecord = {
      source: 'openalex',
      title: 'Dry needling of the infraspinatus muscle in chronic shoulder pain.',
      authors: ['Maria Garcia', 'Juan Lopez'],
      journal: 'Physical Therapy',
      year: 2023,
      pmid: null,
      pmcid: null,
      doi: null,
      sourceUrl: 'https://openalex.org/W123',
      openAlexUrl: 'https://openalex.org/W123',
      citedByCount: 18,
      publicationTypes: ['Journal Article'],
      meshTerms: [],
      abstract: null,
      abstractSections: [],
      isOpenAccess: true,
      pmcOpenAccess: false,
      openAccessUrl: 'https://example.org/oa.pdf',
      license: 'cc-by',
    };

    const { records, audit } = deduplicateRecords([
      rec1,
      rec2SamePmcid,
      rec3SameTitleYearAuthor,
    ]);

    expect(records).toHaveLength(1);
    expect(audit.matchedByPmcid).toBe(1);
    expect(audit.matchedByTitleYear).toBe(1);
    expect(records[0].sources).toEqual(['pubmed', 'europe_pmc', 'openalex']);
    expect(records[0].citedByCount).toBe(18);
  });

  it('ordena revisiones sistemáticas y ECAs por encima de reportes de caso y protocolos', () => {
    const strategy: ClinicalSearchStrategy = {
      originalQuestion: 'puncion seca en infraespinoso',
      englishQuery: 'dry needling infraspinatus',
      detectedLanguage: 'es',
      concepts: [
        {
          originalTerm: 'puncion seca',
          englishTerm: 'dry needling',
          synonyms: ['dry needling'],
          role: 'intervention',
        },
        {
          originalTerm: 'infraespinoso',
          englishTerm: 'infraspinatus',
          synonyms: ['infraspinatus'],
          role: 'population',
        },
      ],
      meshTerms: ['Dry Needling'],
      englishKeywords: ['dry needling', 'infraspinatus'],
      pubmedQuery: '',
      europePmcQuery: '',
      appliedFilters: { studyTypes: [], openAccessOnly: false },
      disclaimer: '',
    };

    const caseReport = makeNormalizedStudy({
      id: 'pmid:1',
      title: 'Dry needling of infraspinatus causing pneumothorax: a case report',
      publicationTypes: ['Case Reports'],
    });
    const protocol = makeNormalizedStudy({
      id: 'pmid:2',
      title: 'Study protocol for dry needling of infraspinatus pain',
      publicationTypes: ['Journal Article'],
      abstract: 'Study protocol for a randomized controlled trial.',
    });
    const rct = makeNormalizedStudy({
      id: 'pmid:3',
      title: 'Dry needling in infraspinatus trigger points: randomized controlled trial',
      publicationTypes: ['Randomized Controlled Trial'],
      sources: ['pubmed', 'openalex'],
    });

    const ranked = rankRetrievedStudies([caseReport, protocol, rct], strategy);
    expect(ranked[0].id).toBe('pmid:3');
    expect(ranked[1].id).toBe('pmid:1');
    expect(ranked[2].id).toBe('pmid:2');
  });

  it('excluye protocolos de la síntesis y degrada afirmaciones basadas solo en case_report a insufficient_evidence', () => {
    const protocol = makeNormalizedStudy({
      id: 'pmid:proto',
      title: 'Study protocol for eccentric training trial',
      publicationTypes: ['Journal Article'],
      abstract: 'This is a study protocol for a randomized controlled trial.',
    });
    const caseReport = makeNormalizedStudy({
      id: 'pmid:case',
      title: 'Dry needling case report',
      publicationTypes: ['Case Reports'],
      abstract: 'Single patient improved after dry needling.',
    });

    const { eligible, excludedProtocolsCount } =
      selectEligibleStudiesForSynthesis([protocol, caseReport]);

    expect(excludedProtocolsCount).toBe(1);
    expect(eligible).toHaveLength(1);
    expect(eligible[0].study.id).toBe('pmid:case');

    const output: GeminiSynthesisOutput = {
      clinical_synthesis: {
        what_we_know: 'Solo existe un reporte de caso [1].',
        what_we_do_not_know: 'Faltan ensayos clínicos.',
        contradictory_results: 'Sin comparadores.',
        statistical_vs_clinical_relevance: 'No aplicable en caso único.',
      },
      claims: [
        {
          claim_id: 'C1',
          claim_text: 'El paciente mejoró tras punción seca.',
          supporting_study_ids: ['pmid:case'],
          contradicting_study_ids: [],
          evidence_relationship: 'direct_support',
          source_location: 'abstract',
          confidence_or_uncertainty: 'Reporte de caso único.',
          explanation: 'Reportado en [1].',
        },
      ],
    };

    const { sanitized, audit } = validateAndSanitizeSynthesis(output, eligible);
    expect(sanitized.claims[0].evidence_relationship).toBe(
      'insufficient_evidence'
    );
    expect(audit.normalizedRelationships).toBe(1);
  });

  it('separa explícitamente comprobaciones automáticas de la revisión clínica humana y cubre 20 preguntas en 10 áreas', () => {
    expect(PHASE5_BENCHMARK_QUESTIONS).toHaveLength(20);
    const areas = new Set(PHASE5_BENCHMARK_QUESTIONS.map((q) => q.area));
    expect(areas.size).toBe(10);

    const study = makeNormalizedStudy({
      id: 'pmid:10',
      title: 'Motor control exercise for chronic low back pain: systematic review',
      publicationTypes: ['Systematic Review'],
    });

    const report = evaluateValidationCase(
      PHASE5_BENCHMARK_QUESTIONS[0],
      {
        strategy: {
          originalQuestion: PHASE5_BENCHMARK_QUESTIONS[0].question,
          englishQuery: 'motor control exercise chronic low back pain',
          detectedLanguage: 'es',
          concepts: [],
          meshTerms: ['Low Back Pain'],
          englishKeywords: ['motor control', 'low back pain'],
          pubmedQuery: '"Low Back Pain"[MeSH Terms]',
          europePmcQuery: 'TITLE:("low back pain")',
          openAlexQuery: 'motor control exercise low back pain',
          appliedFilters: { studyTypes: [], openAccessOnly: false },
          disclaimer: 'Exploratoria.',
        },
        audit: {
          executedAt: '2026-12-17T12:00:00.000Z',
          sources: [
            {
              source: 'pubmed',
              sourceLabel: 'PubMed',
              status: 'success',
              queryExecuted: '"Low Back Pain"[MeSH Terms]',
              totalFound: 10,
              fetchedCount: 1,
              durationMs: 200,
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
        studies: [study],
      },
      null,
      'No ejecutada en unit test'
    );

    expect(report.automatedChecks.disclaimer).toContain(
      'NO constituyen una validación clínica definitiva'
    );
    expect(report.humanClinicalReview).toHaveLength(6);
    expect(
      report.humanClinicalReview.every(
        (c) => c.status === 'pending_human_review' && c.reviewerScore1to5 === null
      )
    ).toBe(true);
  });
});
