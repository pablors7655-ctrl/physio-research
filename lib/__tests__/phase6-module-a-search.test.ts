import { describe, expect, it, vi } from 'vitest';
import {
  buildStrategyFromTranslation,
  prepareClinicalSearchStrategy,
} from '@/lib/search/gemini-translator';
import {
  assessRetrievalQuality,
  buildControlledRepairStrategy,
  repairTranslatedConcepts,
  validateEnglishSearchTerms,
} from '@/lib/search/query-repair';
import {
  buildClinicalSearchStrategy,
  SEARCH_DISCLAIMER,
} from '@/lib/search/strategy';
import type { NormalizedStudy, SourceAuditEntry } from '@/lib/types';

function makeStudy(id: string, title: string, abstract: string): NormalizedStudy {
  return {
    id,
    title,
    authors: ['Test Author'],
    journal: 'Br J Sports Med',
    year: 2023,
    pmid: '123456',
    pmcid: null,
    doi: null,
    sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/123456/',
    pubmedUrl: 'https://pubmed.ncbi.nlm.nih.gov/123456/',
    europePmcUrl: null,
    doiUrl: null,
    sources: ['pubmed'],
    publicationTypes: ['Randomized Controlled Trial'],
    meshTerms: [],
    abstract,
    abstractSections: [{ text: abstract }],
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
    evaluation: {
      studyDesign: 'randomized_controlled_trial',
      studyDesignLabel: 'Ensayo clínico aleatorizado',
      classificationBasis: 'official_publication_type',
      matchedPublicationTypes: ['Randomized Controlled Trial'],
      criticalAppraisal: {
        rob2: {
          framework: 'RoB 2',
          targetDesignDescription: 'ECA',
          status: 'requires_full_text',
          applicableToDesign: true,
          overallRating: null,
          domains: [],
          note: 'Pendiente',
        },
        robinsI: {
          framework: 'ROBINS-I',
          targetDesignDescription: 'No aleatorizado',
          status: 'not_assessed',
          applicableToDesign: false,
          overallRating: null,
          domains: [],
          note: 'N/A',
        },
        amstar2: {
          framework: 'AMSTAR 2',
          targetDesignDescription: 'Revisión sistemática',
          status: 'not_assessed',
          applicableToDesign: false,
          overallRating: null,
          domains: [],
          note: 'N/A',
        },
        grade: {
          framework: 'GRADE',
          targetDesignDescription: 'Certeza',
          status: 'not_assessed',
          applicableToDesign: true,
          overallRating: null,
          domains: [],
          note: 'Pendiente',
        },
      },
    },
  };
}

