import { beforeEach, describe, expect, it } from 'vitest';
import { POST as fullTextPost } from '@/app/api/studies/fulltext/route';
import { POST as synthesizePost } from '@/app/api/synthesize/route';
import { evaluateStudyMetadata } from '@/lib/evaluation';
import {
  attachFullTextToServerSearch,
  clearServerSearchStoreForTest,
  getServerSearchSession,
  saveServerSearchSession,
} from '@/lib/search/session-store';
import {
  checkRateLimit,
  resetRateLimitsForTest,
} from '@/lib/security/rate-limit';
import {
  selectEligibleStudiesForSynthesis,
  validateAndSanitizeSynthesis,
} from '@/lib/synthesis/guardrails';
import { buildSynthesisUserPrompt } from '@/lib/synthesis/prompt';
import type { GeminiSynthesisOutput } from '@/lib/synthesis/schema';
import type { NormalizedStudy, SearchResponsePayload } from '@/lib/types';

function makeStudy(
  overrides: Partial<NormalizedStudy> & { id: string }
): NormalizedStudy {
  return {
    title: `Study ${overrides.id}`,
    authors: ['A. Author'],
    journal: 'Phys Ther',
    year: 2024,
    pmid: '12345678',
    pmcid: 'PMC123456',
    doi: '10.1000/real-doi-1',
    sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/12345678/',
    pubmedUrl: 'https://pubmed.ncbi.nlm.nih.gov/12345678/',
    europePmcUrl: 'https://europepmc.org/article/MED/12345678',
    doiUrl: 'https://doi.org/10.1000/real-doi-1',
    sources: ['pubmed', 'europe_pmc'],
    publicationTypes: ['Randomized Controlled Trial'],
    meshTerms: ['Exercise Therapy'],
    abstract: 'Real retrieved abstract about eccentric exercise.',
    abstractSections: [
      { text: 'Real retrieved abstract about eccentric exercise.' },
    ],
    hasAbstract: true,
    openAccess: {
      isOpenAccess: true,
      pmcOpenAccess: true,
      fullTextUrl: 'https://europepmc.org/article/PMC/PMC123456',
      license: 'cc by',
    },
    availabilityStatus: 'open_access_full_text',
    availabilityLabel: 'Texto completo Open Access',
    consultationScope: 'abstract_only',
    evaluation: evaluateStudyMetadata({
      title: overrides.title ?? `Study ${overrides.id}`,
      abstract: 'Real retrieved abstract about eccentric exercise.',
      publicationTypes: ['Randomized Controlled Trial'],
    }),
    ...overrides,
  };
}

function makeSearchPayload(studies: NormalizedStudy[]): SearchResponsePayload {
  return {
    strategy: {
      originalQuestion: 'ejercicio excentrico tendinopatia',
      correctedOriginal: 'ejercicio excéntrico tendinopatía',
      englishQuery: 'eccentric exercise tendinopathy',
      queryBuilderMode: 'lexicon_fallback',
      detectedLanguage: 'es',
      concepts: [],
      meshTerms: ['Exercise Therapy'],
      englishKeywords: ['eccentric exercise'],
      pubmedQuery: '"Exercise Therapy"[MeSH Terms]',
      europePmcQuery: '"eccentric exercise"',
      appliedFilters: { studyTypes: [], openAccessOnly: false },
      disclaimer: 'Búsqueda exploratoria asistida.',
    },
    audit: {
      executedAt: '2026-12-17T12:00:00.000Z',
      sources: [],
      deduplication: {
        rawTotal: studies.length,
        deduplicatedTotal: studies.length,
        duplicatesRemoved: 0,
        matchedByDoi: 0,
        matchedByPmid: 0,
      },
    },
    studies,
  };
}

