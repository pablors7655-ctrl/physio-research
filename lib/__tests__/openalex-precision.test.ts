import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeStudies } from '@/lib/retrieval';
import {
  buildClinicalSearchStrategy,
  deduplicateRecords,
  evaluateOpenAlexOnlyRelevance,
  executeClinicalSearch,
  filterIrrelevantOpenAlexOnlyStudies,
  rankRetrievedStudies,
} from '@/lib/search';
import {
  buildOpenAlexFilterString,
  sanitizeOpenAlexFilterQuery,
  searchOpenAlex,
} from '@/lib/search/openalex';
import type { RawRetrievedRecord, SearchFilters } from '@/lib/types';

const DEFAULT_FILTERS: SearchFilters = {
  studyTypes: [],
  openAccessOnly: false,
};

afterEach(() => {
  vi.restoreAllMocks();
});

function makeOpenAlexRecord(
  overrides: Partial<RawRetrievedRecord> = {}
): RawRetrievedRecord {
  return {
    source: 'openalex',
    title: 'Sample study',
    authors: ['M. van Ark'],
    journal: 'British Journal of Sports Medicine',
    year: 2022,
    pmid: null,
    pmcid: null,
    doi: '10.1136/bjsm-test-0001',
    sourceUrl: 'https://openalex.org/W999999',
    openAlexUrl: 'https://openalex.org/W999999',
    publicationTypes: ['Journal Article'],
    meshTerms: [],
    abstract: 'Sample abstract.',
    abstractSections: [{ text: 'Sample abstract.' }],
    isOpenAccess: true,
    pmcOpenAccess: false,
    openAccessUrl: 'https://example.org/oa.pdf',
    license: 'cc-by',
    ...overrides,
  };
}

function normalizeOpenAlexRecords(records: RawRetrievedRecord[]) {
  return normalizeStudies(deduplicateRecords(records).records);
}

