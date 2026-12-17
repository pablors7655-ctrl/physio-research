import { randomUUID } from 'node:crypto';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from '@/lib/supabase/server';
import type { SynthesisResponsePayload } from '@/lib/synthesis/schema';
import type {
  FullTextProvenance,
  FullTextSection,
  NormalizedStudy,
  SearchResponsePayload,
} from '@/lib/types';

export interface ServerSearchRecord {
  searchId: string;
  searchResult: SearchResponsePayload;
  fullTextByStudyId: Record<string, FullTextSection[]>;
  latestSynthesis: SynthesisResponsePayload | null;
  createdAt: number;
  expiresAt: number;
}

const SEARCH_TTL_MS = 2 * 60 * 60 * 1000; // 2 horas
const MAX_STORED_SEARCHES = 200;

const globalForSearchStore = globalThis as typeof globalThis & {
  __physioSearchStore?: Map<string, ServerSearchRecord>;
};

const store =
  globalForSearchStore.__physioSearchStore ??
  (globalForSearchStore.__physioSearchStore = new Map<
    string,
    ServerSearchRecord
  >());

function pruneExpired(now = Date.now()) {
  for (const [id, entry] of store.entries()) {
    if (entry.expiresAt <= now) {
      store.delete(id);
    }
  }
  while (store.size > MAX_STORED_SEARCHES) {
    const oldestKey = store.keys().next().value;
    if (!oldestKey) break;
    store.delete(oldestKey);
  }
}

function buildSanitizedRecord(
  searchId: string,
  payload: SearchResponsePayload,
  initialFullText: Record<string, FullTextSection[]> = {},
  initialSynthesis: SynthesisResponsePayload | null = null,
  now = Date.now()
): ServerSearchRecord {
  const storedPayload: SearchResponsePayload = structuredClone({
    ...payload,
    searchId,
  });

  const clonedFullText = structuredClone(initialFullText);
  for (const study of storedPayload.studies) {
    const loadedSections = clonedFullText[study.id];
    if (
      loadedSections &&
      loadedSections.length > 0 &&
      study.fullTextProvenance?.status !== 'full_text_partial'
    ) {
      study.consultationScope = 'full_text_open';
    } else if (study.consultationScope === 'full_text_open') {
      study.consultationScope = study.hasAbstract
        ? 'abstract_only'
        : 'metadata_only';
    }
  }

  return {
    searchId,
    searchResult: storedPayload,
    fullTextByStudyId: clonedFullText,
    latestSynthesis: initialSynthesis ? structuredClone(initialSynthesis) : null,
    createdAt: now,
    expiresAt: now + SEARCH_TTL_MS,
  };
}

export function saveServerSearchSession(
  payload: SearchResponsePayload,
  initialFullText: Record<string, FullTextSection[]> = {},
  initialSynthesis: SynthesisResponsePayload | null = null
): string {
  const now = Date.now();
  pruneExpired(now);
  const searchId = randomUUID();
  const record = buildSanitizedRecord(
    searchId,
    payload,
    initialFullText,
    initialSynthesis,
    now
  );
  store.set(searchId, record);
  return searchId;
}

export function getServerSearchSession(
  searchId: string
): ServerSearchRecord | null {
  const now = Date.now();
  pruneExpired(now);
  const entry = store.get(searchId);
  if (!entry || entry.expiresAt <= now) {
    store.delete(searchId);
    return null;
  }
  return entry;
}

export function attachFullTextToServerSearch(
  searchId: string,
  studyId: string,
  sections: FullTextSection[],
  provenance?: FullTextProvenance
): NormalizedStudy | null {
  const entry = getServerSearchSession(searchId);
  if (!entry) return null;

  const target = entry.searchResult.studies.find((s) => s.id === studyId);
  if (!target) return null;

  if (provenance) {
    target.fullTextProvenance = structuredClone(provenance);
    if (provenance.pmcid && !target.pmcid) {
      target.pmcid = provenance.pmcid;
    }
  }

  if (sections.length === 0) {
    return structuredClone(target);
  }

  entry.fullTextByStudyId[studyId] = structuredClone(sections);
  if (!provenance || provenance.status === 'full_text_open') {
    target.consultationScope = 'full_text_open';
  } else {
    target.consultationScope = target.hasAbstract
      ? 'abstract_only'
      : 'metadata_only';
  }
  return structuredClone(target);
}

export function attachSynthesisToServerSearch(
  searchId: string,
  synthesis: SynthesisResponsePayload
): boolean {
  const entry = getServerSearchSession(searchId);
  if (!entry) return false;

  entry.latestSynthesis = structuredClone(synthesis);
  return true;
}

