import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateStudyMetadata } from '@/lib/evaluation';
import {
  extractClinicalSheet,
  NOT_SPECIFIED_LABEL,
} from '@/lib/retrieval/clinical-sheet';
import {
  enrichTopStudiesWithOpenAccessFullText,
  fetchVerifiedEuropePmcFullText,
  parseJatsFullTextXml,
  selectRelevantFullTextForSynthesis,
  verifyJatsDocumentIdentity,
} from '@/lib/retrieval/full-text';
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
});
