import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateStudyMetadata } from '@/lib/evaluation';
import {
  extractClinicalSheet,
  NOT_SPECIFIED_LABEL,
} from '@/lib/retrieval/clinical-sheet';
import {
  clearFullTextCacheForTest,
  enrichTopStudiesWithOpenAccessFullText,
  fetchVerifiedEuropePmcFullText,
  getFullTextCacheStats,
  parseJatsFullTextXml,
  selectRelevantFullTextForSynthesis,
  verifyJatsDocumentIdentity,
} from '@/lib/retrieval';
import {
  selectEligibleStudiesForSynthesis,
} from '@/lib/synthesis/guardrails';
import { buildSynthesisUserPrompt } from '@/lib/synthesis/prompt';
import {
  attachFullTextToServerSearch,
  clearServerSearchStoreForTest,
  getServerSearchSession,
  saveServerSearchSession,
} from '@/lib/search/session-store';
import type { NormalizedStudy } from '@/lib/types';

function makeStudy(overrides: Partial<NormalizedStudy> = {}): NormalizedStudy {
  const title =
    overrides.title ??
    'Eccentric exercise versus shockwave therapy for patellar tendinopathy: a randomized controlled trial';
  return {
    id: 'pmid:777888',
    title,
    authors: ['M. Researcher'],
    journal: 'Br J Sports Med',
    year: 2024,
    pmid: '777888',
    pmcid: 'PMC777888',
    doi: '10.1136/bjsm-2024-777888',
    sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/777888/',
    pubmedUrl: 'https://pubmed.ncbi.nlm.nih.gov/777888/',
    europePmcUrl: 'https://europepmc.org/article/MED/777888',
    doiUrl: 'https://doi.org/10.1136/bjsm-2024-777888',
    sources: ['pubmed', 'europe_pmc'],
    publicationTypes: ['Randomized Controlled Trial'],
    meshTerms: ['Tendinopathy'],
    abstract: 'Brief summary of eccentric exercise.',
    abstractSections: [{ text: 'Brief summary of eccentric exercise.' }],
    hasAbstract: true,
    openAccess: {
      isOpenAccess: true,
      pmcOpenAccess: true,
      fullTextUrl: 'https://europepmc.org/article/PMC/PMC777888',
      license: 'cc by',
    },
    availabilityStatus: 'open_access_full_text',
    availabilityLabel: 'Texto completo Open Access',
    consultationScope: 'abstract_only',
    evaluation: evaluateStudyMetadata({
      title,
      abstract: 'Brief summary of eccentric exercise.',
      publicationTypes: ['Randomized Controlled Trial'],
    }),
    ...overrides,
  };
}

const SAMPLE_COMPLETE_JATS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<article>
  <front>
    <article-meta>
      <article-id pub-id-type="pmid">777888</article-id>
      <article-id pub-id-type="pmc">PMC777888</article-id>
      <article-id pub-id-type="doi">10.1136/bjsm-2024-777888</article-id>
      <title-group>
        <article-title>Eccentric exercise versus shockwave therapy for patellar tendinopathy: a randomized controlled trial</article-title>
      </title-group>
    </article-meta>
  </front>
  <body>
    <sec>
      <title>Introduction</title>
      <p>The aim of this randomized controlled trial was to compare eccentric exercise versus extracorporeal shockwave therapy in athletes with patellar tendinopathy.</p>
    </sec>
    <sec>
      <title>Methods</title>
      <p>A parallel-group randomized controlled trial was conducted. Sixty-four adults (n = 64, mean age 27 years) were recruited. Inclusion criteria were localized patellar tendon pain for at least 3 months and VISA-P score below 80. Participants in the intervention group received 12 weeks of heavy eccentric decline squat exercise. The control group received sham shockwave comparator sessions. Primary outcome measures were VISA-P and VAS pain assessed at 12-week and 6-month follow-up.</p>
    </sec>
    <sec>
      <title>Results</title>
      <p>At 6-month follow-up, eccentric exercise significantly improved VISA-P compared with control (mean difference 14.2 points, effect size SMD = 0.68, 95% CI 6.1 to 22.3, p = 0.002). Mild delayed-onset muscle soreness was the only reported adverse event, with no serious adverse events observed.</p>
      <table-wrap>
        <label>Table 1</label>
        <caption><p>VISA-P outcomes at 6 months</p></caption>
        <table>
          <thead><tr><th>Outcome</th><th>MD</th><th>95% CI</th></tr></thead>
          <tbody><tr><td>VISA-P</td><td>14.2</td><td>6.1 to 22.3</td></tr></tbody>
        </table>
      </table-wrap>
    </sec>
    <sec>
      <title>Limitations</title>
      <p>Main limitations include single-center recruitment and lack of participant blinding.</p>
    </sec>
    <sec>
      <title>Conclusions</title>
      <p>In conclusion, eccentric exercise produces clinically relevant improvements in patellar tendinopathy over 6 months.</p>
    </sec>
  </body>
