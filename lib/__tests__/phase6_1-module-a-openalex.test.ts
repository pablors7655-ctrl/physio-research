import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeClinicalSearch } from '@/lib/search';
import { deduplicateRecords } from '@/lib/search/deduplicate';
import {
  OPENALEX_DEFAULT_TIMEOUT_MS,
  OPENALEX_MAX_RETRIES,
  OPENALEX_MAX_RETRY_AFTER_MS,
  OPENALEX_MAX_TOTAL_BUDGET_MS,
  OpenAlexRequestError,
  searchOpenAlex,
} from '@/lib/search/openalex';
import type { SearchFilters } from '@/lib/types';

const DEFAULT_FILTERS: SearchFilters = {
  studyTypes: [],
  openAccessOnly: false,
};

function makeOpenAlexWork(overrides: Record<string, unknown> = {}) {
  return {
    id: 'https://openalex.org/W123456',
    doi: 'https://doi.org/10.1136/bjsm-2024-000111',
    ids: {
      openalex: 'https://openalex.org/W123456',
      doi: 'https://doi.org/10.1136/bjsm-2024-000111',
      pmid: 'https://pubmed.ncbi.nlm.nih.gov/98765432',
      pmcid: 'PMC9988776',
    },
    title: 'Supervised exercise versus arthroscopic decompression in shoulder impingement',
    publication_year: 2024,
    type: 'article',
    cited_by_count: 18,
    open_access: {
      is_oa: true,
      oa_url: 'https://europepmc.org/article/PMC/PMC9988776',
    },
    primary_location: {
      license: 'cc-by',
      source: { display_name: 'Br J Sports Med' },
    },
    authorships: [{ author: { display_name: 'J. Clinical' } }],
    abstract_inverted_index: {
      Exercise: [0],
      improved: [1],
      shoulder: [2],
      'pain.': [3],
    },
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Fase 6.1 Módulo A — Resiliencia de OpenAlex e integración segura', () => {
  it('documenta constantes de límites y presupuestos temporales acotados', () => {
    expect(OPENALEX_DEFAULT_TIMEOUT_MS).toBe(8000);
    expect(OPENALEX_MAX_RETRIES).toBe(2);
    expect(OPENALEX_MAX_RETRY_AFTER_MS).toBe(5000);
    expect(OPENALEX_MAX_TOTAL_BUDGET_MS).toBe(14000);
  });

  it('reintenta ante HTTP 429 respetando header Retry-After y recupera en el segundo intento', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const origSetTimeout = globalThis.setTimeout;

    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      fn: (...args: unknown[]) => void,
      ms?: number,
      ...args: unknown[]
    ) => {
      if (ms && ms >= 50 && ms <= 500) {
        sleeps.push(ms);
        return origSetTimeout(fn, 1, ...args);
      }
      return origSetTimeout(fn, ms, ...args);
    }) as typeof setTimeout);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        if (calls === 1) {
          return new Response('Rate limited', {
            status: 429,
            headers: { 'Retry-After': '0.1' },
          });
        }
        return new Response(
          JSON.stringify({ meta: { count: 1 }, results: [makeOpenAlexWork()] }),
          { status: 200 }
        );
      })
    );

    const result = await searchOpenAlex('exercise shoulder pain', DEFAULT_FILTERS, 10, {
      maxRetries: 2,
      baseDelayMs: 5,
      maxRetryAfterMs: 500,
    });

    expect(calls).toBe(2);
    expect(result.attempts).toBe(2);
    expect(result.records).toHaveLength(1);
    expect(sleeps.some((ms) => ms >= 90)).toBe(true);
  });

  it('reintenta ante HTTP 429 sin Retry-After usando backoff exponencial con jitter', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        if (calls <= 2) {
          return new Response('Too Many Requests', { status: 429 });
        }
        return new Response(
          JSON.stringify({ meta: { count: 1 }, results: [makeOpenAlexWork()] }),
          { status: 200 }
        );
      })
    );

    const result = await searchOpenAlex('patellar tendinopathy', DEFAULT_FILTERS, 10, {
      maxRetries: 2,
      baseDelayMs: 2,
      maxDelayMs: 10,
    });

    expect(calls).toBe(3);
    expect(result.attempts).toBe(3);
    expect(result.records).toHaveLength(1);
  });

  it('recupera ante HTTP 500 seguido de HTTP 200', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        if (calls === 1) {
          return new Response('Internal error', { status: 500 });
        }
        return new Response(
          JSON.stringify({ meta: { count: 1 }, results: [makeOpenAlexWork()] }),
          { status: 200 }
        );
      })
    );

    const result = await searchOpenAlex('lumbar motor control', DEFAULT_FILTERS, 10, {
      maxRetries: 2,
      baseDelayMs: 1,
    });

    expect(calls).toBe(2);
    expect(result.records[0].source).toBe('openalex');
    expect(result.records[0].abstract).toBe('Exercise improved shoulder pain.');
  });

  it('detiene tras maxRetries ante HTTP 503 persistente y propaga error claro', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        return new Response('Service Unavailable', { status: 503 });
      })
    );

    await expect(
      searchOpenAlex('neck pain', DEFAULT_FILTERS, 10, {
        maxRetries: 2,
        baseDelayMs: 1,
      })
    ).rejects.toMatchObject({
      name: 'OpenAlexRequestError',
      statusCode: 503,
      attempts: 3,
      isPermanent: false,
    });

    expect(calls).toBe(3);
  });

  it('gestiona timeouts transitorios con reintentos acotados y falla si persiste', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        throw new DOMException('The operation timed out', 'TimeoutError');
      })
    );

    await expect(
      searchOpenAlex('subacromial pain', DEFAULT_FILTERS, 10, {
        timeoutMs: 300,
        maxRetries: 1,
        baseDelayMs: 1,
      })
    ).rejects.toMatchObject({
      name: 'OpenAlexRequestError',
      timedOut: true,
      attempts: 2,
    });

    expect(calls).toBe(2);
  });

  it('no reintenta errores permanentes (400, 401, 403, 404)', async () => {
    for (const status of [400, 401, 403, 404]) {
      let calls = 0;
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          calls++;
          return new Response('Client error', { status });
        })
      );

      await expect(
        searchOpenAlex('rotator cuff', DEFAULT_FILTERS, 10, {
          maxRetries: 2,
          baseDelayMs: 1,
        })
      ).rejects.toMatchObject({
        name: 'OpenAlexRequestError',
        statusCode: status,
        attempts: 1,
        isPermanent: true,
      });

      expect(calls).toBe(1);
    }
  });

  it('aborta inmediatamente con AbortSignal sin lanzar nuevas peticiones', async () => {
    const controller = new AbortController();
    let calls = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        controller.abort();
        return new Response('Too many requests', { status: 429 });
      })
    );

    await expect(
      searchOpenAlex('achilles tendinopathy', DEFAULT_FILTERS, 10, {
        maxRetries: 2,
        baseDelayMs: 20,
        signal: controller.signal,
      })
    ).rejects.toBeInstanceOf(OpenAlexRequestError);

    expect(calls).toBe(1);

    // También si ya entra abortada antes de fetch -> 0 llamadas
    await expect(
      searchOpenAlex('achilles tendinopathy', DEFAULT_FILTERS, 10, {
        signal: controller.signal,
      })
    ).rejects.toMatchObject({ aborted: true, attempts: 0 });
    expect(calls).toBe(1);
  });

  it('deduplica registros de OpenAlex coincidentes por DOI/PMID con PubMed/Europe PMC conservando procedencia', () => {
    const dedup = deduplicateRecords([
      {
        source: 'pubmed',
        title: 'Exercise vs surgery in subacromial pain',
        authors: ['A. Author'],
        journal: 'BMJ',
        year: 2024,
        pmid: '98765432',
        pmcid: 'PMC9988776',
        doi: '10.1136/bjsm-2024-000111',
        sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/98765432/',
        publicationTypes: ['Randomized Controlled Trial'],
        meshTerms: ['Shoulder Impingement Syndrome'],
        abstract: 'Structured exercise achieved similar outcomes to surgery.',
        abstractSections: [{ text: 'Structured exercise achieved similar outcomes to surgery.' }],
        isOpenAccess: false,
        pmcOpenAccess: true,
        openAccessUrl: null,
        license: null,
      },
      {
        source: 'openalex',
        title: 'Exercise vs surgery in subacromial pain',
        authors: ['A. Author'],
        journal: 'BMJ',
        year: 2024,
        pmid: '98765432',
        pmcid: 'PMC9988776',
        doi: '10.1136/bjsm-2024-000111',
        sourceUrl: 'https://openalex.org/W123456',
        openAlexUrl: 'https://openalex.org/W123456',
        citedByCount: 42,
        publicationTypes: ['Journal Article'],
        meshTerms: [],
        abstract: 'Structured exercise achieved similar outcomes to surgery.',
        abstractSections: [{ text: 'Structured exercise achieved similar outcomes to surgery.' }],
        isOpenAccess: true,
        pmcOpenAccess: true,
        openAccessUrl: 'https://europepmc.org/article/PMC/PMC9988776',
        license: 'cc-by',
      },
    ]);

    expect(dedup.records).toHaveLength(1);
    expect(dedup.audit.duplicatesRemoved).toBe(1);
    expect(dedup.records[0].sources).toEqual(expect.arrayContaining(['pubmed', 'openalex']));
    expect(dedup.records[0].citedByCount).toBe(42);
  });

  it('executeClinicalSearch mantiene PubMed y Europe PMC operativos cuando OpenAlex falla y registra el fallo con claridad', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('api.openalex.org')) {
          return new Response('Forbidden permanent error test', { status: 403 });
        }
        if (url.includes('esearch.fcgi')) {
          return new Response(
            JSON.stringify({ esearchresult: { count: '1', idlist: ['11223344'] } }),
            { status: 200 }
          );
        }
        if (url.includes('efetch.fcgi')) {
          return new Response(
            `<?xml version="1.0"?>
            <PubmedArticleSet>
              <PubmedArticle>
                <MedlineCitation>
                  <PMID>11223344</PMID>
                  <Article>
                    <Journal><Title>BMJ</Title><JournalIssue><PubDate><Year>2024</Year></PubDate></JournalIssue></Journal>
                    <ArticleTitle>Exercise therapy versus subacromial decompression for shoulder pain: RCT</ArticleTitle>
                    <Abstract><AbstractText>Exercise therapy showed comparable shoulder pain relief to arthroscopic subacromial decompression.</AbstractText></Abstract>
                    <AuthorList><Author><LastName>Lopez</LastName><ForeName>M</ForeName></Author></AuthorList>
                    <PublicationTypeList><PublicationType>Randomized Controlled Trial</PublicationType></PublicationTypeList>
                  </Article>
                </MedlineCitation>
              </PubmedArticle>
            </PubmedArticleSet>`,
            { status: 200 }
          );
        }
        if (url.includes('ebi.ac.uk/europepmc')) {
          return new Response(
            JSON.stringify({
              hitCount: 1,
              resultList: {
                result: [
                  {
                    pmid: '55667788',
                    title: 'Subacromial pain syndrome and exercise rehabilitation: systematic review',
                    pubYear: '2024',
                    abstractText: 'Systematic review confirming exercise effectiveness in subacromial pain syndrome.',
                    pubTypeList: { pubType: ['Review'] },
                    isOpenAccess: 'Y',
                    pmcid: 'PMC5566778',
                  },
                ],
              },
            }),
            { status: 200 }
          );
        }
        return new Response('Not found', { status: 404 });
      })
    );

    // Forzar fallback léxico local si no hay API key o evitar llamadas reales a Gemini
    const origKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;

    try {
      const result = await executeClinicalSearch(
        '¿Es efectivo el ejercicio terapéutico en dolor subacromial?',
        DEFAULT_FILTERS,
        10
      );

      const pubmedAudit = result.audit.sources.find((s) => s.source === 'pubmed');
      const europeAudit = result.audit.sources.find((s) => s.source === 'europe_pmc');
      const openAlexAudit = result.audit.sources.find((s) => s.source === 'openalex');

      expect(pubmedAudit?.status).toBe('success');
      expect(europeAudit?.status).toBe('success');
      expect(openAlexAudit?.status).toBe('error');
      expect(openAlexAudit?.errorMessage).toContain('403');

      expect(result.studies).toHaveLength(2);
      expect(result.studies.some((s) => s.sources.includes('pubmed'))).toBe(true);
      expect(result.studies.some((s) => s.sources.includes('europe_pmc'))).toBe(true);
    } finally {
      if (origKey !== undefined) {
        process.env.GOOGLE_GENERATIVE_AI_API_KEY = origKey;
      }
    }
  });
});
