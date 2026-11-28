import { API_BASE, ApiError } from './api';
import { authHeaders, expireSession } from './auth';
import { normalise } from './merge';
import type { AppState, Role } from './types';

// The merge rules live in one place so the probe can exercise the same code the
// app ships (see src/lib/merge.ts).
export { mergeStates, normalise } from './merge';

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

const REQUEST_TIMEOUT_MS = 12000;

/**
 * A request that never answers used to wait forever, which also left the "a push
 * is already running" flag set, so every later edit on that phone was dropped
 * until the app was reopened. A timeout turns a dead connection into an ordinary
 * error the next automatic retry recovers from. Older WebViews have no
 * AbortController, so they simply keep the old behaviour.
 */
function withTimeout(init: RequestInit): { init: RequestInit; done: () => void } {
  if (typeof AbortController !== 'function') return { init, done: () => undefined };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  return { init: { ...init, signal: controller.signal }, done: () => clearTimeout(timer) };
}

function unreachable(err: unknown): ApiError {
  const aborted = err instanceof Error && err.name === 'AbortError';
  return new ApiError(
    aborted
      ? 'The shared roster did not answer in time. It will try again.'
      : 'The shared roster could not be reached. It will try again.',
    0,
  );
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const timed = withTimeout({
    ...init,
    headers: { 'content-type': 'application/json', ...authHeaders(), ...(init?.headers ?? {}) },
    cache: 'no-store',
  });
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, timed.init);
  } catch (err) {
    throw unreachable(err);
  } finally {
    timed.done();
  }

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
  const timed = withTimeout({
    method: 'PUT',
    headers: { 'content-type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ baseRevision, state: normalise(state) }),
    cache: 'no-store',
  });
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/api/event/${encodeURIComponent(code)}`, timed.init);
  } catch (err) {
    throw unreachable(err);
  } finally {
    timed.done();
  }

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
