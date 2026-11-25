import type { AppState, Family, MeetingSpot } from './types';

const META_KEY = 'crusade-transport.sync.v1';

/**
 * Where the shared roster lives. Empty on the website, where the API shares its
 * origin; the installed Android app serves its own bundled files from
 * https://localhost, so it is built (mode `capacitor`) with the public
 * deployment URL set and calls that instead.
 */
const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/+$/, '');

export interface SyncMeta {
  code: string;
  revision: number;
}

export type SyncStatus = 'local' | 'syncing' | 'synced' | 'offline' | 'error';

export function loadSyncMeta(): SyncMeta | null {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SyncMeta>;
    if (!parsed?.code || typeof parsed.revision !== 'number') return null;
    return { code: parsed.code, revision: parsed.revision };
  } catch {
    return null;
  }
}

export function saveSyncMeta(meta: SyncMeta | null): void {
  try {
    if (!meta) {
      localStorage.removeItem(META_KEY);
      return;
    }
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch {
    /* blocked storage: sharing simply will not survive a reload */
  }
}

const stamp = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

const tombstoneList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];

/** Puts every record in a known shape so two devices compare the same way. */
export function normalise(input: AppState): AppState {
  return {
    version: 1,
    settings: {
      ...input.settings,
      updatedAt: stamp(input.settings?.updatedAt),
    },
    families: (input.families ?? []).map((family) => ({
      ...family,
      updatedAt: stamp(family.updatedAt),
      removed: family.removed === true,
    })),
    spots: (input.spots ?? []).map((spot) => ({
      ...spot,
      updatedAt: stamp(spot.updatedAt),
      removed: spot.removed === true,
    })),
    messages: [...(input.messages ?? [])],
    messageTombstones: tombstoneList(input.messageTombstones),
  };
}

function mergeRecords<T extends { id: string; updatedAt?: number }>(
  local: T[],
  remote: T[],
): T[] {
  const records = new Map<string, T>();
  for (const record of local) records.set(record.id, record);
  for (const record of remote) {
    const existing = records.get(record.id);
    if (!existing) {
      records.set(record.id, record);
      continue;
    }
    if (stamp(record.updatedAt) > stamp(existing.updatedAt)) {
      records.set(record.id, record);
    }
  }
  return [...records.values()];
}

/**
 * Union of both copies. Records carry `updatedAt`, so the newest edit of a
 * household or landmark wins while edits to different households are kept.
 */
export function mergeStates(local: AppState, remote: AppState): AppState {
  const mine = normalise(local);
  const theirs = normalise(remote);

  const localSettings = stamp(mine.settings.updatedAt);
  const remoteSettings = stamp(theirs.settings.updatedAt);
  const settings =
    remoteSettings >= localSettings ? theirs.settings : mine.settings;

  const cleared = new Set<string>([
    ...(mine.messageTombstones ?? []),
    ...(theirs.messageTombstones ?? []),
  ]);
  const messages = new Map<string, AppState['messages'][number]>();
  for (const message of [...theirs.messages, ...mine.messages]) {
    if (cleared.has(message.id)) continue;
    messages.set(message.id, message);
  }

  return {
    version: 1,
    settings,
    families: mergeRecords<Family>(mine.families, theirs.families),
    spots: mergeRecords<MeetingSpot>(mine.spots, theirs.spots),
    messages: [...messages.values()].sort((a, b) => (a.at < b.at ? 1 : -1)),
    messageTombstones: [...cleared],
  };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    cache: 'no-store',
  });

  const body = (await response.json().catch(() => null)) as
    | (T & { error?: string })
    | null;

  if (!response.ok && !body) {
    throw new Error(`The shared roster could not be reached (${response.status}).`);
  }
  return body as T;
}

export async function createEvent(
  state: AppState,
): Promise<{ code: string; revision: number }> {
  const body = await request<{ code?: string; revision?: number; error?: string }>(
    '/api/event',
    { method: 'POST', body: JSON.stringify({ state: normalise(state) }) },
  );
  if (!body?.code || typeof body.revision !== 'number') {
    throw new Error(body?.error ?? 'Could not create a shared event.');
  }
  return { code: body.code, revision: body.revision };
}

export async function pullEvent(
  code: string,
): Promise<{ revision: number; state: AppState }> {
  const body = await request<{
    revision?: number;
    state?: AppState;
    error?: string;
  }>(`/api/event/${encodeURIComponent(code)}`, { method: 'GET' });
  if (typeof body?.revision !== 'number' || !body.state) {
    throw new Error(body?.error ?? 'Could not read the shared roster.');
  }
  return { revision: body.revision, state: body.state };
}

export type PushResult =
  | { ok: true; revision: number }
  | { ok: false; revision: number; state: AppState };

export async function pushState(
  code: string,
  baseRevision: number,
  state: AppState,
): Promise<PushResult> {
  const response = await fetch(`${API_BASE}/api/event/${encodeURIComponent(code)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ baseRevision, state: normalise(state) }),
    cache: 'no-store',
  });

  const body = (await response.json().catch(() => null)) as
    | {
        revision?: number;
        state?: AppState;
        conflict?: boolean;
        error?: string;
      }
    | null;

  if (response.status === 409 && body?.state && typeof body.revision === 'number') {
    return { ok: false, revision: body.revision, state: body.state };
  }
  if (!response.ok || typeof body?.revision !== 'number') {
    throw new Error(body?.error ?? `Could not save to the shared roster (${response.status}).`);
  }
  return { ok: true, revision: body.revision };
}
