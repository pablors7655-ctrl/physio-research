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
  ownerUserId: string | null;
  searchResult: SearchResponsePayload;
  fullTextByStudyId: Record<string, FullTextSection[]>;
  latestSynthesis: SynthesisResponsePayload | null;
  createdAt: number;
  expiresAt: number;
}

export type ServerSearchAccessResult =
  | { status: 'ok'; record: ServerSearchRecord }
  | { status: 'not_found' }
  | { status: 'forbidden' };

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

function isAuthorizedForRecord(
  entry: ServerSearchRecord,
  requesterUserId?: string | null
): boolean {
  if (entry.ownerUserId === null) {
    return true;
  }
  return Boolean(requesterUserId && requesterUserId === entry.ownerUserId);
}

function buildSanitizedRecord(
  searchId: string,
  payload: SearchResponsePayload,
  initialFullText: Record<string, FullTextSection[]> = {},
  initialSynthesis: SynthesisResponsePayload | null = null,
  now = Date.now(),
  ownerUserId: string | null = null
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
    ownerUserId,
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
  initialSynthesis: SynthesisResponsePayload | null = null,
  ownerUserId: string | null = null,
  preferredSearchId?: string
): string {
  const now = Date.now();
  pruneExpired(now);
  const searchId = preferredSearchId ?? randomUUID();
  const record = buildSanitizedRecord(
    searchId,
    payload,
    initialFullText,
    initialSynthesis,
    now,
    ownerUserId
  );
  store.set(searchId, record);
  return searchId;
}

export function getServerSearchSession(
  searchId: string,
  requesterUserId?: string | null
): ServerSearchRecord | null {
  const now = Date.now();
  pruneExpired(now);
  const entry = store.get(searchId);
  if (!entry || entry.expiresAt <= now) {
    store.delete(searchId);
    return null;
  }
  if (!isAuthorizedForRecord(entry, requesterUserId)) {
    return null;
  }
  return entry;
}

export function attachFullTextToServerSearch(
  searchId: string,
  studyId: string,
  sections: FullTextSection[],
  provenance?: FullTextProvenance,
  requesterUserId?: string | null
): NormalizedStudy | null {
  const entry = getServerSearchSession(searchId, requesterUserId);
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
  synthesis: SynthesisResponsePayload,
  requesterUserId?: string | null
): boolean {
  const entry = getServerSearchSession(searchId, requesterUserId);
  if (!entry) return false;

  entry.latestSynthesis = structuredClone(synthesis);
  return true;
}

async function getDbStoreClient(): Promise<{
  client:
    | NonNullable<ReturnType<typeof createSupabaseAdminClient>>
    | Awaited<ReturnType<typeof createSupabaseServerClient>>;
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
  initialSynthesis: SynthesisResponsePayload | null = null,
  ownerUserId?: string | null,
  preferredSearchId?: string
): Promise<string> {
  const db = await getDbStoreClient();
  const resolvedOwner =
    ownerUserId !== undefined ? ownerUserId : (db?.userId ?? null);

  const searchId = saveServerSearchSession(
    payload,
    initialFullText,
    initialSynthesis,
    resolvedOwner,
    preferredSearchId
  );
  const record = store.get(searchId);
  if (!record) return searchId;

  if (db) {
    try {
      const { error } = await db.client.from('ephemeral_search_sessions').insert({
        search_id: searchId,
        user_id: resolvedOwner,
        payload: record.searchResult,
        full_text_by_study_id: record.fullTextByStudyId,
        latest_synthesis: record.latestSynthesis,
        expires_at: new Date(record.expiresAt).toISOString(),
      });
      if (error && process.env.NODE_ENV !== 'test') {
        console.warn(
          `[PhysioResearch][SessionStore] Persistencia distribuida omitida (${error.message}); usando almacenamiento en memoria.`
        );
      }
    } catch (err) {
      if (process.env.NODE_ENV !== 'test') {
        console.warn(
          `[PhysioResearch][SessionStore] Error de red en persistencia distribuida: ${err instanceof Error ? err.message : 'desconocido'}`
        );
      }
    }
  } else if (process.env.NODE_ENV !== 'test' && isSupabaseConfigured()) {
    console.warn(
      '[PhysioResearch][SessionStore] Sesión efímera guardada en memory_fallback (anónimo o sin SUPABASE_SERVICE_ROLE_KEY).'
    );
  }

  return searchId;
}

