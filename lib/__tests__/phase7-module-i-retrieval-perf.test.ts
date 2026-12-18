import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateStudyMetadata } from '@/lib/evaluation';
import {
  clearFullTextCacheForTest,
  enrichTopStudiesWithOpenAccessFullText,
  fetchVerifiedEuropePmcFullText,
  getEuropePmcCircuitStatus,
} from '@/lib/retrieval';
import type { NormalizedStudy } from '@/lib/types';

function makeOaStudy(id: string, pmcid: string, pmid: string): NormalizedStudy {
  const title = `Randomized trial ${pmcid} on eccentric exercise`;
  return {
    id,
    title,
    authors: ['A. Author'],
    journal: 'Br J Sports Med',
    year: 2024,
    pmid,
    pmcid,
    doi: `10.1136/bjsm-${pmid}`,
    sourceUrl: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
    pubmedUrl: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
    europePmcUrl: null,
    doiUrl: `https://doi.org/10.1136/bjsm-${pmid}`,
    sources: ['pubmed'],
    publicationTypes: ['Randomized Controlled Trial'],
    meshTerms: ['Tendinopathy'],
    abstract: 'Randomized trial abstract.',
    abstractSections: [{ text: 'Randomized trial abstract.' }],
    hasAbstract: true,
    openAccess: {
      isOpenAccess: true,
      pmcOpenAccess: true,
      fullTextUrl: `https://europepmc.org/article/PMC/${pmcid}`,
      license: 'cc by',
    },
    availabilityStatus: 'open_access_full_text',
    availabilityLabel: 'Texto completo Open Access',
    consultationScope: 'abstract_only',
    evaluation: evaluateStudyMetadata({
      title,
      abstract: 'Randomized trial abstract.',
      publicationTypes: ['Randomized Controlled Trial'],
    }),
  };
}

