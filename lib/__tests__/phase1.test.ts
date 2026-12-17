import { describe, expect, it } from 'vitest';
import { evaluateStudyMetadata } from '@/lib/evaluation';
import { normalizeStudy } from '@/lib/retrieval';
import { deduplicateRecords } from '@/lib/search/deduplicate';
import { buildClinicalSearchStrategy } from '@/lib/search/strategy';
import type { RawRetrievedRecord } from '@/lib/types';

describe('buildClinicalSearchStrategy', () => {
  it('traduce consultas en español de fisioterapia a conceptos con MeSH y sinónimos en inglés', () => {
    const strategy = buildClinicalSearchStrategy(
      '¿Es efectivo el ejercicio excéntrico frente a ondas de choque en la tendinopatía rotuliana?',
      {
        studyTypes: ['clinical_trial'],
        yearFrom: 2020,
        yearTo: 2026,
        openAccessOnly: true,
      }
    );

    expect(strategy.detectedLanguage).toBe('es');
    expect(strategy.meshTerms).toContain('Tendinopathy');
    expect(strategy.meshTerms).toContain('Exercise Therapy');
    expect(strategy.meshTerms).toContain('Extracorporeal Shockwave Therapy');
    expect(strategy.pubmedQuery).toContain('"Tendinopathy"[MeSH Terms]');
    expect(strategy.pubmedQuery).toContain(
      '"Randomized Controlled Trial"[Publication Type]'
    );
    expect(strategy.pubmedQuery).toContain('"free full text"[Filter]');
    expect(strategy.europePmcQuery).toContain('OPEN_ACCESS:y');
    expect(strategy.europePmcQuery).toContain('PUB_YEAR:[2020 TO 2026]');
    expect(strategy.disclaimer).toContain('No constituye una revisión sistemática');
  });

  it('no inventa descriptores MeSH para términos fuera del léxico', () => {
    const strategy = buildClinicalSearchStrategy('electrolisis percutanea', {
      studyTypes: [],
      openAccessOnly: false,
    });

    expect(strategy.meshTerms).toEqual([]);
    expect(strategy.pubmedQuery).toContain('"electrolisis"[Title/Abstract]');
    expect(strategy.pubmedQuery).not.toContain('"electrolisis"[MeSH Terms]');
  });
});

describe('deduplicateRecords', () => {
  const basePubMed: RawRetrievedRecord = {
    source: 'pubmed',
    title: 'Eccentric training in patellar tendinopathy',
    authors: ['Ana Garcia', 'Luis Perez'],
    journal: 'Br J Sports Med',
    year: 2023,
    pmid: '12345678',
    pmcid: 'PMC999999',
    doi: 'https://doi.org/10.1136/BJSM-2023-001',
    sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/12345678/',
    publicationTypes: ['Randomized Controlled Trial'],
    meshTerms: ['Tendinopathy'],
    abstract: 'Short abstract.',
    abstractSections: [{ text: 'Short abstract.' }],
    isOpenAccess: false,
    pmcOpenAccess: true,
    openAccessUrl: null,
    license: null,
  };

  const duplicateEuropeByDoi: RawRetrievedRecord = {
    source: 'europe_pmc',
    title: 'Eccentric training in patellar tendinopathy',
    authors: ['Ana Garcia', 'Luis Perez'],
    journal: 'British Journal of Sports Medicine',
    year: 2023,
    pmid: null,
    pmcid: 'PMC999999',
    doi: '10.1136/bjsm-2023-001',
    sourceUrl: 'https://europepmc.org/article/PMC/PMC999999',
    publicationTypes: ['Journal Article'],
    meshTerms: [],
    abstract: 'Longer structured abstract with methods and results.',
    abstractSections: [
      { label: 'METHODS', text: 'Methods details.' },
      { label: 'RESULTS', text: 'Results details.' },
    ],
    isOpenAccess: true,
    pmcOpenAccess: true,
    openAccessUrl: 'https://europepmc.org/article/PMC/PMC999999',
    license: 'cc by',
  };

  const duplicateEuropeByPmid: RawRetrievedRecord = {
    source: 'europe_pmc',
    title: 'Eccentric training in patellar tendinopathy',
    authors: ['Ana Garcia'],
    journal: 'Br J Sports Med',
    year: 2023,
    pmid: '12345678',
    pmcid: null,
    doi: null,
    sourceUrl: 'https://europepmc.org/article/MED/12345678',
    publicationTypes: [],
    meshTerms: [],
    abstract: null,
    abstractSections: [],
    isOpenAccess: false,
    pmcOpenAccess: false,
    openAccessUrl: null,
    license: null,
  };

  it('unifica duplicados por DOI y PMID y conserva el abstract más completo y Open Access', () => {
    const { records, audit } = deduplicateRecords([
      basePubMed,
      duplicateEuropeByDoi,
      duplicateEuropeByPmid,
    ]);

    expect(records).toHaveLength(1);
    expect(audit.rawTotal).toBe(3);
    expect(audit.deduplicatedTotal).toBe(1);
    expect(audit.duplicatesRemoved).toBe(2);
    expect(audit.matchedByDoi).toBe(1);
    expect(audit.matchedByPmid).toBe(1);

    const unified = records[0];
    expect(unified.sources).toEqual(['pubmed', 'europe_pmc']);
    expect(unified.doi).toBe('10.1136/bjsm-2023-001');
    expect(unified.pmid).toBe('12345678');
    expect(unified.isOpenAccess).toBe(true);
    expect(unified.abstractSections).toHaveLength(2);
  });
});