describe('Fase 6 Módulo A — Query Repair y Validación Lingüística', () => {
  it('incluye OpenAlex en SEARCH_DISCLAIMER', () => {
    expect(SEARCH_DISCLAIMER).toContain('PubMed E-utilities');
    expect(SEARCH_DISCLAIMER).toContain('Europe PMC');
    expect(SEARCH_DISCLAIMER).toContain('OpenAlex');
  });

  it('detecta términos españoles no traducidos sin generar falsos positivos en inglés médico', () => {
    const dirty = validateEnglishSearchTerms(
      'exercise therapy pain superior descompresion subacromial',
      [
        {
          originalTerm: 'descompresion',
          englishTerm: 'descompresion',
          synonyms: ['descompresion'],
          role: 'general',
        },
        {
          originalTerm: 'subacromial',
          englishTerm: 'subacromial',
          synonyms: ['subacromial'],
          role: 'population',
        },
      ]
    );

    expect(dirty.hasSpanishLeakage).toBe(true);
    expect(dirty.isValidEnglishQuery).toBe(false);
    expect(dirty.flaggedSpanishTokens.map((t) => t.toLowerCase())).toContain(
      'descompresion'
    );

    const clean = validateEnglishSearchTerms(
      'Mulligan mobilization lateral epicondylalgia VISA-P ESWT',
      [
        {
          originalTerm: 'epicondilalgia lateral',
          englishTerm: 'lateral epicondylalgia',
          synonyms: ['tennis elbow'],
          role: 'population',
        },
        {
          originalTerm: 'Mulligan',
          englishTerm: 'Mulligan mobilization with movement',
          synonyms: ['MWM'],
          role: 'intervention',
        },
      ],
      'Efectividad de Mulligan con VISA-P y ESWT en epicondilalgia lateral'
    );

    expect(clean.hasSpanishLeakage).toBe(false);
    expect(clean.isValidEnglishQuery).toBe(true);
    expect(clean.preservedAcronymsOrProperNames).toEqual(
      expect.arrayContaining(['ESWT', 'VISA-P', 'MWM', 'Mulligan'])
    );
  });

  it('acepta cognados médicos válidos como cervicalgia y otros términos -algia/-itis/-osis/-oma sin falsos positivos en validateEnglishSearchTerms', () => {
    const result = validateEnglishSearchTerms(
      'chronic neck pain cervicalgia lumbalgia neuralgia tendinitis bursitis fasciitis arthritis radiculopathy tendinosis neuroma',
      [
        {
          originalTerm: 'cervicalgia crónica',
          englishTerm: 'chronic neck pain',
          meshTerm: 'Neck Pain',
          synonyms: ['chronic neck pain', 'cervicalgia', 'cervical pain'],
          role: 'population',
        },
        {
          originalTerm: 'radiculopatía',
          englishTerm: 'radiculopathy',
          synonyms: ['radiculopathy', 'neuralgia'],
          role: 'population',
        },
      ],
      'Educación terapéutica en cervicalgia crónica'
    );

    expect(result.hasSpanishLeakage).toBe(false);
    expect(result.isValidEnglishQuery).toBe(true);
    expect(result.flaggedSpanishTokens).toEqual([]);
    expect(result.warnings).toEqual([]);

    // Grafías exclusivamente españolas como artrosis o epicondilitis siguen detectándose
    const spanishOnly = validateEnglishSearchTerms(
      'knee artrosis epicondilitis',
      [
        {
          originalTerm: 'artrosis',
          englishTerm: 'artrosis',
          synonyms: ['artrosis'],
          role: 'population',
        },
      ]
    );
    expect(spanishOnly.hasSpanishLeakage).toBe(true);
    expect(spanishOnly.flaggedSpanishTokens).toContain('artrosis');
    expect(spanishOnly.flaggedSpanishTokens).toContain('epicondilitis');
  });

  it('repara Q05 incluso en fallback sin Gemini conservando población, intervención y comparador sin términos en español', async () => {
    const prevGoogle = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    const prevGemini = process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    const q05 =
      '¿Es superior el ejercicio terapéutico a la descompresión subacromial quirúrgica en el síndrome de dolor subacromial?';
    const strategy = await prepareClinicalSearchStrategy(q05, {
      studyTypes: [],
      openAccessOnly: false,
    });

    if (prevGoogle !== undefined) process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevGoogle;
    if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;

    expect(strategy.queryBuilderMode).toBe('lexicon_fallback');
    expect(strategy.translationFailureReason).toBeTruthy();
    expect(strategy.repairAudit?.translationStatus).toBe('lexicon_fallback_clean');
    expect(strategy.repairAudit?.linguisticValidation.hasSpanishLeakage).toBe(false);
    expect(strategy.englishQuery?.toLowerCase()).not.toContain('descompresion');
    expect(strategy.englishQuery?.toLowerCase()).not.toContain('superior');
    expect(strategy.pubmedQuery).toContain('"Shoulder Impingement Syndrome"[MeSH Terms]');
    expect(strategy.pubmedQuery).toContain('"Exercise Therapy"[MeSH Terms]');
    expect(strategy.pubmedQuery).toContain('"Decompression, Surgical"[MeSH Terms]');
    expect(strategy.europePmcQuery).toContain('subacromial pain syndrome');
    expect(strategy.europePmcQuery).toContain('subacromial decompression');
  });

  it('captura fallo real de red/modelo en Gemini y corrige erratas como infrespinoso -> infraspinatus', async () => {
    vi.resetModules();
    vi.doMock('ai', () => ({
      Output: { object: vi.fn(() => ({})) },
      generateText: vi.fn().mockRejectedValue(new Error('429 Quota exceeded test error')),
    }));

    const { prepareClinicalSearchStrategy: prepareWithMockedFailure } =
      await import('@/lib/search/gemini-translator');

    const prevKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'fake-test-key-for-mock';

    const strategy = await prepareWithMockedFailure('puncion seca en infrespinoso', {
      studyTypes: [],
      openAccessOnly: false,
    });

    if (prevKey !== undefined) process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevKey;
    else delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    vi.doUnmock('ai');
    vi.resetModules();

    expect(strategy.queryBuilderMode).toBe('lexicon_fallback');
    expect(strategy.translationFailureReason).toContain('429 Quota exceeded test error');
    expect(strategy.englishQuery).toContain('infraspinatus');
    expect(strategy.englishQuery).toContain('dry needling');
    expect(strategy.repairAudit?.linguisticValidation.hasSpanishLeakage).toBe(false);
  });

  it('repara una salida de Gemini si accidentalmente filtra términos en español', () => {
    const strategy = buildStrategyFromTranslation(
      'punción seca en infraespinoso',
      {
        corrected_original: 'punción seca en infraespinoso',
        detected_language: 'es',
        english_query: 'dry needling infrespinoso',
        pubmed_query: '("dry needling"[Title/Abstract]) AND ("infrespinoso"[Title/Abstract])',
        europe_pmc_query: '(TITLE:"dry needling") AND (TITLE:infrespinoso)',
        concepts: [
          {
            original_term: 'punción seca',
            english_term: 'dry needling',
            mesh_term: 'Dry Needling',
            synonyms: ['dry needling'],
            role: 'intervention',
          },
          {
            original_term: 'infrespinoso',
            english_term: 'infrespinoso',
            mesh_term: null,
            synonyms: ['infrespinoso'],
            role: 'population',
          },
        ],
      },
      { studyTypes: [], openAccessOnly: false },
      'gemini-test'
    );

    expect(strategy.repairAudit?.translationStatus).toBe('gemini_repaired');
    expect(strategy.repairAudit?.repaired).toBe(true);
    expect(strategy.englishQuery).toContain('infraspinatus');
    expect(strategy.pubmedQuery).toContain('"infraspinatus"[Title/Abstract]');
    expect(strategy.pubmedQuery).not.toContain('infrespinoso');
  });

  it('la reparación controlada nunca destruye la población/patología para convertir Q05 en búsqueda genérica', () => {
    const strategy = buildClinicalSearchStrategy(
      '¿Es superior el ejercicio terapéutico a la descompresión subacromial quirúrgica en el síndrome de dolor subacromial?',
      { studyTypes: [], openAccessOnly: false }
    );

    const repair = buildControlledRepairStrategy(
      strategy,
      { studyTypes: [], openAccessOnly: false },
      '0 hits en consulta booleana AND estricta',
      1
    );

    expect(repair.repairedConcepts.some((c) => c.role === 'population')).toBe(true);
    expect(repair.pubmedQuery).toContain('Shoulder Impingement Syndrome');
    expect(repair.pubmedQuery).toContain('Exercise Therapy');
    expect(repair.pubmedQuery).toContain('Decompression, Surgical');
    expect(repair.europePmcQuery).toContain('subacromial pain syndrome');
  });

  it('evalúa calidad post-recuperación detectando resultados genéricos irrelevantes en Top-5', () => {
    const strategy = buildClinicalSearchStrategy(
      '¿Es superior el ejercicio terapéutico a la descompresión subacromial quirúrgica en el síndrome de dolor subacromial?',
      { studyTypes: [], openAccessOnly: false }
    );

    const irrelevantStudies = [
      makeStudy('1', 'Exercise for low back pain', 'Chronic lumbar pain trial.'),
      makeStudy('2', 'Exercise for knee osteoarthritis', 'Knee osteoarthritis RCT.'),
      makeStudy('3', 'Exercise for temporomandibular disorders', 'TMD jaw pain.'),
    ];

    const audits: SourceAuditEntry[] = [
      {
        source: 'pubmed',
        sourceLabel: 'PubMed',
        status: 'success',
        queryExecuted: 'exercise therapy pain',
        totalFound: 31158,
        fetchedCount: 3,
        durationMs: 300,
      },
    ];

    const assessment = assessRetrievalQuality(irrelevantStudies, strategy, audits);
    expect(assessment.needsRepair).toBe(true);
    expect(assessment.top5RelevantRatio).toBe(0);
    expect(assessment.overBroadRisk).toBe(true);
  });

  it('repairTranslatedConcepts elimina relleno castellano no mapeado preservando acrónimos', () => {
    const { repairedConcepts, droppedSpanishTokens } = repairTranslatedConcepts(
      [
        {
          originalTerm: 'VISA-P',
          englishTerm: 'VISA-P',
          synonyms: ['VISA-P'],
          role: 'general',
        },
        {
          originalTerm: 'beneficios',
          englishTerm: 'beneficios',
          synonyms: ['beneficios'],
          role: 'general',
        },
      ],
      'beneficios en escala VISA-P'
    );

    expect(droppedSpanishTokens).toContain('beneficios');
    expect(repairedConcepts.some((c) => c.englishTerm === 'VISA-P')).toBe(true);
  });
});
