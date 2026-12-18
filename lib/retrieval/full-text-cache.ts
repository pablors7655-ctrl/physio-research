import type { FullTextProvenance, FullTextSection } from '@/lib/types';

export interface CachedPmcidDocument {
  pmcid: string;
  status: 'full_text_open' | 'full_text_partial' | 'not_accessible';
  sections: FullTextSection[];
  parsedMeta: {
    pmcid: string | null;
    pmid: string | null;
    doi: string | null;
    articleTitle: string | null;
  };
  provenance: FullTextProvenance;
  cachedAt: number;
  expiresAt: number;
}

export interface CachedIdResolution {
  key: string;
  status: 'resolved_oa' | 'not_accessible';
  pmcid: string | null;
  reason?: string;
  expiresAt: number;
}

const MAX_PMCID_CACHE_ENTRIES = 300;
const MAX_RESOLUTION_CACHE_ENTRIES = 500;

const TTL_BY_STATUS_MS: Record<CachedPmcidDocument['status'], number> = {
  full_text_open: 6 * 60 * 60 * 1000, // 6 horas
  full_text_partial: 2 * 60 * 60 * 1000, // 2 horas
  not_accessible: 2 * 60 * 60 * 1000, // 2 horas (solo inaccesibilidad legal confirmada)
};

const RESOLUTION_TTL_MS = 2 * 60 * 60 * 1000;

const globalForFullTextCache = globalThis as typeof globalThis & {
  __physioFullTextPmcCache?: Map<string, CachedPmcidDocument>;
  __physioFullTextResolutionCache?: Map<string, CachedIdResolution>;
  __physioEuropePmcCircuit?: {
    state: 'closed' | 'open' | 'half_open';
    consecutiveFailures: number;
    openedUntil: number;
    lastFailureReason?: string;
    totalBypasses: number;
  };
};

const europePmcCircuit =
  globalForFullTextCache.__physioEuropePmcCircuit ??
  (globalForFullTextCache.__physioEuropePmcCircuit = {
    state: 'closed',
    consecutiveFailures: 0,
    openedUntil: 0,
    totalBypasses: 0,
  });

const CIRCUIT_FAILURE_THRESHOLD = 2;
const CIRCUIT_COOLDOWN_MS = 120_000; // 2 minutos

export function getEuropePmcCircuitStatus(now = Date.now()) {
  if (europePmcCircuit.state === 'open' && now >= europePmcCircuit.openedUntil) {
    europePmcCircuit.state = 'half_open';
  }
  return {
    state: europePmcCircuit.state,
    consecutiveFailures: europePmcCircuit.consecutiveFailures,
    openedUntil: europePmcCircuit.openedUntil,
    remainingCooldownMs:
      europePmcCircuit.state === 'open'
        ? Math.max(0, europePmcCircuit.openedUntil - now)
        : 0,
    lastFailureReason: europePmcCircuit.lastFailureReason,
    totalBypasses: europePmcCircuit.totalBypasses,
  };
}

export function shouldBypassEuropePmcXml(now = Date.now()): boolean {
  const status = getEuropePmcCircuitStatus(now);
  if (status.state === 'open') {
    europePmcCircuit.totalBypasses += 1;
    return true;
  }
  return false;
}

export function recordEuropePmcXmlSuccess(): void {
  europePmcCircuit.state = 'closed';
  europePmcCircuit.consecutiveFailures = 0;
  europePmcCircuit.openedUntil = 0;
  europePmcCircuit.lastFailureReason = undefined;
}

export function recordEuropePmcXmlFailure(
  reason: string,
  now = Date.now()
): { openedNow: boolean; state: 'closed' | 'open' | 'half_open' } {
  europePmcCircuit.consecutiveFailures += 1;
  europePmcCircuit.lastFailureReason = reason;

  if (
    europePmcCircuit.state === 'half_open' ||
    europePmcCircuit.consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD
  ) {
    const wasOpen = europePmcCircuit.state === 'open';
    europePmcCircuit.state = 'open';
    europePmcCircuit.openedUntil = now + CIRCUIT_COOLDOWN_MS;
    return { openedNow: !wasOpen, state: 'open' };
  }

  return { openedNow: false, state: europePmcCircuit.state };
}

export function clearEuropePmcCircuitBreakerForTest(): void {
  europePmcCircuit.state = 'closed';
  europePmcCircuit.consecutiveFailures = 0;
  europePmcCircuit.openedUntil = 0;
  europePmcCircuit.lastFailureReason = undefined;
  europePmcCircuit.totalBypasses = 0;
}

const pmcCache =
  globalForFullTextCache.__physioFullTextPmcCache ??
  (globalForFullTextCache.__physioFullTextPmcCache = new Map<
    string,
    CachedPmcidDocument
  >());