async function getDbStoreClient(): Promise<{
  client: NonNullable<ReturnType<typeof createSupabaseAdminClient>> | Awaited<ReturnType<typeof createSupabaseServerClient>>;
  userId: string | null;
} | null> {
  const admin = createSupabaseAdminClient();
  let userId: string | null = null;

  if (isSupabaseConfigured()) {
    try {
      const ssr = await createSupabaseServerClient();
      const {
        data: { user },
      } = await ssr.auth.getUser();
      userId = user?.id ?? null;

      if (!admin && userId) {
        return { client: ssr, userId };
      }
    } catch {
      // Sin contexto de cookies HTTP (p. ej. tests unitarios)
    }
  }

  if (admin) {
    return { client: admin, userId };
  }

  return null;
}

export async function saveServerSearchSessionAsync(
  payload: SearchResponsePayload,
  initialFullText: Record<string, FullTextSection[]> = {},
  initialSynthesis: SynthesisResponsePayload | null = null
): Promise<string> {
  const searchId = saveServerSearchSession(
    payload,
    initialFullText,
    initialSynthesis
  );
  const record = store.get(searchId);
  if (!record) return searchId;

  const db = await getDbStoreClient();
  if (db) {
    try {
      await db.client.from('ephemeral_search_sessions').insert({
        search_id: searchId,
        user_id: db.userId,
        payload: record.searchResult,
        full_text_by_study_id: record.fullTextByStudyId,
        latest_synthesis: record.latestSynthesis,
        expires_at: new Date(record.expiresAt).toISOString(),
      });
    } catch {
      // No bloquear si el almacenamiento distribuido no está accesible
    }
  }

  return searchId;
}

export async function getServerSearchSessionAsync(
  searchId: string
): Promise<ServerSearchRecord | null> {
  const local = getServerSearchSession(searchId);
  if (local) return local;

  const db = await getDbStoreClient();
  if (!db) return null;

  try {
    const { data, error } = await db.client
      .from('ephemeral_search_sessions')
      .select(
        'search_id, payload, full_text_by_study_id, latest_synthesis, created_at, expires_at'
      )
      .eq('search_id', searchId)
      .maybeSingle();

    if (error || !data) return null;

    const expiresAt = new Date(data.expires_at as string).getTime();
    if (expiresAt <= Date.now()) {
      await db.client
        .from('ephemeral_search_sessions')
        .delete()
        .eq('search_id', searchId);
      return null;
    }

    const rehydrated = buildSanitizedRecord(
      searchId,
      data.payload as SearchResponsePayload,
      (data.full_text_by_study_id as Record<string, FullTextSection[]>) ?? {},
      (data.latest_synthesis as SynthesisResponsePayload | null) ?? null,
      new Date(data.created_at as string).getTime()
    );
    rehydrated.expiresAt = expiresAt;
    store.set(searchId, rehydrated);
    return rehydrated;
  } catch {
    return null;
  }
}

export async function attachFullTextToServerSearchAsync(
  searchId: string,
  studyId: string,
  sections: FullTextSection[],
  provenance?: FullTextProvenance
): Promise<NormalizedStudy | null> {
  // Asegurar que la sesión está hidratada si vino de otra instancia
  await getServerSearchSessionAsync(searchId);
  const updatedStudy = attachFullTextToServerSearch(
    searchId,
    studyId,
    sections,
    provenance
  );
  if (!updatedStudy) return null;

  const entry = store.get(searchId);
  const db = await getDbStoreClient();
  if (db && entry) {
    try {
      await db.client
        .from('ephemeral_search_sessions')
        .update({
          payload: entry.searchResult,
          full_text_by_study_id: entry.fullTextByStudyId,
        })
        .eq('search_id', searchId);
    } catch {
      // Silencio seguro si falla persistencia secundaria
    }
  }

  return updatedStudy;
}

export async function attachSynthesisToServerSearchAsync(
  searchId: string,
  synthesis: SynthesisResponsePayload
): Promise<boolean> {
  await getServerSearchSessionAsync(searchId);
  const ok = attachSynthesisToServerSearch(searchId, synthesis);
  if (!ok) return false;

  const db = await getDbStoreClient();
  if (db) {
    try {
      await db.client
        .from('ephemeral_search_sessions')
        .update({
          latest_synthesis: synthesis,
        })
        .eq('search_id', searchId);
    } catch {
      // Silencio seguro
    }
  }

  return true;
}

export function clearServerSearchStoreForTest() {
  store.clear();
}