</article>`;

afterEach(() => {
  vi.restoreAllMocks();
  clearServerSearchStoreForTest();
  clearFullTextCacheForTest();
});

describe('Fase 6 Módulo B — Texto completo Open Access, identidad JATS y ficha clínica', () => {
  it('parsea secciones y tablas <table-wrap> de JATS XML y verifica identidad documental exacta', () => {
    const parsed = parseJatsFullTextXml(SAMPLE_COMPLETE_JATS_XML);
    expect(parsed.pmcid).toBe('PMC777888');
    expect(parsed.pmid).toBe('777888');
    expect(parsed.doi).toBe('10.1136/bjsm-2024-777888');
    expect(parsed.sections.some((s) => s.kind === 'table' && s.text.includes('14.2'))).toBe(true);

    const study = makeStudy();
    const ok = verifyJatsDocumentIdentity(study, parsed, 'PMC777888');
    expect(ok.identityVerified).toBe(true);
    expect(ok.titleSimilarity).toBeGreaterThan(0.8);

    const wrongPmid = verifyJatsDocumentIdentity(
      makeStudy({ pmid: '999999' }),
      parsed,
      'PMC777888'
    );
    expect(wrongPmid.identityVerified).toBe(false);
    expect(wrongPmid.failureReason).toContain('PMID');

    const wrongTitle = verifyJatsDocumentIdentity(
      makeStudy({
        pmid: null,
        doi: null,
        title: 'Completely unrelated lumbar spine surgery retrospective cohort',
      }),
      { ...parsed, pmid: null, doi: null },
      'PMC777888'
    );
    expect(wrongTitle.identityVerified).toBe(false);
    expect(wrongTitle.failureReason).toContain('título');
  });

  it('resuelve legalmente el PMCID desde Europe PMC REST (isOpenAccess=Y) y diferencia full_text_open vs not_accessible vs retrieval_failed', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/search?query=EXT_ID%3A777888')) {
        return new Response(
          JSON.stringify({
            resultList: { result: [{ pmcid: 'PMC777888', isOpenAccess: 'Y' }] },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/PMC777888/fullTextXML')) {
        return new Response(SAMPLE_COMPLETE_JATS_XML, { status: 200 });
      }
      if (url.includes('/search?query=EXT_ID%3A111222')) {
        return new Response(
          JSON.stringify({
            resultList: { result: [{ pmcid: 'PMC111222', isOpenAccess: 'N' }] },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/PMC333444/fullTextXML')) {
        return new Response('Server error', { status: 500 });
      }
      return new Response('Not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    // 1. Estudio sin PMCID inicial -> resuelto legalmente a full_text_open
    const resolved = await fetchVerifiedEuropePmcFullText(
      makeStudy({
        pmcid: null,
        openAccess: { isOpenAccess: false, pmcOpenAccess: false, fullTextUrl: null, license: null },
      })
    );
    expect(resolved.provenance.status).toBe('full_text_open');
    expect(resolved.provenance.source).toBe('pmc_resolved');
    expect(resolved.provenance.pmcid).toBe('PMC777888');
    expect(resolved.provenance.tableCount).toBe(1);

    // 2. Estudio con PMCID pero isOpenAccess !== 'Y' -> not_accessible
    const closed = await fetchVerifiedEuropePmcFullText(
      makeStudy({
        id: 'pmid:111222',
        pmid: '111222',
        pmcid: null,
        doi: null,
        openAccess: { isOpenAccess: false, pmcOpenAccess: false, fullTextUrl: null, license: null },
      })
    );
    expect(closed.provenance.status).toBe('not_accessible');
    expect(closed.sections).toHaveLength(0);

    // 3. Fallo HTTP 500 -> retrieval_failed explícito sin ocultarse
    const failed = await fetchVerifiedEuropePmcFullText(
      makeStudy({ id: 'pmid:333444', pmid: '333444', pmcid: 'PMC333444' })
    );
    expect(failed.provenance.status).toBe('retrieval_failed');
    expect(failed.provenance.failureReason).toContain('HTTP 500');
  });

  it('distingue full_text_partial cuando el XML carece de cuerpo completo y no lo infla a full_text_open', async () => {
    const partialXml = `<?xml version="1.0"?>
    <article>
      <front><article-meta><article-id pub-id-type="pmc">PMC999111</article-id><title-group><article-title>Partial study</article-title></title-group></article-meta></front>
      <body><sec><title>Introduction</title><p>Short commentary without methods or results.</p></sec></body>
    </article>`;

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(partialXml, { status: 200 }))
    );

    const study = makeStudy({
      id: 'pmid:999111',
      title: 'Partial study',
      pmid: null,
      doi: null,
      pmcid: 'PMC999111',
    });
    const res = await fetchVerifiedEuropePmcFullText(study);
    expect(res.provenance.status).toBe('full_text_partial');

    const searchId = saveServerSearchSession({
      strategy: {
        originalQuestion: 'test',
        detectedLanguage: 'en',
        concepts: [],
        meshTerms: [],
        englishKeywords: [],
        pubmedQuery: '',
        europePmcQuery: '',
        appliedFilters: { studyTypes: [], openAccessOnly: false },
        disclaimer: '',
      },
      audit: {
        executedAt: '2026-12-17T12:00:00.000Z',
        sources: [],
        deduplication: {
          rawTotal: 1,
          deduplicatedTotal: 1,
          duplicatesRemoved: 0,
          matchedByDoi: 0,
          matchedByPmid: 0,
        },
      },
      studies: [study],
    });

    const updated = attachFullTextToServerSearch(
      searchId,
      study.id,
      res.sections,
      res.provenance
    );
    expect(updated?.consultationScope).toBe('abstract_only');
    expect(getServerSearchSession(searchId)?.searchResult.studies[0].fullTextProvenance?.status).toBe(
      'full_text_partial'
    );

    const sheet = extractClinicalSheet(updated!, res.sections);
    expect(sheet.analyzedScope).toBe('Texto completo parcial');
  });

  it('selectRelevantFullTextForSynthesis prioriza Resultados, Tablas, Métodos y Limitaciones frente a una Introducción extensa', () => {
    const hugeIntro = 'Background filler sentence. '.repeat(350); // ~9400 chars
    const sections = parseJatsFullTextXml(SAMPLE_COMPLETE_JATS_XML).sections.map((s) =>
      s.heading === 'Introduction' ? { ...s, text: hugeIntro } : s
    );

    const tight = selectRelevantFullTextForSynthesis(sections, 1100);
    expect(tight.length).toBeLessThanOrEqual(1100);
    expect(tight).toContain('[Results]');
    expect(tight).toContain('14.2');
    expect(tight).toContain('[Limitations]');
    expect(tight).not.toContain('Background filler sentence.');
  });

  it('extrae los 14 campos clínicos con trazabilidad de sección y fragmento y marca ausentes sin inventar', () => {
    const parsed = parseJatsFullTextXml(SAMPLE_COMPLETE_JATS_XML);
    const study = makeStudy({
      consultationScope: 'full_text_open',
      fullTextProvenance: {
        status: 'full_text_open',
        source: 'europe_pmc',
        url: 'https://europepmc.org/article/PMC/PMC777888/fullTextXML',
        pmcid: 'PMC777888',
        verifiedIds: { pmcid: 'PMC777888', pmid: '777888', doi: '10.1136/bjsm-2024-777888', identityVerified: true },
        sectionCount: parsed.sections.length,
        tableCount: 1,
        retrievedAt: '2026-12-17T18:00:00.000Z',
      },
    });

    const sheet = extractClinicalSheet(study, parsed.sections);
    expect(sheet.analyzedScope).toBe('Texto completo');
    expect(sheet.objectives.specified).toBe(true);
    expect(sheet.objectives.sectionHeading).toBe('Introduction');
    expect(sheet.studyDesignDetails.specified).toBe(true);
    expect(sheet.sampleCharacteristics.value).toContain('n = 64');
    expect(sheet.inclusionCriteria.value).toContain('VISA-P score below 80');
    expect(sheet.intervention.value).toContain('eccentric decline squat');
    expect(sheet.comparator.value).toContain('sham shockwave');
    expect(sheet.followUpDuration.value).toContain('6-month follow-up');
    expect(sheet.primaryOutcomes.value).toContain('VISA-P');
    expect(sheet.mainResults.value).toContain('14.2');
    expect(sheet.effectSizes.value).toContain('SMD = 0.68');
    expect(sheet.confidenceIntervals.value).toContain('95% CI');
    expect(sheet.reportedLimitations.value).toContain('single-center');
    expect(sheet.adverseEvents.value).toContain('soreness');
    expect(sheet.authorsConclusions.value).toContain('In conclusion');
    expect(sheet.effectSizes.sourceExcerpt).toBeTruthy();

    // Estudio sin texto ni abstract -> todos los 14 campos en NOT_SPECIFIED_LABEL
    const metaOnly = extractClinicalSheet(
      makeStudy({
        hasAbstract: false,
        abstract: null,
        abstractSections: [],
        consultationScope: 'metadata_only',
      }),
      []
    );
    expect(metaOnly.objectives.value).toBe(NOT_SPECIFIED_LABEL);
    expect(metaOnly.adverseEvents.value).toBe(NOT_SPECIFIED_LABEL);
    expect(metaOnly.confidenceIntervals.value).toBe(NOT_SPECIFIED_LABEL);
  });

  it('enrichTopStudiesWithOpenAccessFullText respeta límites y conserva estadísticas transparentes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('PMC777888')) {
          return new Response(SAMPLE_COMPLETE_JATS_XML, { status: 200 });
        }
        return new Response('Forbidden', { status: 403 });
      })
    );

    const s1 = makeStudy({ id: 'pmid:777888', pmcid: 'PMC777888' });
    const s2 = makeStudy({ id: 'pmid:fail', pmid: '999', pmcid: 'PMC999' });

    const enriched = await enrichTopStudiesWithOpenAccessFullText(
      [s1, s2],
      {},
      { maxStudiesToFetch: 2, concurrency: 2 }
    );

    expect(enriched.stats.attempted).toBe(2);
    expect(enriched.stats.succeededOpen).toBe(1);
    expect(enriched.stats.failed).toBe(1);
    expect(enriched.updatedStudies[0].consultationScope).toBe('full_text_open');
    expect(enriched.updatedStudies[1].consultationScope).toBe('abstract_only');
    expect(enriched.updatedStudies[1].fullTextProvenance?.status).toBe('retrieval_failed');
  });

  it('usa fallback legal a NCBI PMC efetch (<pmc-articleset>) ante HTTP 503 en Europe PMC y alimenta la síntesis', async () => {
    const ncbiWrappedXml = `<?xml version="1.0" encoding="UTF-8"?>
    <pmc-articleset>
      ${SAMPLE_COMPLETE_JATS_XML.replace('<?xml version="1.0" encoding="UTF-8"?>', '')}
    </pmc-articleset>`;

    const requestedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.includes('ebi.ac.uk/europepmc/webservices/rest/PMC777888/fullTextXML')) {
          return new Response('Service Unavailable', { status: 503 });
        }
        if (url.includes('eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi') && url.includes('PMC777888')) {
          return new Response(ncbiWrappedXml, { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      })
    );

    const study = makeStudy();
    const enriched = await enrichTopStudiesWithOpenAccessFullText([study], {}, {
      maxStudiesToFetch: 1,
      concurrency: 1,
      maxRetries: 1,
      retryBaseDelayMs: 1,
    });

    expect(enriched.stats.succeededOpen).toBe(1);
    expect(enriched.stats.fallbackRecovered).toBe(1);
    const updated = enriched.updatedStudies[0];
    expect(updated.consultationScope).toBe('full_text_open');
    expect(updated.fullTextProvenance?.source).toBe('ncbi_pmc');
    expect(updated.fullTextProvenance?.resolvedViaFallback).toBe(true);
    expect(updated.fullTextProvenance?.verifiedIds.identityVerified).toBe(true);
    expect(updated.fullTextProvenance?.attemptsLog?.some((l) => l.outcome === 'server_error')).toBe(true);
    expect(updated.fullTextProvenance?.attemptsLog?.some((l) => l.provider === 'ncbi_pmc_efetch' && l.outcome === 'success')).toBe(true);

    // Verifica que la síntesis consume realmente las secciones recuperadas vía fallback
    const { eligible } = selectEligibleStudiesForSynthesis(
      enriched.updatedStudies,
      enriched.fullTextByStudyId
    );
    expect(eligible[0].consultationScope).toBe('full_text_open');
    const prompt = buildSynthesisUserPrompt('¿Eficacia en tendinopatía rotuliana?', eligible);
    expect(prompt).toContain('TEXTO COMPLETO ABIERTO (full_text_open)');
    expect(prompt).toContain('SMD = 0.68');
    expect(requestedUrls.some((u) => u.includes('efetch.fcgi'))).toBe(true);
  });

  it('distingue caché por PMCID (éxito, parcial, inaccesible) sin persistir errores temporales como permanentes', async () => {
    let transientCalls = 0;
    let recoverableCalls = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('PMC777888/fullTextXML')) {
          return new Response(SAMPLE_COMPLETE_JATS_XML, { status: 200 });
        }
        if (url.includes('PMC888999/fullTextXML')) {
          transientCalls++;
          // Primer intento: 503 transitorio en Europe PMC y 429 en fallback; segundo ciclo: recupera 200
          if (transientCalls === 1) {
            return new Response('Busy', { status: 503 });
          }
          recoverableCalls++;
          return new Response(
            SAMPLE_COMPLETE_JATS_XML.replace(/PMC777888/g, 'PMC888999').replace(/777888/g, '888999'),
            { status: 200 }
          );
        }
        if (url.includes('efetch.fcgi') && url.includes('PMC888999')) {
          return new Response('Rate limited', { status: 429, headers: { 'Retry-After': '0' } });
        }
        if (url.includes('/search?query=PMCID%3APMC444555')) {
          return new Response(
            JSON.stringify({ resultList: { result: [{ pmcid: 'PMC444555', isOpenAccess: 'N' }] } }),
            { status: 200 }
          );
        }
        if (url.includes('PMC555666/fullTextXML')) {
          return new Response(
            `<?xml version="1.0"?><article><front><article-meta><article-id pub-id-type="pmc">PMC555666</article-id><title-group><article-title>Partial cached study</article-title></title-group></article-meta></front><body><sec><title>Introduction</title><p>Partial only commentary.</p></sec></body></article>`,
            { status: 200 }
          );
        }
        return new Response('Not found', { status: 404 });
      })
    );

    // 1. Primer fetch real de PMC777888 -> guarda en caché; segundo fetch -> cacheHit sin HTTP
    const sOpen = makeStudy();
    const first = await fetchVerifiedEuropePmcFullText(sOpen, { retryBaseDelayMs: 1, maxRetries: 0 });
    expect(first.provenance.status).toBe('full_text_open');
    expect(first.provenance.cacheHit).toBe(false);

    const second = await fetchVerifiedEuropePmcFullText(sOpen, { retryBaseDelayMs: 1, maxRetries: 0 });
    expect(second.provenance.status).toBe('full_text_open');
    expect(second.provenance.cacheHit).toBe(true);
    expect(second.sections.length).toBe(first.sections.length);

    // 2. Fallo temporal (PMC888999) -> retrieval_failed (NO not_accessible, NO cacheado)
    const sTemp = makeStudy({
      id: 'pmid:888999',
      pmid: '888999',
      pmcid: 'PMC888999',
      doi: '10.1136/bjsm-2024-888999',
    });
    const tempFail = await fetchVerifiedEuropePmcFullText(sTemp, { retryBaseDelayMs: 1, maxRetries: 0 });
    expect(tempFail.provenance.status).toBe('retrieval_failed');
    expect(getFullTextCacheStats().pmcidEntries).toBe(1); // Solo PMC777888

    // Reintento posterior del mismo PMCID tras recuperarse -> vuelve a consultar y obtiene éxito
    const recovered = await fetchVerifiedEuropePmcFullText(sTemp, { retryBaseDelayMs: 1, maxRetries: 0 });
    expect(recovered.provenance.status).toBe('full_text_open');
    expect(recoverableCalls).toBe(1);

    // 3. Texto completo parcial -> cacheHit conserva estado full_text_partial sin promover a full_text_open
    const sPartial = makeStudy({
      id: 'pmid:555666',
      title: 'Partial cached study',
      pmid: null,
      doi: null,
      pmcid: 'PMC555666',
    });
    const partial1 = await fetchVerifiedEuropePmcFullText(sPartial, { retryBaseDelayMs: 1, maxRetries: 0 });
    expect(partial1.provenance.status).toBe('full_text_partial');
    const partial2 = await fetchVerifiedEuropePmcFullText(sPartial, { retryBaseDelayMs: 1, maxRetries: 0 });
    expect(partial2.provenance.status).toBe('full_text_partial');
    expect(partial2.provenance.cacheHit).toBe(true);

    // 4. Inaccesible legal confirmado (isOpenAccess = 'N') -> not_accessible y cacheado
    const sClosed = makeStudy({
      id: 'pmid:444555',
      pmid: '444555',
      pmcid: 'PMC444555',
      openAccess: { isOpenAccess: false, pmcOpenAccess: false, fullTextUrl: null, license: null },
    });
    const closed1 = await fetchVerifiedEuropePmcFullText(sClosed, { retryBaseDelayMs: 1, maxRetries: 0 });
    expect(closed1.provenance.status).toBe('not_accessible');
    const closed2 = await fetchVerifiedEuropePmcFullText(sClosed, { retryBaseDelayMs: 1, maxRetries: 0 });
    expect(closed2.provenance.status).toBe('not_accessible');
    expect(closed2.provenance.cacheHit).toBe(true);
  });

  it('prioriza PMCID confirmado y señal isOpenAccess evitando peticiones innecesarias a Europe PMC para estudios cerrados', async () => {
    const calledUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.includes('/search?query=EXT_ID%3A222333')) {
          return new Response(
            JSON.stringify({ resultList: { result: [{ pmcid: 'PMC777888', isOpenAccess: 'Y' }] } }),
            { status: 200 }
          );
        }
        if (url.includes('/PMC777888/fullTextXML')) {
          return new Response(SAMPLE_COMPLETE_JATS_XML, { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      })
    );

    const closedWithoutSignal = makeStudy({
      id: 'pmid:100001',
      pmid: '100001',
      pmcid: null,
      doi: '10.1000/closed',
      openAccess: { isOpenAccess: false, pmcOpenAccess: false, fullTextUrl: null, license: null },
      availabilityStatus: 'abstract_available',
      availabilityLabel: 'Abstract disponible',
    });

    const oaSignalNoPmcid = makeStudy({
      id: 'pmid:222333',
      pmid: '222333',
      pmcid: null,
      openAccess: { isOpenAccess: true, pmcOpenAccess: false, fullTextUrl: null, license: 'cc by' },
    });

    const confirmedPmcid = makeStudy({
      id: 'pmid:777888',
      pmid: '777888',
      pmcid: 'PMC777888',
    });

    const res = await enrichTopStudiesWithOpenAccessFullText(
      [closedWithoutSignal, oaSignalNoPmcid, confirmedPmcid],
      {},
      { maxStudiesToFetch: 5, concurrency: 1, retryBaseDelayMs: 1 }
    );

    expect(res.stats.attempted).toBe(2);
    expect(res.stats.skippedWithoutOaSignal).toBe(1);
    expect(calledUrls.some((u) => u.includes('100001'))).toBe(false);
    expect(res.updatedStudies[2].consultationScope).toBe('full_text_open');
  });

  it('reintenta con backoff ante HTTP 429 en Europe PMC y recupera sin caer en error permanente', async () => {
    let xmlAttempts = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('PMC777888/fullTextXML')) {
          xmlAttempts++;
          if (xmlAttempts === 1) {
            return new Response('Too Many Requests', {
              status: 429,
              headers: { 'Retry-After': '0' },
            });
          }
          return new Response(SAMPLE_COMPLETE_JATS_XML, { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      })
    );

    const res = await fetchVerifiedEuropePmcFullText(makeStudy(), {
      maxRetries: 1,
      retryBaseDelayMs: 1,
      timeoutMs: 5000,
    });

    expect(xmlAttempts).toBe(2);
    expect(res.provenance.status).toBe('full_text_open');
    expect(res.provenance.source).toBe('europe_pmc');
    expect(res.provenance.resolvedViaFallback).toBe(false);
  });
});
