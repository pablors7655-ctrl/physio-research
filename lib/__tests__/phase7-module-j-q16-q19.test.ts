import { describe, expect, it } from 'vitest';
import { evaluateStudyMetadata } from '@/lib/evaluation';
import { buildStrategyFromTranslation } from '@/lib/search/gemini-translator';
import {
  assessRetrievalQuality,
  validateEnglishSearchTerms,
} from '@/lib/search/query-repair';
import { rankRetrievedStudies } from '@/lib/search/ranking';
import { buildClinicalSearchStrategy } from '@/lib/search/strategy';
import type { NormalizedStudy, SourceAuditEntry } from '@/lib/types';

function makeStudy(
  id: string,
  title: string,
  abstract: string,
  publicationTypes: string[] = ['Randomized Controlled Trial']
): NormalizedStudy {
  return {
    id,
    title,
    authors: ['Test Author'],
    journal: 'Br J Sports Med',
    year: 2024,
    pmid: id.startsWith('pmid:') ? id.slice(5) : null,
    pmcid: null,
    doi: null,
    sourceUrl: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
    pubmedUrl: null,
    europePmcUrl: null,
    doiUrl: null,
    sources: ['pubmed'],
    publicationTypes,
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
    evaluation: evaluateStudyMetadata({
      title,
      abstract,
      publicationTypes,
    }),
  };
}

