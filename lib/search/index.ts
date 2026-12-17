import { normalizeStudies } from '@/lib/retrieval';
import { deduplicateRecords } from '@/lib/search/deduplicate';
import { searchEuropePmc } from '@/lib/search/europe-pmc';
import { prepareClinicalSearchStrategy } from '@/lib/search/gemini-translator';
import { searchPubMed } from '@/lib/search/pubmed';
import {
  applyFiltersToEuropePmcQuery,
  applyFiltersToPubMedQuery,
  buildRelaxedEnglishTerms,
} from '@/lib/search/strategy';
import type {
  ClinicalSearchStrategy,
  RawRetrievedRecord,
  SearchFilters,
  SearchResponsePayload,
  SourceAuditEntry,
} from '@/lib/types';

export { buildClinicalSearchStrategy } from '@/lib/search/strategy';
export { deduplicateRecords } from '@/lib/search/deduplicate';
export { prepareClinicalSearchStrategy } from '@/lib/search/gemini-translator';

const SOURCE_LABELS = {
  pubmed: 'PubMed (NCBI E-utilities)',
  europe_pmc: 'Europe PMC',
} as const;

function buildBroadFallbackCore(strategy: ClinicalSearchStrategy): string {
  if (strategy.concepts.length >= 2) {
    const primary = strategy.concepts
      .slice(0, 2)
      .map((c) => buildRelaxedEnglishTerms(c.englishTerm))
      .filter(Boolean);
    if (primary.length >= 2) {
      return `${primary[0]} ${primary[1]}`;
    }
  }

  return buildRelaxedEnglishTerms(
    strategy.englishQuery ||
      strategy.englishKeywords.slice(0, 4).join(' ') ||
      strategy.originalQuestion
  );
}

export async function executeClinicalSearch(
  question: string,
  filters: SearchFilters,
  maxPerSource = 15
): Promise<SearchResponsePayload> {
  const strategy = await prepareClinicalSearchStrategy(question, filters);
  const executedAt = new Date().toISOString();

  const pubmedStart = Date.now();
  const europeStart = Date.now();

  const [pubmedSettled, europeSettled] = await Promise.allSettled([
    searchPubMed(strategy.pubmedQuery, maxPerSource).then((res) => ({
      res,
      durationMs: Date.now() - pubmedStart,
    })),
    searchEuropePmc(strategy.europePmcQuery, Math.min(maxPerSource, 10)).then(
      (res) => ({
        res,
        durationMs: Date.now() - europeStart,
      })
    ),
  ]);

  const rawRecords: RawRetrievedRecord[] = [];
  const sourceAudits: SourceAuditEntry[] = [];

  const broadCore = buildBroadFallbackCore(strategy);

  // --- PubMed (con relajación automática si devuelve 0 resultados) ---
  if (pubmedSettled.status === 'fulfilled') {
    let { res, durationMs } = pubmedSettled.value;
    let queryExecuted = strategy.pubmedQuery;
    let usedRelaxedFallback = false;
    let strictQueryZeroHits: string | undefined;

    if (res.totalFound === 0 && broadCore) {
      const relaxedPubmed = applyFiltersToPubMedQuery(broadCore, filters);
      if (relaxedPubmed !== strategy.pubmedQuery) {
        try {
          const retryStart = Date.now();
          const retryRes = await searchPubMed(relaxedPubmed, maxPerSource);
          durationMs += Date.now() - retryStart;
          res = retryRes;
          strictQueryZeroHits = strategy.pubmedQuery;
          queryExecuted = relaxedPubmed;
          usedRelaxedFallback = true;
          strategy.relaxedFallbackApplied = true;
          strategy.pubmedRelaxedQuery = relaxedPubmed;
        } catch {
          // Si falla la relajación, conservamos el resultado original vacío
        }
      }
    }

    rawRecords.push(...res.records);
    sourceAudits.push({
      source: 'pubmed',
      sourceLabel: SOURCE_LABELS.pubmed,
      status: 'success',
      queryExecuted,
      translatedQuery: res.translatedQuery,
      ...(usedRelaxedFallback
        ? { usedRelaxedFallback, strictQueryZeroHits }
        : {}),
      totalFound: res.totalFound,
      fetchedCount: res.records.length,
      durationMs,
    });
  } else {
    sourceAudits.push({
      source: 'pubmed',
      sourceLabel: SOURCE_LABELS.pubmed,
      status: 'error',
      queryExecuted: strategy.pubmedQuery,
      totalFound: 0,
      fetchedCount: 0,
      durationMs: Date.now() - pubmedStart,
      errorMessage:
        pubmedSettled.reason instanceof Error
          ? pubmedSettled.reason.message
          : 'Error al consultar PubMed E-utilities',
    });
  }

  // --- Europe PMC (con relajación automática si devuelve 0 resultados) ---
  if (europeSettled.status === 'fulfilled') {
    let { res, durationMs } = europeSettled.value;
    let queryExecuted = strategy.europePmcQuery;
    let usedRelaxedFallback = false;
    let strictQueryZeroHits: string | undefined;

    if (res.totalFound === 0 && broadCore) {
      const relaxedEurope = applyFiltersToEuropePmcQuery(broadCore, filters);
      if (relaxedEurope !== strategy.europePmcQuery) {
        try {
          const retryStart = Date.now();
          const retryRes = await searchEuropePmc(
            relaxedEurope,
            Math.min(maxPerSource, 10)
          );
          durationMs += Date.now() - retryStart;
          res = retryRes;
          strictQueryZeroHits = strategy.europePmcQuery;
          queryExecuted = relaxedEurope;
          usedRelaxedFallback = true;
          strategy.relaxedFallbackApplied = true;
          strategy.europePmcRelaxedQuery = relaxedEurope;
        } catch {
          // Si falla la relajación, conservamos el resultado original vacío
        }
      }
    }

    rawRecords.push(...res.records);
    sourceAudits.push({
      source: 'europe_pmc',
      sourceLabel: SOURCE_LABELS.europe_pmc,
      status: 'success',
      queryExecuted,
      ...(usedRelaxedFallback
        ? { usedRelaxedFallback, strictQueryZeroHits }
        : {}),
      totalFound: res.totalFound,
      fetchedCount: res.records.length,
      durationMs,
    });
  } else {
    sourceAudits.push({
      source: 'europe_pmc',
      sourceLabel: SOURCE_LABELS.europe_pmc,
      status: 'error',
      queryExecuted: strategy.europePmcQuery,
      totalFound: 0,
      fetchedCount: 0,
      durationMs: Date.now() - europeStart,
      errorMessage:
        europeSettled.reason instanceof Error
          ? europeSettled.reason.message
          : 'Error al consultar Europe PMC',
    });
  }

  const { records: mergedRecords, audit: deduplicationAudit } =
    deduplicateRecords(rawRecords);

  let studies = normalizeStudies(mergedRecords);

  // Garantiza coherencia estricta del filtro "Solo acceso abierto"
  if (filters.openAccessOnly) {
    studies = studies.filter(
      (s) => s.openAccess.isOpenAccess || s.openAccess.pmcOpenAccess
    );
  }

  return {
    strategy,
    audit: {
      executedAt,
      sources: sourceAudits,
      deduplication: deduplicationAudit,
    },
    studies,
  };
}
