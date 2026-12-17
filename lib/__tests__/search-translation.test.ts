import { describe, expect, it } from 'vitest';
import {
  buildStrategyFromTranslation,
  prepareClinicalSearchStrategy,
} from '@/lib/search/gemini-translator';
import { buildRelaxedEnglishTerms } from '@/lib/search/strategy';

describe('Normalización clínica y fallback en /lib/search', () => {
  it('construye la estrategia desde la traducción estructurada y aplica los filtros activos', () => {
    const strategy = buildStrategyFromTranslation(
      'puncion seca en infrespinoso',
      {
        corrected_original: 'punción seca en infraespinoso',
        detected_language: 'es',
        english_query: 'dry needling infraspinatus rotator cuff',
        pubmed_query:
          '("dry needling"[Title/Abstract] OR "Dry Needling"[MeSH Terms]) AND ("infraspinatus"[Title/Abstract] OR "rotator cuff"[Title/Abstract])',
        europe_pmc_query:
          '("dry needling") AND (infraspinatus OR "rotator cuff")',
        concepts: [
          {
            original_term: 'puncion seca',
            english_term: 'dry needling',
            mesh_term: 'Dry Needling',
            synonyms: ['dry needling', 'trigger point dry needling'],
            role: 'intervention',
          },
          {
            original_term: 'infrespinoso',
            english_term: 'infraspinatus',
            mesh_term: null,
            synonyms: ['infraspinatus', 'rotator cuff'],
            role: 'population',
          },
        ],
      },
      {
        studyTypes: ['clinical_trial'],
        yearFrom: 2021,
        yearTo: 2026,
        openAccessOnly: true,
      }
    );

    expect(strategy.queryBuilderMode).toBe('gemini_clinical_translator');
    expect(strategy.correctedOriginal).toBe('punción seca en infraespinoso');
    expect(strategy.englishQuery).toBe('dry needling infraspinatus rotator cuff');
    expect(strategy.pubmedQuery).toContain('"Dry Needling"[MeSH Terms]');
    expect(strategy.pubmedQuery).toContain(
      '"Randomized Controlled Trial"[Publication Type]'
    );
    expect(strategy.pubmedQuery).toContain('"free full text"[Filter]');
    expect(strategy.europePmcQuery).toContain('OPEN_ACCESS:y');
    expect(strategy.europePmcQuery).toContain('PUB_YEAR:[2021 TO 2026]');
  });

  it('cae al diccionario clínico local cuando falta la clave de Gemini', async () => {
    const prevGoogle = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    const prevGemini = process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    const strategy = await prepareClinicalSearchStrategy(
      'puncion seca en dolor lumbar',
      {
        studyTypes: [],
        openAccessOnly: false,
      }
    );

    expect(strategy.queryBuilderMode).toBe('lexicon_fallback');
    expect(strategy.meshTerms).toContain('Dry Needling');
    expect(strategy.meshTerms).toContain('Low Back Pain');

    if (prevGoogle !== undefined) {
      process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevGoogle;
    } else {
      delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    }
    if (prevGemini !== undefined) {
      process.env.GEMINI_API_KEY = prevGemini;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  });

  it('limpia comillas y etiquetas de campo al generar la consulta relajada', () => {
    const relaxed = buildRelaxedEnglishTerms(
      '("dry needling"[Title/Abstract] OR "Dry Needling"[MeSH Terms]) AND "infraspinatus"[Title/Abstract]'
    );

    expect(relaxed).toBe('dry needling infraspinatus');
  });
});