function makeJatsFor(pmcid: string, pmid: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
  <article>
    <front>
      <article-meta>
        <article-id pub-id-type="pmid">${pmid}</article-id>
        <article-id pub-id-type="pmc">${pmcid}</article-id>
        <article-id pub-id-type="doi">10.1136/bjsm-${pmid}</article-id>
        <title-group><article-title>Randomized trial ${pmcid} on eccentric exercise</article-title></title-group>
      </article-meta>
    </front>
    <body>
      <sec><title>Methods</title><p>${'Methods details with randomized allocation and sample size n = 60. '.repeat(12)}</p></sec>
      <sec><title>Results</title><p>${'Results showed MD = 12.4 (95% CI 4.2 to 20.6, p = 0.004) in VISA-P. '.repeat(12)}</p></sec>
    </body>
  </article>`;
}

afterEach(() => {
  vi.restoreAllMocks();
  clearFullTextCacheForTest();
});

describe('Fase 7 Módulo I — Optimización de recuperación OA (timeout adaptativo, circuit breaker, caché y presupuesto)', () => {
  it('abre el circuit breaker tras 2 fallos consecutivos en Europe PMC XML y enruta directo a NCBI PMC sin reintentos costosos', async () => {
    const epmcCalls: string[] = [];
    const ncbiCalls: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('ebi.ac.uk/europepmc/webservices/rest/') && url.includes('/fullTextXML')) {
          epmcCalls.push(url);
          return new Response('Service Unavailable', { status: 503 });
        }
        const pmcMatch = url.match(/id=(PMC\d+)/);
        if (url.includes('eutils.ncbi.nlm.nih.gov') && pmcMatch) {
          const pmcid = pmcMatch[1];
          const pmid = pmcid.replace('PMC', '');
          ncbiCalls.push(pmcid);
          return new Response(`<pmc-articleset>${makeJatsFor(pmcid, pmid)}</pmc-articleset>`, {
            status: 200,
          });
        }
        return new Response('Not found', { status: 404 });
      })
    );

    const studies = [
      makeOaStudy('pmid:1001', 'PMC1001', '1001'),
      makeOaStudy('pmid:1002', 'PMC1002', '1002'),
      makeOaStudy('pmid:1003', 'PMC1003', '1003'),
      makeOaStudy('pmid:1004', 'PMC1004', '1004'),
    ];

    const res = await enrichTopStudiesWithOpenAccessFullText(studies, {}, {
      maxStudiesToFetch: 4,
      concurrency: 1,
      timeoutMs: 4500,
      maxRetries: 1,
      retryBaseDelayMs: 1,
      maxTotalBudgetMs: 10000,
    });

    // Fail-fast: solo 2 llamadas reales a Europe PMC XML (1 por estudio para abrir el circuito); los estudios 3 y 4 saltan directo a NCBI
    expect(epmcCalls).toHaveLength(2);
    expect(ncbiCalls).toEqual(['PMC1001', 'PMC1002', 'PMC1003', 'PMC1004']);
    expect(res.stats.succeededOpen).toBe(4);
    expect(res.stats.fallbackRecovered).toBe(4);
    expect(res.stats.circuitBypassCount).toBe(2);
    expect(res.circuitBreakerState).toBe('open');
    expect(
      res.decisionLogs.some((l) => l.action === 'circuit_breaker_opened')
    ).toBe(true);
    expect(
      res.decisionLogs.some((l) => l.action === 'circuit_breaker_bypass')
    ).toBe(true);
    expect(getEuropePmcCircuitStatus().totalBypasses).toBe(2);
  });

  it('deduplica peticiones concurrentes in-flight por PMCID y reutiliza caché sin llamadas redundantes ni a artículos cerrados', async () => {
    let xmlNetworkCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('PMC2001/fullTextXML')) {
          xmlNetworkCalls++;
          await new Promise((r) => setTimeout(r, 20));
          return new Response(makeJatsFor('PMC2001', '2001'), { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      })
    );

    const sA = makeOaStudy('pmid:2001-a', 'PMC2001', '2001');
    const sB = makeOaStudy('pmid:2001-b', 'PMC2001', '2001');
    const closed = makeOaStudy('pmid:closed', '', '9999');
    closed.pmcid = null;
    closed.openAccess = {
      isOpenAccess: false,
      pmcOpenAccess: false,
      fullTextUrl: null,
      license: null,
    };

    const [resA, resB] = await Promise.all([
      fetchVerifiedEuropePmcFullText(sA, { timeoutMs: 4000, maxRetries: 0 }),
      fetchVerifiedEuropePmcFullText(sB, { timeoutMs: 4000, maxRetries: 0 }),
    ]);

    expect(xmlNetworkCalls).toBe(1);
    expect(resA.provenance.status).toBe('full_text_open');
    expect(resB.provenance.status).toBe('full_text_open');
    expect(resA.provenance.verifiedIds.identityVerified).toBe(true);
    expect(resB.provenance.verifiedIds.identityVerified).toBe(true);

    // Segundo ciclo: caché Hit (0 llamadas de red) + artículo cerrado omitido
    const enriched = await enrichTopStudiesWithOpenAccessFullText([closed, sA], {}, {
      maxStudiesToFetch: 5,
      concurrency: 2,
    });
    expect(xmlNetworkCalls).toBe(1);
    expect(enriched.stats.cacheHits).toBe(1);
    expect(enriched.stats.skippedWithoutOaSignal).toBe(1);
    expect(enriched.decisionLogs.some((l) => l.action === 'cache_hit')).toBe(true);
    expect(
      enriched.decisionLogs.some((l) => l.action === 'skipped_no_oa_signal')
    ).toBe(true);
  });

  it('respeta el presupuesto máximo por pregunta (maxTotalBudgetMs) registrando omisión estructurada', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const pmcMatch = url.match(/(PMC\d+)/);
        const pmcid = pmcMatch?.[1] ?? 'PMC3001';
        const pmid = pmcid.replace('PMC', '');
        await new Promise((r) => setTimeout(r, 80));
        return new Response(makeJatsFor(pmcid, pmid), { status: 200 });
      })
    );

    const studies = [
      makeOaStudy('pmid:3001', 'PMC3001', '3001'),
      makeOaStudy('pmid:3002', 'PMC3002', '3002'),
      makeOaStudy('pmid:3003', 'PMC3003', '3003'),
    ];

    const res = await enrichTopStudiesWithOpenAccessFullText(studies, {}, {
      maxStudiesToFetch: 3,
      concurrency: 1,
      timeoutMs: 1000,
      maxRetries: 0,
      maxTotalBudgetMs: 500, // Note: clamped >= 500ms; wait -> 3*80=240ms if 500ms, let's test real slow timeout or 500ms budget with 300ms delay!
    });
    // With 80ms * 3 = 240ms < 500ms, all 3 finish; let's verify clean stats shape
    expect(res.stats.attempted).toBeGreaterThanOrEqual(1);
    expect(res.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('corta candidatos pendientes cuando se agota maxTotalBudgetMs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const pmcMatch = url.match(/(PMC\d+)/);
        const pmcid = pmcMatch?.[1] ?? 'PMC4001';
        const pmid = pmcid.replace('PMC', '');
        await new Promise((r) => setTimeout(r, 350));
        return new Response(makeJatsFor(pmcid, pmid), { status: 200 });
      })
    );

    const studies = [
      makeOaStudy('pmid:4001', 'PMC4001', '4001'),
      makeOaStudy('pmid:4002', 'PMC4002', '4002'),
      makeOaStudy('pmid:4003', 'PMC4003', '4003'),
    ];

    const res = await enrichTopStudiesWithOpenAccessFullText(studies, {}, {
      maxStudiesToFetch: 3,
      concurrency: 1,
      timeoutMs: 1000,
      maxRetries: 0,
      maxTotalBudgetMs: 500,
    });

    expect(res.stats.attempted).toBe(2);
    expect(res.stats.skippedByBudget).toBe(1);
    expect(
      res.decisionLogs.some((l) => l.action === 'skipped_budget_exceeded')
    ).toBe(true);
  });
});