export async function inspectServerSearchSessionAccessAsync(
  searchId: string,
  requesterUserId?: string | null
): Promise<ServerSearchAccessResult> {
  const now = Date.now();
  pruneExpired(now);

  const localRaw = store.get(searchId);
  if (localRaw) {
    if (localRaw.expiresAt <= now) {
      store.delete(searchId);
      return { status: 'not_found' };
    }
    if (!isAuthorizedForRecord(localRaw, requesterUserId)) {
      return { status: 'forbidden' };
    }
    return { status: 'ok', record: localRaw };
  }

  const db = await getDbStoreClient();
  if (!db) return { status: 'not_found' };

  const effectiveRequester =
    requesterUserId !== undefined ? requesterUserId : db.userId;

  try {
    const { data, error } = await db.client
      .from('ephemeral_search_sessions')
      .select(
        'search_id, user_id, payload, full_text_by_study_id, latest_synthesis, created_at, expires_at'
      )
      .eq('search_id', searchId)
      .maybeSingle();

    if (error || !data) return { status: 'not_found' };

    const expiresAt = new Date(data.expires_at as string).getTime();
    if (expiresAt <= Date.now()) {
      await db.client
        .from('ephemeral_search_sessions')
        .delete()
        .eq('search_id', searchId);
      return { status: 'not_found' };
    }

    const rowOwnerId = (data.user_id as string | null) ?? null;
    const rehydrated = buildSanitizedRecord(
      searchId,
      data.payload as SearchResponsePayload,
      (data.full_text_by_study_id as Record<string, FullTextSection[]>) ?? {},
      (data.latest_synthesis as SynthesisResponsePayload | null) ?? null,
      new Date(data.created_at as string).getTime(),
      rowOwnerId
    );
    rehydrated.expiresAt = expiresAt;
    store.set(searchId, rehydrated);

    if (!isAuthorizedForRecord(rehydrated, effectiveRequester)) {
      return { status: 'forbidden' };
    }
    return { status: 'ok', record: rehydrated };
  } catch {
    return { status: 'not_found' };
  }
}

export async function getServerSearchSessionAsync(
  searchId: string,
  requesterUserId?: string | null
): Promise<ServerSearchRecord | null> {
  const access = await inspectServerSearchSessionAccessAsync(
    searchId,
    requesterUserId
  );
  return access.status === 'ok' ? access.record : null;
}

export async function attachFullTextToServerSearchAsync(
  searchId: string,
  studyId: string,
  sections: FullTextSection[],
  provenance?: FullTextProvenance,
  requesterUserId?: string | null
): Promise<NormalizedStudy | null> {
  const access = await inspectServerSearchSessionAccessAsync(
    searchId,
    requesterUserId
  );
  if (access.status !== 'ok') return null;

  const updatedStudy = attachFullTextToServerSearch(
    searchId,
    studyId,
    sections,
    provenance,
    access.record.ownerUserId
  );
  if (!updatedStudy) return null;

  const entry = store.get(searchId);
  const db = await getDbStoreClient();
  if (db && entry) {
    try {
      const { error } = await db.client
        .from('ephemeral_search_sessions')
        .update({
          payload: entry.searchResult,
          full_text_by_study_id: entry.fullTextByStudyId,
        })
        .eq('search_id', searchId);
      if (error && process.env.NODE_ENV !== 'test') {
        console.warn(
          `[PhysioResearch][SessionStore] Error al sincronizar texto completo en Supabase: ${error.message}`
        );
      }
    } catch (err) {
      if (process.env.NODE_ENV !== 'test') {
        console.warn(
          `[PhysioResearch][SessionStore] Excepción al sincronizar texto completo: ${err instanceof Error ? err.message : 'desconocido'}`
        );
      }
    }
  }

  return updatedStudy;
}

export async function attachSynthesisToServerSearchAsync(
  searchId: string,
  synthesis: SynthesisResponsePayload,
  requesterUserId?: string | null
): Promise<boolean> {
  const access = await inspectServerSearchSessionAccessAsync(
    searchId,
    requesterUserId
  );
  if (access.status !== 'ok') return false;

  const ok = attachSynthesisToServerSearch(
    searchId,
    synthesis,
    access.record.ownerUserId
  );
  if (!ok) return false;

  const db = await getDbStoreClient();
  if (db) {
    try {
      const { error } = await db.client
        .from('ephemeral_search_sessions')
        .update({
          latest_synthesis: synthesis,
        })
        .eq('search_id', searchId);
      if (error && process.env.NODE_ENV !== 'test') {
        console.warn(
          `[PhysioResearch][SessionStore] Error al sincronizar síntesis en Supabase: ${error.message}`
        );
      }
    } catch (err) {
      if (process.env.NODE_ENV !== 'test') {
        console.warn(
          `[PhysioResearch][SessionStore] Excepción al sincronizar síntesis: ${err instanceof Error ? err.message : 'desconocido'}`
        );
      }
    }
  }

  return true;
}

export function getSessionStoreDiagnostics() {
  pruneExpired();
  return {
    inMemoryCount: store.size,
    distributedAdminAvailable: Boolean(createSupabaseAdminClient()),
    mode: createSupabaseAdminClient()
      ? ('supabase_service_role_and_memory' as const)
      : ('supabase_authenticated_rls_plus_memory_fallback' as const),
  };
}

export function clearServerSearchStoreForTest() {
  store.clear();
}
