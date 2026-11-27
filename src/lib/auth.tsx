import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { API_BASE, ApiError } from './api';
import type { MemberStatus, Role } from './types';

const KEY = 'crusade-transport.auth.v1';

export interface Account {
  id: string;
  email: string;
  name: string;
}

export interface Session {
  token: string;
  user: Account;
}

/**
 * The sync engine reads the token through this module rather than React, so a
 * request always carries the account that is signed in right now.
 */
let current: Session | null = null;

export function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Session>;
    if (!parsed?.token || !parsed.user?.id) return null;
    current = { token: parsed.token, user: parsed.user as Account };
    return current;
  } catch {
    return null;
  }
}

export function saveSession(session: Session | null): void {
  current = session;
  try {
    if (session) localStorage.setItem(KEY, JSON.stringify(session));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked: the session lasts until the app is closed */
  }
  // The sync engine listens for this, so a different account is checked against
  // the shared roster immediately instead of at the next poll.
  window.dispatchEvent(new Event('crusade-transport.auth-changed'));
}

export const SESSION_EXPIRED = 'crusade-transport.session-expired';

/**
 * A revoked or expired session must not leave the shared roster on screen — an
 * admin resetting a password deletes every session — so drop it and let the app
 * show the sign-in screen. The guard keeps a 401 storm to one sign-out.
 */
export function expireSession(): void {
  if (!current) return;
  saveSession(null);
  window.dispatchEvent(new Event(SESSION_EXPIRED));
}

export function authHeaders(): Record<string, string> {
  return current ? { authorization: `Bearer ${current.token}` } : {};
}

/** Whether this device holds a session; signed out, there is nothing to sync. */
export function hasSession(): boolean {
  return current !== null;
}

async function call<T>(path: string, body?: unknown, method = 'POST'): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...authHeaders() },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) {
    throw new ApiError(
      data?.error ?? `That did not work (${response.status}).`,
      response.status,
      (data as unknown as Record<string, unknown> | null) ?? null,
    );
  }
  return data as T;
}

async function startSession(path: string, body: unknown): Promise<Session> {
  const result = await call<{ token: string; user: Account }>(path, body);
  const session = { token: result.token, user: result.user };
  saveSession(session);
  return session;
}

export function loginAccount(email: string, password: string): Promise<Session> {
  return startSession('/api/auth/login', { email, password });
}

export function registerAccount(name: string, email: string, password: string): Promise<Session> {
  return startSession('/api/auth/register', { name, email, password });
}

export async function logoutAccount(): Promise<void> {
  const token = current?.token;
  saveSession(null);
  if (!token) return;
  try {
    await fetch(`${API_BASE}/api/auth/logout`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
  } catch {
    /* the local session is gone; the server copy expires on its own */
  }
}

/** Your own password: needs the current one, and signs out your other devices. */
export async function changePassword(currentPassword: string, nextPassword: string): Promise<void> {
  await call<{ ok: boolean }>('/api/auth/password', {
    current: currentPassword,
    next: nextPassword,
  });
}

export interface EventMember {
  userId: string;
  name: string;
  email: string;
  role: Role;
  status: MemberStatus;
  joinedAt: string;
}

export async function listMembers(code: string): Promise<EventMember[]> {
  const response = await fetch(`${API_BASE}/api/event/${encodeURIComponent(code)}/members`, {
    headers: authHeaders(),
    cache: 'no-store',
  });
  const data = (await response.json().catch(() => null)) as
    | { members?: EventMember[]; error?: string }
    | null;
  if (!response.ok) {
    throw new ApiError(data?.error ?? 'Could not read who has access.', response.status);
  }
  return data?.members ?? [];
}

export async function setMemberRole(code: string, userId: string, role: Role): Promise<void> {
  await call<{ ok: boolean }>(
    `/api/event/${encodeURIComponent(code)}/members/${encodeURIComponent(userId)}`,
    { role },
    'PATCH',
  );
}

export async function approveMember(code: string, userId: string): Promise<void> {
  await call<{ ok: boolean }>(
    `/api/event/${encodeURIComponent(code)}/members/${encodeURIComponent(userId)}/approve`,
    {},
  );
}

export async function revokeMember(code: string, userId: string): Promise<void> {
  const response = await fetch(
    `${API_BASE}/api/event/${encodeURIComponent(code)}/members/${encodeURIComponent(userId)}`,
    { method: 'DELETE', headers: authHeaders(), cache: 'no-store' },
  );
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  if (!response.ok) {
    throw new ApiError(data?.error ?? 'Could not remove that person.', response.status);
  }
}

export async function issueResetCode(
  code: string,
  userId: string,
): Promise<{ code: string; minutes: number }> {
  return call<{ code: string; minutes: number }>(
    `/api/event/${encodeURIComponent(code)}/members/${encodeURIComponent(userId)}/reset-code`,
    {},
  );
}

interface AuthState {
  session: Session | null;
  user: Account | null;
  busy: boolean;
  error: string;
  signIn: (email: string, password: string) => Promise<boolean>;
  signUp: (name: string, email: string, password: string) => Promise<boolean>;
  resetPassword: (email: string, code: string, password: string) => Promise<boolean>;
  signOut: () => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(() => loadSession());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // A session the server no longer knows (reset elsewhere, or 30 days old) is
  // not a network problem: say so instead of showing a stale roster.
  useEffect(() => {
    const onExpired = () => {
      setSession(null);
      setError('Your session ended. Sign in again.');
    };
    window.addEventListener(SESSION_EXPIRED, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED, onExpired);
  }, []);

  const run = useCallback(async (action: () => Promise<Session>): Promise<boolean> => {
    setBusy(true);
    setError('');
    try {
      setSession(await action());
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Try again.');
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const signIn = useCallback(
    (email: string, password: string) => run(() => loginAccount(email, password)),
    [run],
  );

  const signUp = useCallback(
    (name: string, email: string, password: string) =>
      run(() => registerAccount(name, email, password)),
    [run],
  );

  const reset = useCallback(
    (email: string, code: string, password: string) =>
      run(() => startSession('/api/auth/reset', { email, code, password })),
    [run],
  );

  const signOut = useCallback(async () => {
    await logoutAccount();
    setSession(null);
    setError('');
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      session,
      user: session?.user ?? null,
      busy,
      error,
      signIn,
      signUp,
      resetPassword: reset,
      signOut,
      clearError: () => setError(''),
    }),
    [session, busy, error, signIn, signUp, reset, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