describe('normalizeStudy & evaluateStudyMetadata', () => {
  it('etiqueta correctamente disponibilidad y mantiene consultationScope en abstract_only en Fase 1', () => {
    const { records } = deduplicateRecords([
      {
        source: 'europe_pmc',
        title: 'Dry needling systematic review',
        authors: ['M. Lopez'],
        journal: 'Phys Ther',
        year: 2024,
        pmid: '87654321',
        pmcid: 'PMC111111',
        doi: '10.1000/pt.2024',
        sourceUrl: 'https://europepmc.org/article/MED/87654321',
        publicationTypes: ['Systematic Review'],
        meshTerms: ['Dry Needling'],
        abstract: 'Review abstract text.',
        abstractSections: [{ text: 'Review abstract text.' }],
        isOpenAccess: true,
        pmcOpenAccess: true,
        openAccessUrl: 'https://europepmc.org/article/PMC/PMC111111',
        license: 'cc by',
      },
    ]);

    const normalized = normalizeStudy(records[0]);
    expect(normalized.availabilityLabel).toBe('Texto completo Open Access');
    // En Fase 1 el texto completo aún no se descarga ni parsea
    expect(normalized.consultationScope).toBe('abstract_only');
    expect(normalized.evaluation.studyDesign).toBe('systematic_review');
    expect(normalized.evaluation.criticalAppraisal.amstar2.status).toBe(
      'requires_full_text'
    );
  });

  it('marca Solo metadatos cuando no hay abstract disponible', () => {
    const evaluation = evaluateStudyMetadata({
      title: 'Clinical management of knee osteoarthritis',
      abstract: null,
      publicationTypes: ['Journal Article'],
    });
    expect(evaluation.studyDesign).toBe('unknown');

    const { records } = deduplicateRecords([
      {
        source: 'pubmed',
        title: 'Clinical management of knee osteoarthritis',
        authors: [],
        journal: null,
        year: 2021,
        pmid: '99988877',
        pmcid: null,
        doi: null,
        sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/99988877/',
        publicationTypes: ['Journal Article'],
        meshTerms: [],
        abstract: null,
        abstractSections: [],
        isOpenAccess: false,
        pmcOpenAccess: false,
        openAccessUrl: null,
        license: null,
      },
    ]);

    const normalized = normalizeStudy(records[0]);
    expect(normalized.availabilityLabel).toBe('Solo metadatos');
    expect(normalized.consultationScope).toBe('metadata_only');
  });
});
