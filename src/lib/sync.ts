import { API_BASE, ApiError } from './api';
import { authHeaders, expireSession } from './auth';
import type { AppState, Family, MeetingSpot, Role } from './types';

const META_KEY = 'crusade-transport.sync.v1';
const LEFT_KEY = 'crusade-transport.sync.left.v1';
const PENDING_KEY = 'crusade-transport.sync.pending.v1';

/** A code this account has asked to join, waiting for an admin to approve it. */
export interface PendingJoin {
  code: string;
  userId: string;
}

export interface SyncMeta {
  code: string;
  revision: number;
  /** This account's role on the event, once it has joined. */
  role?: Role;
}

export type SyncStatus = 'local' | 'syncing' | 'synced' | 'offline' | 'error';

export function loadSyncMeta(): SyncMeta | null {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SyncMeta>;
    if (!parsed?.code || typeof parsed.revision !== 'number') return null;
    return {
      code: parsed.code,
      revision: parsed.revision,
      role: parsed.role === 'admin' || parsed.role === 'member' ? parsed.role : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * The code this phone stopped sharing. The list stays on the device, but it is
 * still that event's roster, so joining a different code must replace it rather
 * than merge one event's families into another.
 */
export function loadLeftCode(): string | null {
  try {
    const value = localStorage.getItem(LEFT_KEY);
    return value && /^[A-Z0-9]{6}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

export function saveLeftCode(code: string | null): void {
  try {
    if (code) localStorage.setItem(LEFT_KEY, code);
    else localStorage.removeItem(LEFT_KEY);
  } catch {
    /* blocked storage: a later join may then merge the old list */
  }
}

export function loadPendingJoin(): PendingJoin | null {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingJoin>;
    if (!parsed?.code || !parsed.userId || !/^[A-Z0-9]{6}$/.test(parsed.code)) return null;
    return { code: parsed.code, userId: parsed.userId };
  } catch {
    return null;
  }
}

export function savePendingJoin(pending: PendingJoin | null): void {
  try {
    if (pending) localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    else localStorage.removeItem(PENDING_KEY);
  } catch {
    /* blocked storage: the wait simply is not remembered after a reload */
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

function mergeRecords<T extends { id: string; updatedAt?: number; removed?: boolean }>(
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
    // A deletion arrives as the record itself, marked `removed`, and outranks
    // any live copy whatever the times say: two devices used to settle a
    // removal by comparing wall clocks, so a phone running a few minutes fast
    // kept bringing its copy back.
    if (existing.removed !== true && record.removed === true) {
      records.set(record.id, record);
      continue;
    }
    if (existing.removed === true) continue;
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
    headers: { 'content-type': 'application/json', ...authHeaders(), ...(init?.headers ?? {}) },
    cache: 'no-store',
  });

  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;

  // A 401 on a roster call means the token is gone, not that a password was
  // wrong, so the app has to go back to the sign-in screen.
  if (response.status === 401) expireSession();
  if (!response.ok) {
    throw new ApiError(
      body?.error ?? `The shared roster could not be reached (${response.status}).`,
      response.status,
      (body as unknown as Record<string, unknown> | null) ?? null,
    );
  }
  return body as T;
}

export async function createEvent(
  state: AppState,
): Promise<{ code: string; revision: number; role: Role }> {
  const body = await request<{ code?: string; revision?: number; error?: string }>(
    '/api/event',
    { method: 'POST', body: JSON.stringify({ state: normalise(state) }) },
  );
  if (!body?.code || typeof body.revision !== 'number') {
    throw new Error(body?.error ?? 'Could not create a shared event.');
  }
  // Whoever creates an event is its admin, so the app can unlock admin controls.
  return { code: body.code, revision: body.revision, role: 'admin' };
}

export async function pullEvent(
  code: string,
): Promise<{ revision: number; state: AppState; role?: Role }> {
  const body = await request<{
    revision?: number;
    state?: AppState;
    role?: Role;
    error?: string;
  }>(`/api/event/${encodeURIComponent(code)}`, { method: 'GET' });
  if (typeof body?.revision !== 'number' || !body.state) {
    throw new Error(body?.error ?? 'Could not read the shared roster.');
  }
  return { revision: body.revision, state: body.state, role: body.role };
}

/**
 * Joining is what asks for access. The server records the request, and either
 * admits this account (the first claimer of an unclaimed code becomes its admin)
 * or leaves it `pending` until an admin on that event approves it.
 */
export async function joinEvent(
  code: string,
): Promise<{ status: 'active' | 'pending'; role?: Role; claimed: boolean }> {
  const body = await request<{
    role?: Role;
    status?: 'active' | 'pending';
    claimed?: boolean;
    error?: string;
  }>(`/api/event/${encodeURIComponent(code)}/join`, { method: 'POST' });
  if (body?.status !== 'active' && body?.status !== 'pending') {
    throw new Error(body?.error ?? 'Could not join that shared event.');
  }
  if (body.status === 'active' && body.role !== 'admin' && body.role !== 'member') {
    throw new Error('The server did not say what this account may do on that event.');
  }
  return { status: body.status, role: body.role, claimed: body.claimed === true };
}

/** Whether a join request has been approved yet. Reads no roster. */
export async function joinStatus(
  code: string,
): Promise<{ status: 'none' | 'active' | 'pending'; role?: Role }> {
  const body = await request<{ status?: 'none' | 'active' | 'pending'; role?: Role; error?: string }>(
    `/api/event/${encodeURIComponent(code)}/join`,
    { method: 'GET' },
  );
  const status = body?.status;
  if (status !== 'none' && status !== 'active' && status !== 'pending') {
    throw new Error(body?.error ?? 'Could not check that join request.');
  }
  return { status, role: body.role };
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
    headers: { 'content-type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ baseRevision, state: normalise(state) }),
    cache: 'no-store',
  });

  if (response.status === 401) expireSession();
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
    throw new ApiError(
      body?.error ?? `Could not save to the shared roster (${response.status}).`,
      response.status,
      (body as unknown as Record<string, unknown> | null) ?? null,
    );
  }
  return { ok: true, revision: body.revision };
}