const resolutionCache =
  globalForFullTextCache.__physioFullTextResolutionCache ??
  (globalForFullTextCache.__physioFullTextResolutionCache = new Map<
    string,
    CachedIdResolution
  >());

function pruneExpiredPmcEntries(now = Date.now()) {
  for (const [key, entry] of pmcCache.entries()) {
    if (entry.expiresAt <= now) {
      pmcCache.delete(key);
    }
  }
  while (pmcCache.size > MAX_PMCID_CACHE_ENTRIES) {
    const oldestKey = pmcCache.keys().next().value;
    if (!oldestKey) break;
    pmcCache.delete(oldestKey);
  }
}

function pruneExpiredResolutionEntries(now = Date.now()) {
  for (const [key, entry] of resolutionCache.entries()) {
    if (entry.expiresAt <= now) {
      resolutionCache.delete(key);
    }
  }
  while (resolutionCache.size > MAX_RESOLUTION_CACHE_ENTRIES) {
    const oldestKey = resolutionCache.keys().next().value;
    if (!oldestKey) break;
    resolutionCache.delete(oldestKey);
  }
}

export function normalizePmcidKey(pmcid: string): string {
  return pmcid.trim().toUpperCase();
}

export function getCachedFullTextByPmcid(
  pmcid: string,
  now = Date.now()
): CachedPmcidDocument | null {
  pruneExpiredPmcEntries(now);
  const key = normalizePmcidKey(pmcid);
  const entry = pmcCache.get(key);
  if (!entry || entry.expiresAt <= now) {
    pmcCache.delete(key);
    return null;
  }
  return structuredClone(entry);
}

/**
 * Almacena únicamente resultados verificados (`full_text_open`, `full_text_partial`
 * o `not_accessible` confirmado legalmente). Los errores temporales (`retrieval_failed`)
 * nunca se guardan en caché como permanentes.
 */
export function setCachedFullTextByPmcid(
  entry: Omit<CachedPmcidDocument, 'cachedAt' | 'expiresAt'>,
  now = Date.now()
): boolean {
  if (
    entry.status !== 'full_text_open' &&
    entry.status !== 'full_text_partial' &&
    entry.status !== 'not_accessible'
  ) {
    return false;
  }

  pruneExpiredPmcEntries(now);
  const key = normalizePmcidKey(entry.pmcid);
  const ttl = TTL_BY_STATUS_MS[entry.status];

  pmcCache.set(key, {
    ...structuredClone(entry),
    pmcid: key,
    cachedAt: now,
    expiresAt: now + ttl,
  });
  return true;
}

export function buildResolutionCacheKey(study: {
  pmid?: string | null;
  doi?: string | null;
  pmcid?: string | null;
}): string | null {
  if (study.pmcid && /^PMC\d+$/i.test(study.pmcid.trim())) {
    return `pmcid:${normalizePmcidKey(study.pmcid)}`;
  }
  if (study.pmid?.trim()) {
    return `pmid:${study.pmid.trim()}`;
  }
  if (study.doi?.trim()) {
    const cleanDoi = study.doi
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
    return `doi:${cleanDoi}`;
  }
  return null;
}

export function getCachedIdResolution(
  study: { pmid?: string | null; doi?: string | null; pmcid?: string | null },
  now = Date.now()
): CachedIdResolution | null {
  const key = buildResolutionCacheKey(study);
  if (!key) return null;
  pruneExpiredResolutionEntries(now);
  const entry = resolutionCache.get(key);
  if (!entry || entry.expiresAt <= now) {
    resolutionCache.delete(key);
    return null;
  }
  return { ...entry };
}

export function setCachedIdResolution(
  entry: Omit<CachedIdResolution, 'expiresAt'>,
  now = Date.now()
): void {
  pruneExpiredResolutionEntries(now);
  resolutionCache.set(entry.key, {
    ...entry,
    expiresAt: now + RESOLUTION_TTL_MS,
  });
}

export function getFullTextCacheStats() {
  pruneExpiredPmcEntries();
  pruneExpiredResolutionEntries();
  let openCount = 0;
  let partialCount = 0;
  let notAccessibleCount = 0;

  for (const entry of pmcCache.values()) {
    if (entry.status === 'full_text_open') openCount++;
    else if (entry.status === 'full_text_partial') partialCount++;
    else if (entry.status === 'not_accessible') notAccessibleCount++;
  }

  return {
    pmcidEntries: pmcCache.size,
    resolutionEntries: resolutionCache.size,
    openCount,
    partialCount,
    notAccessibleCount,
  };
}

export function clearFullTextCacheForTest() {
  pmcCache.clear();
  resolutionCache.clear();
  clearEuropePmcCircuitBreakerForTest();
}
