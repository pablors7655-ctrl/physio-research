import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ClinicalSynthesisPanel } from '@/components/physio/clinical-synthesis-panel';
import { SynthesizableStudiesNotice } from '@/components/physio/physio-search-workbench';
import { deduplicateRecords } from '@/lib/search/deduplicate';
import { buildStrategyFromTranslation } from '@/lib/search/gemini-translator';
import {
  applyPubMedFilters,
  buildControlledRepairStrategy,
  PUBMED_NON_RESEARCH_EXCLUSION,
} from '@/lib/search/query-repair';
import { buildClinicalSearchStrategy } from '@/lib/search/strategy';
import type { SynthesisResponsePayload } from '@/lib/synthesis/schema';
import type { RawRetrievedRecord } from '@/lib/types';

function makeOpenAlexNewsletterRecord(
  overrides: Partial<RawRetrievedRecord>
): RawRetrievedRecord {
  return {
    source: 'openalex',
    title: 'What Is the Best Treatment for Insomnia Related to Low Back Pain?',
    authors: [],
    journal: 'Lippincottʼs Bone and Joint Newsletter',
    year: 2015,
    pmid: null,
    pmcid: null,
    doi: '10.1097/01.bonej.0000472165.21771.a5',
    sourceUrl: 'https://openalex.org/W4245593693',
    openAlexUrl: 'https://openalex.org/W4245593693',
    publicationTypes: ['Journal Article'],
    meshTerms: [],
    abstract: null,
    abstractSections: [],
    isOpenAccess: false,
    pmcOpenAccess: false,
    openAccessUrl: null,
    license: null,
    ...overrides,
  };
}