describe('Precisión de OpenAlex — title_and_abstract.search y filtro semántico exclusivo', () => {
  it('1. envía title_and_abstract.search en filter= y NO usa el parámetro search= general ni hace fallback silencioso', async () => {
    const requestedUrls: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        requestedUrls.push(String(input));
        return new Response(JSON.stringify({ meta: { count: 0 }, results: [] }), {
          status: 200,
        });
      })
    );

    const res = await searchOpenAlex(
      'patellar tendinopathy eccentric exercise extracorporeal shockwave therapy',
      {
        studyTypes: [],
        yearFrom: 2015,
        yearTo: 2025,
        openAccessOnly: true,
      },
      10
    );

    expect(res.records).toEqual([]);
    expect(requestedUrls).toHaveLength(1); // Sin fallback a search= general cuando devuelve 0

    const parsed = new URL(requestedUrls[0]);
    expect(parsed.searchParams.has('search')).toBe(false);
    const filterParam = parsed.searchParams.get('filter') ?? '';
    expect(filterParam).toContain('type:article|review');
    expect(filterParam).toContain('publication_year:2015-2025');
    expect(filterParam).toContain('is_oa:true');
    expect(filterParam).toContain(
      'title_and_abstract.search:patellar tendinopathy eccentric exercise extracorporeal shockwave therapy'
    );
  });

  it('2. sanitiza caracteres reservados de la sintaxis de filtros de OpenAlex (, : | () [] ") y conectores gramaticales', async () => {
    const sanitized = sanitizeOpenAlexFilterQuery(
      'patellar tendinopathy, (eccentric: exercise versus "shockwave") for [VISA-P]'
    );
    expect(sanitized).toBe('patellar tendinopathy eccentric exercise shockwave VISA-P');

    const filter = buildOpenAlexFilterString(
      DEFAULT_FILTERS,
      'patellar tendinopathy, eccentric: exercise | shockwave'
    );
    expect(filter).toBe(
      'type:article|review,title_and_abstract.search:patellar tendinopathy eccentric exercise shockwave'
    );

    const requestedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        requestedUrls.push(String(input));
        return new Response(JSON.stringify({ meta: { count: 0 }, results: [] }), {
          status: 200,
        });
      })
    );

    await searchOpenAlex('lumbar: pain, (exercise | "manual")', DEFAULT_FILTERS, 10);
    const filterParam = new URL(requestedUrls[0]).searchParams.get('filter') ?? '';
    expect(filterParam).toBe(
      'type:article|review,title_and_abstract.search:lumbar pain exercise manual'
    );
  });

  it('3. descarta "Injection treatments for patellar tendinopathy" (PMID 21543346) cuando viene solo de OpenAlex en la consulta de excéntrico vs ondas de choque', () => {
    const strategy = buildClinicalSearchStrategy(
      'Ejercicio excéntrico frente a ondas de choque en tendinopatía rotuliana',
      DEFAULT_FILTERS
    );

    const injectionStudy = normalizeOpenAlexRecords([
      makeOpenAlexRecord({
        title: 'Injection treatments for patellar tendinopathy',
        year: 2011,
        pmid: '21543346',
        doi: '10.1136/bjsm.2010.078824',
        publicationTypes: ['Review'],
        abstract:
          'OBJECTIVE: Injection treatments are increasingly used as treatment for patellar tendinopathy. RESULTS: 11 articles on seven different injection treatments (dry needling, autologous blood, high-volume, platelet-rich plasma, sclerosis, steroids and aprotinin injections) were found.',
      }),
    ])[0];

    const evaluation = evaluateOpenAlexOnlyRelevance(injectionStudy, strategy, 10);
    expect(evaluation.keep).toBe(false);
    expect(evaluation.matchedPopulationCount).toBe(1);
    expect(evaluation.matchedActionCount).toBe(0);

    const filtered = filterIrrelevantOpenAlexOnlyStudies([injectionStudy], strategy);
    expect(filtered).toHaveLength(0);
  });

  it('4 y 5. conserva estudios pertinentes parciales de ejercicio excéntrico y de ondas de choque', () => {
    const strategy = buildClinicalSearchStrategy(
      'Ejercicio excéntrico frente a ondas de choque en tendinopatía rotuliana',
      DEFAULT_FILTERS
    );

    const eccentricOnlyStudy = makeOpenAlexRecord({
      doi: '10.1097/jsm.0000000000000562',
      openAlexUrl: 'https://openalex.org/W2700000001',
      title:
        'Changes on Tendon Stiffness and Clinical Outcomes in Athletes Are Associated With Patellar Tendinopathy After Eccentric Exercise',
      abstract:
        'Athletes with patellar tendinopathy completed a 12-week eccentric exercise program and improved VISA-P scores.',
    });

    const shockwaveOnlyStudy = makeOpenAlexRecord({
      doi: '10.3389/fimmu.2023.1193835',
      openAlexUrl: 'https://openalex.org/W2700000002',
      title:
        'The effectiveness of shockwave therapy on patellar tendinopathy, Achilles tendinopathy, and plantar fasciitis: a systematic review and meta-analysis',
      abstract:
        'Extracorporeal shockwave therapy significantly reduced pain in patellar tendinopathy compared with control.',
    });

    const normalized = normalizeOpenAlexRecords([eccentricOnlyStudy, shockwaveOnlyStudy]);
    const filtered = filterIrrelevantOpenAlexOnlyStudies(normalized, strategy);

    expect(filtered).toHaveLength(2);
    expect(filtered.map((s) => s.doi)).toEqual([
      '10.1097/jsm.0000000000000562',
      '10.3389/fimmu.2023.1193835',
    ]);
  });

  it('6. conserva estudios con sinónimos y equivalencias clínicas (eccentric loading/training, ESWT, shock wave, jumper knee)', () => {
    const strategy = buildClinicalSearchStrategy(
      'Ejercicio excéntrico frente a ondas de choque en tendinopatía rotuliana',
      DEFAULT_FILTERS
    );

    const synonymStudies = normalizeOpenAlexRecords([
      makeOpenAlexRecord({
        doi: '10.1000/syn-1',
        openAlexUrl: 'https://openalex.org/W1001',
        title: "Heavy eccentric loading for jumper's knee: a randomized trial",
        abstract: 'Eccentric training improved tendon pain and VISA-P function.',
      }),
      makeOpenAlexRecord({
        doi: '10.1000/syn-2',
        openAlexUrl: 'https://openalex.org/W1002',
        title: 'Focused ESWT in chronic patellar tendinitis',
        abstract:
          'Extracorporeal shock wave therapy was evaluated in jumping athletes.',
      }),
      makeOpenAlexRecord({
        doi: '10.1000/syn-3',
        openAlexUrl: 'https://openalex.org/W1003',
        title:
          'The Long-Term Effects of Eccentric Exercise Vs. Extracorporeal Shockwave Therapy in Lower Extremity Tendinopathy',
        abstract:
          'Meta-analysis comparing eccentric loading and ESWT in athletes.',
      }),
    ]);

    const filtered = filterIrrelevantOpenAlexOnlyStudies(synonymStudies, strategy);
    expect(filtered).toHaveLength(3);
  });

  it('7. nunca elimina estudios corroborados por PubMed o Europe PMC aunque no coincidan con la heurística OpenAlex-only', () => {
    const strategy = buildClinicalSearchStrategy(
      'Ejercicio excéntrico frente a ondas de choque en tendinopatía rotuliana',
      DEFAULT_FILTERS
    );

    const dedup = deduplicateRecords([
      {
        source: 'pubmed',
        title: 'Injection treatments for patellar tendinopathy',
        authors: ['M. van Ark'],
        journal: 'Br J Sports Med',
        year: 2011,
        pmid: '21543346',
        pmcid: null,
        doi: '10.1136/bjsm.2010.078824',
        sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/21543346/',
        publicationTypes: ['Review'],
        meshTerms: ['Tendinopathy'],
        abstract: 'Systematic review of injection treatments in patellar tendinopathy.',
        abstractSections: [
          { text: 'Systematic review of injection treatments in patellar tendinopathy.' },
        ],
        isOpenAccess: false,
        pmcOpenAccess: false,
        openAccessUrl: null,
        license: null,
      },
      makeOpenAlexRecord({
        title: 'Injection treatments for patellar tendinopathy',
        year: 2011,
        pmid: '21543346',
        doi: '10.1136/bjsm.2010.078824',
      }),
    ]);

    const normalized = normalizeStudies(dedup.records);
    expect(normalized[0].sources).toEqual(expect.arrayContaining(['pubmed', 'openalex']));

    const filtered = filterIrrelevantOpenAlexOnlyStudies(normalized, strategy);
    expect(filtered).toHaveLength(1);
  });

  it('8. búsquedas con pocos resultados conservan estudios pertinentes sin pérdida injustificada de sensibilidad', () => {
    const strategy = buildClinicalSearchStrategy(
      'Punción seca en dolor miofascial cervical',
      DEFAULT_FILTERS
    );

    const sparseStudies = normalizeOpenAlexRecords([
      makeOpenAlexRecord({
        doi: '10.1000/sparse-1',
        openAlexUrl: 'https://openalex.org/W2001',
        title: 'Deep dry needling for myofascial trigger points in upper trapezius',
        abstract:
          'Evaluated dry needling intervention in patients with neck pain.',
      }),
    ]);

    const filtered = filterIrrelevantOpenAlexOnlyStudies(sparseStudies, strategy);
    expect(filtered).toHaveLength(1);

    // También en una consulta de concepto único poco frecuente
    const singleConceptStrategy = buildClinicalSearchStrategy(
      'tendinopatía rotuliana',
      DEFAULT_FILTERS
    );
    const singleResult = normalizeOpenAlexRecords([
      makeOpenAlexRecord({
        doi: '10.1000/sparse-2',
        openAlexUrl: 'https://openalex.org/W2002',
        title: 'Conservative rehabilitation of jumper knee',
        abstract: 'Clinical follow-up of athletes.',
      }),
    ]);
    expect(
      filterIrrelevantOpenAlexOnlyStudies(singleResult, singleConceptStrategy)
    ).toHaveLength(1);
  });

  it('9. executeClinicalSearch mantiene deduplicación, ranking y elimina falsos positivos exclusivos de OpenAlex', async () => {
    const prevGoogle = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    const prevGemini = process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('esearch.fcgi')) {
          return new Response(
            JSON.stringify({ esearchresult: { count: '1', idlist: ['33445566'] } }),
            { status: 200 }
          );
        }
        if (url.includes('efetch.fcgi')) {
          return new Response(
            `<?xml version="1.0"?>
            <PubmedArticleSet>
              <PubmedArticle>
                <MedlineCitation>
                  <PMID>33445566</PMID>
                  <Article>
                    <ELocationID EIdType="doi">10.1000/valid-shared</ELocationID>
                    <Journal><Title>Br J Sports Med</Title><JournalIssue><PubDate><Year>2023</Year></PubDate></JournalIssue></Journal>
                    <ArticleTitle>Eccentric exercise versus extracorporeal shockwave therapy for patellar tendinopathy: systematic review</ArticleTitle>
                    <Abstract><AbstractText>Systematic review comparing eccentric exercise and shockwave therapy in patellar tendinopathy.</AbstractText></Abstract>
                    <AuthorList><Author><LastName>Garcia</LastName><ForeName>A</ForeName></Author></AuthorList>
                    <PublicationTypeList><PublicationType>Systematic Review</PublicationType></PublicationTypeList>
                  </Article>
                </MedlineCitation>
              </PubmedArticle>
            </PubmedArticleSet>`,
            { status: 200 }
          );
        }
        if (url.includes('ebi.ac.uk/europepmc')) {
          return new Response(JSON.stringify({ hitCount: 0, resultList: { result: [] } }), {
            status: 200,
          });
        }
        if (url.includes('api.openalex.org')) {
          expect(new URL(url).searchParams.has('search')).toBe(false);
          expect(new URL(url).searchParams.get('filter')).toContain(
            'title_and_abstract.search:'
          );
          return new Response(
            JSON.stringify({
              meta: { count: 3 },
              results: [
                {
                  id: 'https://openalex.org/W33445566',
                  doi: 'https://doi.org/10.1000/valid-shared',
                  ids: {
                    openalex: 'https://openalex.org/W33445566',
                    doi: 'https://doi.org/10.1000/valid-shared',
                    pmid: 'https://pubmed.ncbi.nlm.nih.gov/33445566',
                  },
                  title:
                    'Eccentric exercise versus extracorporeal shockwave therapy for patellar tendinopathy: systematic review',
                  publication_year: 2023,
                  type: 'review',
                  open_access: { is_oa: true, oa_url: 'https://example.org/shared.pdf' },
                  primary_location: { source: { display_name: 'Br J Sports Med' } },
                  authorships: [{ author: { display_name: 'A. Garcia' } }],
                  abstract_inverted_index: {
                    Systematic: [0],
                    review: [1],
                    comparing: [2],
                    eccentric: [3],
                    exercise: [4],
                    and: [5],
                    shockwave: [6],
                    therapy: [7],
                    in: [8],
                    patellar: [9],
                    'tendinopathy.': [10],
                  },
                },
                {
                  id: 'https://openalex.org/W7777777',
                  doi: 'https://doi.org/10.1000/valid-eswt',
                  ids: { openalex: 'https://openalex.org/W7777777' },
                  title: 'ESWT in chronic patellar tendinitis: randomized trial',
                  publication_year: 2022,
                  type: 'article',
                  open_access: { is_oa: false },
                  primary_location: { source: { display_name: 'Am J Sports Med' } },
                  authorships: [{ author: { display_name: 'B. Smith' } }],
                  abstract_inverted_index: {
                    Extracorporeal: [0],
                    shock: [1],
                    wave: [2],
                    therapy: [3],
                    improved: [4],
                    patellar: [5],
                    'tendinitis.': [6],
                  },
                },
                {
                  id: 'https://openalex.org/W2132930646',
                  doi: 'https://doi.org/10.1136/bjsm.2010.078824',
                  ids: {
                    openalex: 'https://openalex.org/W2132930646',
                    pmid: 'https://pubmed.ncbi.nlm.nih.gov/21543346',
                  },
                  title: 'Injection treatments for patellar tendinopathy',
                  publication_year: 2011,
                  type: 'review',
                  open_access: { is_oa: true, oa_url: 'https://bjsm.bmj.com/content/45/13/1068' },
                  primary_location: { source: { display_name: 'Br J Sports Med' } },
                  authorships: [{ author: { display_name: 'M. van Ark' } }],
                  abstract_inverted_index: {
                    Injection: [0],
                    treatments: [1],
                    for: [2],
                    patellar: [3],
                    tendinopathy: [4],
                    including: [5],
                    dry: [6],
                    'needling.': [7],
                  },
                },
              ],
            }),
            { status: 200 }
          );
        }
        return new Response('Not found', { status: 404 });
      })
    );

    try {
      const payload = await executeClinicalSearch(
        'Ejercicio excéntrico frente a ondas de choque en tendinopatía rotuliana',
        DEFAULT_FILTERS,
        10
      );

      // Deduplicado compartido (PubMed+OpenAlex) + válido exclusivo de OpenAlex (ESWT)
      expect(payload.audit.deduplication.duplicatesRemoved).toBeGreaterThanOrEqual(1);
      expect(payload.studies.map((s) => s.doi)).toEqual([
        '10.1000/valid-shared',
        '10.1000/valid-eswt',
      ]);
      expect(payload.studies[0].sources).toEqual(
        expect.arrayContaining(['pubmed', 'openalex'])
      );
      expect(payload.studies.some((s) => s.pmid === '21543346')).toBe(false);

      // Confirmar que rankRetrievedStudies mantiene el orden esperado (revisión sistemática multifuente primero)
      const reranked = rankRetrievedStudies(payload.studies, payload.strategy);
      expect(reranked[0].doi).toBe('10.1000/valid-shared');
    } finally {
      if (prevGoogle !== undefined) process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevGoogle;
      if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
    }
  });
});