describe('Fase 7 Módulo J — Especificidad MeSH, queries y ranking para Q16 y Q19 (sin regresión en Q05/cervicalgia)', () => {
  it('Q16: refina MeSH/sinónimos evitando "Exercise Therapy"[MeSH Terms] amplio y sin bloquear Europe PMC con outcome en AND', () => {
    const q16 =
      '¿Mejora la función física el ejercicio graduado en pacientes con dolor musculoesquelético crónico?';
    const fallback = buildClinicalSearchStrategy(q16, {
      studyTypes: [],
      openAccessOnly: false,
    });

    expect(fallback.meshTerms).toContain('Musculoskeletal Pain');
    expect(fallback.meshTerms).not.toContain('Exercise Therapy');
    expect(fallback.pubmedQuery).toContain('"graded exercise"[Title/Abstract]');
    expect(fallback.pubmedQuery).toContain('"graded activity"[Title/Abstract]');
    expect(fallback.pubmedQuery).not.toContain('"Exercise Therapy"[MeSH Terms]');
    expect(fallback.europePmcQuery).toContain('"graded activity"');
    expect(fallback.europePmcQuery).not.toContain('"physical function"');

    // Incluso si Gemini devuelve "Exercise Therapy"[MeSH Terms] o un outcome rígido en Europe PMC, se sanea
    const geminiSanitized = buildStrategyFromTranslation(
      q16,
      {
        corrected_original: q16,
        detected_language: 'es',
        english_query:
          'graded exercise therapy physical function chronic musculoskeletal pain',
        pubmed_query:
          '("Graded Exercise Therapy"[Title/Abstract] OR "Exercise Therapy"[MeSH Terms]) AND ("Chronic Pain"[MeSH Terms] OR "Musculoskeletal Pain"[Title/Abstract]) AND ("Physical Function"[Title/Abstract])',
        europe_pmc_query:
          '(TITLE:("graded exercise") OR ABSTRACT:("graded exercise")) AND (TITLE:("chronic musculoskeletal pain") OR ABSTRACT:("chronic musculoskeletal pain")) AND (TITLE:("physical function") OR ABSTRACT:("physical function"))',
        concepts: [
          {
            original_term: 'dolor musculoesquelético crónico',
            english_term: 'chronic musculoskeletal pain',
            mesh_term: 'Chronic Pain',
            synonyms: ['chronic musculoskeletal pain', 'musculoskeletal pain', 'chronic pain'],
            role: 'population',
          },
          {
            original_term: 'ejercicio graduado',
            english_term: 'graded exercise',
            mesh_term: 'Exercise Therapy',
            synonyms: ['graded exercise', 'graded activity', 'graded exposure'],
            role: 'intervention',
          },
          {
            original_term: 'función física',
            english_term: 'physical function',
            mesh_term: 'Recovery of Function',
            synonyms: ['physical function', 'functional outcome'],
            role: 'outcome',
          },
        ],
      },
      { studyTypes: [], openAccessOnly: false },
      'gemini-test'
    );

    expect(geminiSanitized.pubmedQuery).not.toContain('"Exercise Therapy"[MeSH Terms]');
    expect(geminiSanitized.pubmedQuery).toContain('"Musculoskeletal Pain"[MeSH Terms]');
    expect(geminiSanitized.europePmcQuery).toContain('"graded activity"');
    expect(geminiSanitized.europePmcQuery).not.toContain('"physical function"');
  });

  it('Q19: refina MeSH/sinónimos para inestabilidad crónica de tobillo y entrenamiento neuromuscular evitando ruido general de fútbol', () => {
    const q19 =
      '¿Previene nuevas lesiones el entrenamiento neuromuscular en la inestabilidad crónica de tobillo?';
    const fallback = buildClinicalSearchStrategy(q19, {
      studyTypes: [],
      openAccessOnly: false,
    });

    expect(fallback.meshTerms).toContain('Joint Instability');
    expect(fallback.meshTerms).not.toContain('Exercise Therapy');
    expect(fallback.meshTerms).not.toContain('Ankle Injuries');
    expect(fallback.pubmedQuery).toContain('"chronic ankle instability"[Title/Abstract]');
    expect(fallback.pubmedQuery).toContain('"functional ankle instability"[Title/Abstract]');
    expect(fallback.pubmedQuery).toContain('"proprioceptive training"[Title/Abstract]');
    expect(fallback.europePmcQuery).toContain('"ankle instability"');
    expect(fallback.europePmcQuery).toContain('"proprioceptive training"');
    expect(fallback.europePmcQuery).not.toContain('"injury prevention"');

    const geminiSanitized = buildStrategyFromTranslation(
      q19,
      {
        corrected_original: q19,
        detected_language: 'es',
        english_query: 'neuromuscular training ankle instability injury prevention',
        pubmed_query:
          '("Neuromuscular Training"[Title/Abstract] OR "Exercise Therapy"[MeSH Terms]) AND ("Ankle Joint"[MeSH Terms] OR "Ankle Injuries"[MeSH Terms] OR "Ankle Instability"[Title/Abstract])',
        europe_pmc_query:
          '(TITLE:("neuromuscular training") OR ABSTRACT:("neuromuscular training")) AND (TITLE:("ankle instability") OR ABSTRACT:("ankle instability")) AND (TITLE:("injury prevention") OR ABSTRACT:("injury prevention"))',
        concepts: [
          {
            original_term: 'inestabilidad crónica de tobillo',
            english_term: 'chronic ankle instability',
            mesh_term: 'Ankle Injuries',
            synonyms: ['chronic ankle instability', 'ankle instability', 'functional ankle instability'],
            role: 'population',
          },
          {
            original_term: 'entrenamiento neuromuscular',
            english_term: 'neuromuscular training',
            mesh_term: 'Exercise Therapy',
            synonyms: ['neuromuscular training', 'proprioceptive training', 'balance training'],
            role: 'intervention',
          },
          {
            original_term: 'prevención de nuevas lesiones',
            english_term: 'injury prevention',
            mesh_term: null,
            synonyms: ['injury prevention', 'recurrent injury'],
            role: 'outcome',
          },
        ],
      },
      { studyTypes: [], openAccessOnly: false },
      'gemini-test'
    );

    expect(geminiSanitized.pubmedQuery).not.toContain('"Exercise Therapy"[MeSH Terms]');
    expect(geminiSanitized.pubmedQuery).not.toContain('"Ankle Joint"[MeSH Terms]');
    expect(geminiSanitized.pubmedQuery).toContain('"Joint Instability"[MeSH Terms]');
    expect(geminiSanitized.europePmcQuery).not.toContain('"injury prevention"');
  });

  it('ranking y assessRetrievalQuality priorizan especificidad PICO real en Q16 y Q19 frente a ruido genérico', () => {
    const q16Strategy = buildClinicalSearchStrategy(
      '¿Mejora la función física el ejercicio graduado en pacientes con dolor musculoesquelético crónico?',
      { studyTypes: [], openAccessOnly: false }
    );

    const q16Noise1 = makeStudy(
      'pmid:1',
      'Does working alliance influence physical functioning in chronic musculoskeletal pain?',
      'Systematic review of therapeutic alliance in chronic musculoskeletal pain.',
      ['Systematic Review']
    );
    const q16Noise2 = makeStudy(
      'pmid:2',
      'Exercise therapy for chronic fatigue syndrome',
      'Systematic review of exercise therapy in chronic fatigue syndrome.',
      ['Systematic Review']
    );
    const q16Target = makeStudy(
      'pmid:3',
      'Graded activity and graded exposure for chronic musculoskeletal pain: randomized trial',
      'Patients with chronic musculoskeletal pain received graded exercise and graded activity improving physical function.',
      ['Randomized Controlled Trial']
    );

    const rankedQ16 = rankRetrievedStudies([q16Noise1, q16Noise2, q16Target], q16Strategy);
    expect(rankedQ16[0].id).toBe('pmid:3');

    const auditsZeroEpmc: SourceAuditEntry[] = [
      {
        source: 'pubmed',
        sourceLabel: 'PubMed',
        status: 'success',
        queryExecuted: q16Strategy.pubmedQuery,
        totalFound: 114,
        fetchedCount: 2,
        durationMs: 200,
      },
      {
        source: 'europe_pmc',
        sourceLabel: 'Europe PMC',
        status: 'success',
        queryExecuted: q16Strategy.europePmcQuery,
        totalFound: 0,
        fetchedCount: 0,
        durationMs: 200,
      },
    ];
    // Con solo los estudios de ruido en Top-5, no debe contar "exercise"/"chronic" como match de "graded exercise"
    const qualityNoiseOnly = assessRetrievalQuality(
      [q16Noise1, q16Noise2],
      q16Strategy,
      auditsZeroEpmc
    );
    expect(qualityNoiseOnly.needsRepair).toBe(true);
    expect(qualityNoiseOnly.top5RelevantRatio).toBe(0);

    // Q19 ranking: estudio específico de CAI + entrenamiento propioceptivo/neuromuscular por encima de prevención general de fútbol
    const q19Strategy = buildClinicalSearchStrategy(
      '¿Previene nuevas lesiones el entrenamiento neuromuscular en la inestabilidad crónica de tobillo?',
      { studyTypes: [], openAccessOnly: false }
    );
    const q19Soccer = makeStudy(
      'pmid:10',
      'FIFA 11+ injury prevention program in youth football players: systematic review',
      'Systematic review of football injury prevention programs in soccer players.',
      ['Systematic Review']
    );
    const q19Target = makeStudy(
      'pmid:11',
      'Neuromuscular and proprioceptive training for chronic ankle instability: randomized trial',
      'Balance and neuromuscular training reduced recurrent ankle sprain in patients with chronic ankle instability (CAI).',
      ['Randomized Controlled Trial']
    );

    const rankedQ19 = rankRetrievedStudies([q19Soccer, q19Target], q19Strategy);
    expect(rankedQ19[0].id).toBe('pmid:11');
  });

  it('no provoca regresiones en Q05 ni en la validación lingüística de cervicalgia', () => {
    const q05 =
      '¿Es superior el ejercicio terapéutico a la descompresión subacromial quirúrgica en el síndrome de dolor subacromial?';
    const q05Strategy = buildClinicalSearchStrategy(q05, {
      studyTypes: [],
      openAccessOnly: false,
    });

    expect(q05Strategy.meshTerms).toContain('Shoulder Impingement Syndrome');
    expect(q05Strategy.meshTerms).toContain('Exercise Therapy');
    expect(q05Strategy.meshTerms).toContain('Decompression, Surgical');
    expect(q05Strategy.pubmedQuery).toContain('"Exercise Therapy"[MeSH Terms]');

    const cervStrategy = buildClinicalSearchStrategy(
      '¿Qué evidencia existe sobre el fortalecimiento cervical en la cervicalgia crónica inespecífica?',
      { studyTypes: [], openAccessOnly: false }
    );
    expect(cervStrategy.meshTerms).toContain('Neck Pain');
    const validation = validateEnglishSearchTerms(
      cervStrategy.englishQuery ?? '',
      cervStrategy.concepts,
      cervStrategy.originalQuestion
    );
    expect(validation.hasSpanishLeakage).toBe(false);
    expect(validation.isValidEnglishQuery).toBe(true);
  });
});