describe('Correcciones de búsqueda PubMed, deduplicación sin autores y claridad UI top-15', () => {
  describe('1. Exclusión por defecto de Letter/Comment/Editorial/Published Erratum en PubMed', () => {
    it('incluye la cláusula NOT en estrategia local, traducción Gemini y reparación controlada sin duplicarla', () => {
      const localNoFilters = buildClinicalSearchStrategy(
        'mejor tratamiento para dolor lumbar',
        { studyTypes: [], openAccessOnly: false }
      );
      expect(localNoFilters.pubmedQuery).toContain(PUBMED_NON_RESEARCH_EXCLUSION);

      const localWithFilters = buildClinicalSearchStrategy(
        'mejor tratamiento para dolor lumbar',
        { studyTypes: ['systematic_review'], yearFrom: 2020, openAccessOnly: true }
      );
      expect(localWithFilters.pubmedQuery).toContain(PUBMED_NON_RESEARCH_EXCLUSION);
      expect(localWithFilters.pubmedQuery).toContain('"free full text"[Filter]');

      const geminiStrategy = buildStrategyFromTranslation(
        'mejor tratamiento para dolor lumbar',
        {
          corrected_original: 'mejor tratamiento para dolor lumbar',
          detected_language: 'es',
          english_query: 'best treatment for low back pain',
          pubmed_query: '("Low Back Pain"[MeSH Terms]) AND ("treatment"[Title/Abstract])',
          europe_pmc_query: '(TITLE:"low back pain") AND (TITLE:"treatment")',
          concepts: [
            {
              original_term: 'dolor lumbar',
              english_term: 'low back pain',
              mesh_term: 'Low Back Pain',
              synonyms: ['low back pain', 'lumbar pain'],
              role: 'population',
            },
            {
              original_term: 'tratamiento',
              english_term: 'treatment',
              mesh_term: 'Therapeutics',
              synonyms: ['treatment', 'management'],
              role: 'intervention',
            },
          ],
        },
        { studyTypes: [], openAccessOnly: false },
        'gemini-test'
      );
      expect(geminiStrategy.pubmedQuery).toContain(PUBMED_NON_RESEARCH_EXCLUSION);

      const idempotent = applyPubMedFilters(geminiStrategy.pubmedQuery, {
        studyTypes: [],
        openAccessOnly: false,
      });
      expect(idempotent.split(PUBMED_NON_RESEARCH_EXCLUSION).length - 1).toBe(1);

      const repair = buildControlledRepairStrategy(
        {
          ...geminiStrategy,
          concepts: [
            ...geminiStrategy.concepts,
            {
              originalTerm: 'cirugia',
              englishTerm: 'surgery',
              meshTerm: 'Surgical Procedures, Operative',
              synonyms: ['surgery'],
              role: 'comparator',
            },
          ],
        },
        { studyTypes: [], openAccessOnly: false },
        '0 hits',
        1
      );
      expect(repair.pubmedQuery).toContain(PUBMED_NON_RESEARCH_EXCLUSION);
      expect(repair.pubmedQuery.split(PUBMED_NON_RESEARCH_EXCLUSION).length - 1).toBe(1);
    });
  });

  describe('2. Deduplicación de registros sin autores con título largo y año coincidentes', () => {
    it('fusiona dos registros de OpenAlex sin autores con distinto DOI pero mismo título (>=25 chars) y año', () => {
      const rec1 = makeOpenAlexNewsletterRecord({});
      const rec2 = makeOpenAlexNewsletterRecord({
        doi: '10.1097/01.back.0000470077.72487.12',
        journal: 'The Back Letter',
        sourceUrl: 'https://openalex.org/W4253863113',
        openAlexUrl: 'https://openalex.org/W4253863113',
      });

      const { records, audit } = deduplicateRecords([rec1, rec2]);
      expect(records).toHaveLength(1);
      expect(audit.duplicatesRemoved).toBe(1);
      expect(audit.matchedByTitleYear).toBe(1);
    });

    it('fusiona un registro sin autores con uno con autor en cualquier orden, sin fusionar autores distintos', () => {
      const authorless = makeOpenAlexNewsletterRecord({
        doi: null,
        openAlexUrl: 'https://openalex.org/W1',
      });
      const withAuthorSmith = makeOpenAlexNewsletterRecord({
        source: 'pubmed',
        doi: null,
        pmid: '9001',
        authors: ['John Smith'],
        sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/9001/',
      });
      const withAuthorDoe = makeOpenAlexNewsletterRecord({
        source: 'europe_pmc',
        doi: null,
        pmid: '9002',
        authors: ['Maria Doe'],
        sourceUrl: 'https://europepmc.org/article/MED/9002',
      });

      // Orden A: sin autor -> con autor -> otro autor distinto (los dos últimos NO deben fusionarse)
      const orderA = deduplicateRecords([authorless, withAuthorSmith, withAuthorDoe]);
      expect(orderA.records).toHaveLength(2);
      expect(orderA.records[0].authors).toEqual(['John Smith']);
      expect(orderA.records[1].authors).toEqual(['Maria Doe']);

      // Orden B: con autor -> sin autor
      const orderB = deduplicateRecords([withAuthorSmith, authorless]);
      expect(orderB.records).toHaveLength(1);
      expect(orderB.audit.matchedByTitleYear).toBe(1);

      // Dos registros con autores distintos nunca se fusionan por título+año
      const distinctAuthors = deduplicateRecords([withAuthorSmith, withAuthorDoe]);
      expect(distinctAuthors.records).toHaveLength(2);
    });

    it('no fusiona registros sin autores cuando el título normalizado tiene menos de 25 caracteres', () => {
      const short1 = makeOpenAlexNewsletterRecord({
        title: 'Low back pain review',
        doi: '10.1000/a',
      });
      const short2 = makeOpenAlexNewsletterRecord({
        title: 'Low back pain review',
        doi: '10.1000/b',
      });

      const { records } = deduplicateRecords([short1, short2]);
      expect(records).toHaveLength(2);
    });
  });

  describe('3. Claridad en UI sobre el tope de los top 15 estudios elegibles', () => {
    it('muestra el conteo total con abstract cuando supera 15 y detalla exclusiones en SynthesizableStudiesNotice', () => {
      const over15Text = renderToStaticMarkup(
        createElement(SynthesizableStudiesNotice, {
          synthesizableCount: 34,
          metadataCount: 2,
        })
      ).replace(/<[^>]+>/g, '');
      expect(over15Text).toContain('top 15 estudios elegibles por relevancia');
      expect(over15Text).toContain('de 34 con abstract');
      expect(over15Text).toContain('protocolos');
      expect(over15Text).toContain('solo metadatos');

      const under15Text = renderToStaticMarkup(
        createElement(SynthesizableStudiesNotice, {
          synthesizableCount: 9,
          metadataCount: 0,
        })
      ).replace(/<[^>]+>/g, '');
      expect(under15Text).toContain('9 estudios elegibles por relevancia');
      expect(under15Text).toContain('top 15 máx.');
      expect(under15Text).toContain('protocolos');
    });

    it('aclara en ClinicalSynthesisPanel que la síntesis y las citas [1]–[N] cubren solo los top 15 elegibles', () => {
      const synthesis: SynthesisResponsePayload = {
        clinical_synthesis: {
          what_we_know: 'El ejercicio terapéutico reduce el dolor lumbar [1].',
          what_we_do_not_know: 'Faltan seguimientos a largo plazo.',
          contradictory_results: 'Sin contradicciones relevantes.',
          statistical_vs_clinical_relevance: 'Diferencias moderadas en escalas funcionales.',
        },
        claims: [
          {
            claim_id: 'C1',
            claim_text: 'El ejercicio terapéutico mejora el dolor lumbar.',
            supporting_study_ids: ['pmid:1'],
            contradicting_study_ids: [],
            evidence_relationship: 'direct_support',
            source_location: 'abstract',
            confidence_or_uncertainty: 'Solo abstract consultado.',
            explanation: 'Respaldo directo en [1].',
          },
        ],
        study_citations: [
          {
            citationNumber: 1,
            studyId: 'pmid:1',
            title: 'Exercise for low back pain',
            year: 2024,
            pmid: '1',
            doi: '10.1000/1',
            consultationScope: 'abstract_only',
          },
        ],
        metadata: {
          model: 'gemini-3.1-flash-lite',
          generatedAt: '2026-12-19T00:00:00.000Z',
          studiesAnalyzedCount: 15,
          studiesExcludedMetadataOnlyCount: 3,
          excludedProtocolsCount: 1,
          abstractOnlyCount: 15,
          fullTextCount: 0,
          guardrailAudit: {
            droppedOrphanClaims: 0,
            removedInvalidStudyIds: 0,
            correctedSourceLocations: 0,
            normalizedRelationships: 0,
            removedOutOfRangeCitations: 0,
            removedFabricatedIdentifiers: 0,
          },
        },
      };

      const panelText = renderToStaticMarkup(
        createElement(ClinicalSynthesisPanel, {
          synthesis,
          selectedClaimId: null,
          onSelectClaim: () => {},
          onJumpToStudy: () => {},
        })
      ).replace(/<[^>]+>/g, '');

      expect(panelText).toContain('Top 15 elegibles analizados (máx. 15)');
      expect(panelText).toContain('top 15 estudios elegibles por relevancia');
      expect(panelText).toContain('[1]–[15]');
      expect(panelText).toContain('protocolos');
      expect(panelText).toContain('solo metadatos');
    });
  });
});