describe('Seguridad, integridad de evidencia y validación científica', () => {
  beforeEach(() => {
    clearServerSearchStoreForTest();
    resetRateLimitsForTest();
  });

  it('rechaza en /api/synthesize estudios o abstracts arbitrarios enviados por el cliente', async () => {
    const req = new Request('http://localhost/api/synthesize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'pregunta manipulada',
        studies: [
          makeStudy({
            id: 'pmid:99999999',
            abstract: 'Abstract falso inyectado desde el navegador.',
          }),
        ],
      }),
    });

    const res = await synthesizePost(req);
    expect(res.status).toBe(400);
  });

  it('rechaza en /api/synthesize un searchId inexistente o studyIds ajenos a la búsqueda del servidor', async () => {
    const unknownRes = await synthesizePost(
      new Request('http://localhost/api/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: '11111111-1111-4111-8111-111111111111',
        }),
      })
    );
    expect(unknownRes.status).toBe(404);

    const searchId = saveServerSearchSession(
      makeSearchPayload([makeStudy({ id: 'pmid:12345678' })])
    );

    const tamperedIdsRes = await synthesizePost(
      new Request('http://localhost/api/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId,
          studyIds: ['pmid:12345678', 'pmid:estudio-inventado'],
        }),
      })
    );
    expect(tamperedIdsRes.status).toBe(400);
    const json = (await tamperedIdsRes.json()) as { code?: string };
    expect(json.code).toBe('INVALID_STUDY_IDS');
  });

  it('impide marcar consultationScope como full_text_open sin texto completo recuperado en el servidor', () => {
    const forgedStudy = makeStudy({
      id: 'pmid:12345678',
      consultationScope: 'full_text_open', // intento de declarar texto completo sin haberlo descargado
    });

    const searchId = saveServerSearchSession(makeSearchPayload([forgedStudy]));
    const stored = getServerSearchSession(searchId);

    expect(stored?.searchResult.studies[0].consultationScope).toBe(
      'abstract_only'
    );

    const { eligible } = selectEligibleStudiesForSynthesis([forgedStudy], {});
    expect(eligible[0].consultationScope).toBe('abstract_only');

    // Solo al adjuntar secciones reales en el almacén servidor pasa a full_text_open
    const upgraded = attachFullTextToServerSearch(searchId, 'pmid:12345678', [
      { heading: 'Results', text: 'Detailed full-text result data.' },
    ]);
    expect(upgraded?.consultationScope).toBe('full_text_open');

    const storedAfter = getServerSearchSession(searchId);
    const eligibleWithFullText = selectEligibleStudiesForSynthesis(
      storedAfter!.searchResult.studies,
      storedAfter!.fullTextByStudyId
    );
    expect(eligibleWithFullText.eligible[0].consultationScope).toBe(
      'full_text_open'
    );
    const prompt = buildSynthesisUserPrompt(
      'Pregunta clínica',
      eligibleWithFullText.eligible
    );
    expect(prompt).toContain('texto_completo_abierto_extracto:');
    expect(prompt).toContain('Detailed full-text result data.');
  });

  it('rechaza en /api/studies/fulltext estudios fuera de la búsqueda del servidor', async () => {
    const searchId = saveServerSearchSession(
      makeSearchPayload([makeStudy({ id: 'pmid:12345678' })])
    );

    const res = await fullTextPost(
      new Request('http://localhost/api/studies/fulltext', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId,
          studyId: 'pmid:ajeno',
        }),
      })
    );
    expect(res.status).toBe(404);
  });

  it('neutraliza DOIs, PMIDs, citas [N] fuera de rango y referencias a estudios metadata_only', () => {
    const realAbstractStudy = makeStudy({
      id: 'pmid:12345678',
      pmid: '12345678',
      doi: '10.1000/real-doi-1',
      consultationScope: 'abstract_only',
    });
    const metadataOnlyStudy = makeStudy({
      id: 'pmid:88888888',
      pmid: '88888888',
      doi: '10.1000/meta-only',
      hasAbstract: false,
      abstract: null,
      abstractSections: [],
      availabilityStatus: 'metadata_only',
      availabilityLabel: 'Solo metadatos',
      consultationScope: 'metadata_only',
    });

    const { eligible, excludedMetadataOnlyCount } =
      selectEligibleStudiesForSynthesis([realAbstractStudy, metadataOnlyStudy]);

    expect(excludedMetadataOnlyCount).toBe(1);
    expect(eligible).toHaveLength(1);

    const manipulatedOutput: GeminiSynthesisOutput = {
      clinical_synthesis: {
        what_we_know:
          'Consenso en [1] y supuesto estudio [99] con PMID: 99999999 y DOI 10.9999/falso.',
        what_we_do_not_know: 'Faltan datos a largo plazo.',
        contradictory_results: 'El estudio [1] muestra mejoría.',
        statistical_vs_clinical_relevance: 'Sin MCID en el abstract.',
      },
      claims: [
        {
          claim_id: 'C1',
          claim_text:
            'El estudio con DOI 10.1000/real-doi-1 muestra mejoría y cita errónea 10.9999/inventado.',
          supporting_study_ids: ['pmid:12345678', 'pmid:88888888'], // pmid:88888888 es metadata_only -> debe eliminarse
          contradicting_study_ids: [],
          evidence_relationship: 'direct_support',
          source_location: 'full_text', // debe corregirse a 'abstract'
          confidence_or_uncertainty: 'Limitado a abstract.',
          explanation: 'Basado en PMID: 12345678 y PMID: 55555555.',
        },
        {
          claim_id: 'C2',
          claim_text: 'Afirmación que solo cita el estudio metadata_only.',
          supporting_study_ids: ['pmid:88888888'],
          contradicting_study_ids: [],
          evidence_relationship: 'direct_support',
          source_location: 'abstract',
          confidence_or_uncertainty: 'Sin soporte.',
          explanation: 'Referencia inválida.',
        },
      ],
    };

    const { sanitized, audit } = validateAndSanitizeSynthesis(
      manipulatedOutput,
      eligible
    );

    expect(audit.removedInvalidStudyIds).toBe(2);
    expect(audit.droppedOrphanClaims).toBe(1);
    expect(audit.correctedSourceLocations).toBe(1);
    expect(audit.removedOutOfRangeCitations).toBe(1);
    expect(audit.removedFabricatedIdentifiers).toBe(4); // 2 DOIs falsos + 2 PMIDs falsos

    expect(sanitized.clinical_synthesis.what_we_know).toContain('[1]');
    expect(sanitized.clinical_synthesis.what_we_know).not.toContain('[99]');
    expect(sanitized.clinical_synthesis.what_we_know).not.toContain(
      '10.9999/falso'
    );
    expect(sanitized.clinical_synthesis.what_we_know).not.toContain('99999999');

    expect(sanitized.claims).toHaveLength(1);
    expect(sanitized.claims[0].supporting_study_ids).toEqual(['pmid:12345678']);
    expect(sanitized.claims[0].source_location).toBe('abstract');
    expect(sanitized.claims[0].claim_text).toContain('10.1000/real-doi-1');
    expect(sanitized.claims[0].claim_text).not.toContain('10.9999/inventado');
  });

  it('aplica limitación de peticiones (rate limit) para proteger las APIs', () => {
    const key = 'synthesize:127.0.0.1';
    expect(checkRateLimit(key, 2, 60_000, 1000).allowed).toBe(true);
    expect(checkRateLimit(key, 2, 60_000, 2000).allowed).toBe(true);
    const blocked = checkRateLimit(key, 2, 60_000, 3000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });
});
