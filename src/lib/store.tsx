import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { hasSession, loadSession } from './auth';
import { detectIntent } from './whatsapp';
import { emptyState, isSampleRoster, seedState, uid } from './seed';
import { ApiError } from './api';
import {
  createEvent,
  joinEvent,
  joinStatus,
  loadLeftCode,
  loadPendingJoin,
  loadSyncMeta,
  mergeStates,
  normalise,
  pullEvent,
  pushState,
  saveLeftCode,
  savePendingJoin,
  saveSyncMeta,
  type PendingJoin,
  type SyncMeta,
  type SyncStatus,
} from './sync';
import { nextSeq, seqOf } from './merge';
import type {
  AppState,
  Attendance,
  Family,
  HomeState,
  InboxMessage,
  Intent,
  MeetingSpot,
  Member,
  Role,
  Settings,
} from './types';

const KEY = 'crusade-transport.v1';

/** Marks a message as gone for good, so a merge cannot bring it back. */
const tombstonedMessages = (current: AppState, id: string): string[] => [
  ...(current.messageTombstones ?? []).filter((other) => other !== id),
  id,
];

/** A join request belongs to the account that sent it, not to the phone. */
function pendingJoinForThisAccount(): PendingJoin | null {
  const saved = loadPendingJoin();
  return saved && saved.userId === loadSession()?.user.id ? saved : null;
}

function load(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return seedState();
    const parsed = JSON.parse(raw) as Partial<AppState>;
    if (!parsed || !Array.isArray(parsed.families)) return seedState();
    const base = seedState();
    return {
      version: 1,
      settings: { ...base.settings, ...(parsed.settings ?? {}) },
      families: parsed.families,
      spots: Array.isArray(parsed.spots) ? parsed.spots : [],
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      // Kept across reloads, otherwise a pull would bring an undone message back.
      messageTombstones: Array.isArray(parsed.messageTombstones)
        ? parsed.messageTombstones.filter((id): id is string => typeof id === 'string')
        : [],
    };
  } catch {
    return seedState();
  }
}

export interface PersonRow {
  family: Family;
  member: Member;
}

export interface SyncInfo {
  code: string | null;
  status: SyncStatus;
  /** There are local changes that have not reached the server yet. */
  pending: boolean;
  lastSyncedAt?: number;
  error: string;
  /** Something worth saying about the last join, e.g. sample data set aside. */
  notice: string;
  /** This account's role on the shared event, or null on a device-only list. */
  role: Role | null;
  /** The device holds a code this account has not claimed yet. */
  needsClaim: boolean;
  /**
   * The code this phone stopped sharing but still holds the list from, so the
   * screen can warn that joining another code replaces that list.
   */
  leftCode: string | null;
  /** A code this account asked to join and is still waiting for approval on. */
  pendingCode: string | null;
}

/** The calls that move this device between shared rosters. */
interface SyncActions {
  createSharedEvent: () => Promise<void>;
  /** Joins a code, moving this device off any code it already holds. */
  joinSharedEvent: (code: string) => Promise<void>;
  /** Claims the code this device already holds, after the user confirms. */
  claimSharedEvent: () => Promise<void>;
  /** Asks the server whether an admin has approved the waiting request. */
  checkPendingJoin: () => Promise<void>;
  /** Stops waiting on this phone; the request itself stays with the admin. */
  cancelPendingJoin: () => void;
  /** Stops sharing: the list stays on this phone as a device-only roster. */
  leaveSharedEvent: () => void;
  syncNow: () => Promise<void>;
  /**
   * Reads the roster even when this device thinks the revision has not moved,
   * then sends anything still waiting here. Used by the Refresh button and by
   * pulling the page down.
   */
  refreshNow: () => Promise<void>;
}

interface Store extends SyncActions {
  state: AppState;
  people: PersonRow[];
  update: (mutator: (state: AppState) => AppState) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  saveFamily: (family: Family) => void;
  deleteFamily: (id: string) => void;
  setAttendance: (familyId: string, memberId: string, attendance: Attendance) => void;
  setHomeState: (familyId: string, memberId: string, homeState: HomeState) => void;
  markEveryoneReady: () => void;
  saveSpot: (spot: MeetingSpot) => void;
  deleteSpot: (id: string) => void;
  logMessage: (input: {
    familyId: string;
    memberId?: string;
    text: string;
    from?: string;
  }) => InboxMessage | undefined;
  undoMessage: (id: string) => void;
  deleteMessage: (id: string) => void;
  replaceState: (next: AppState) => void;
  resetDemo: () => void;
  clearAll: () => void;
  sync: SyncInfo;
}

const StoreContext = createContext<Store | null>(null);

const NowContext = createContext(Date.now());

/**
 * The clock lives apart from the roster. Ticking once a minute re-renders only
 * the two screens that show relative times, not every list on the phone.
 */
export function NowProvider({ children }: { children: ReactNode }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return <NowContext.Provider value={now}>{children}</NowContext.Provider>;
}

export function useNow(): number {
  return useContext(NowContext);
}

/** Bumps a record so its edit outranks every copy already on other phones. */
function touched<T extends { seq?: number }>(record: T): T {
  return { ...record, seq: nextSeq(record), updatedAt: Date.now() };
}

/** A person edited on their own, so two people in one household do not collide. */
function touchedMember(member: Member): Member {
  return { ...member, seq: nextSeq(member) };
}

/** Whether two copies of a person differ in anything but the merge counter. */
function sameMember(a: Member, b: Member): boolean {
  const shape = (member: Member) => JSON.stringify({ ...member, seq: 0 });
  return shape(a) === shape(b);
}

/** A household's own counter stays ahead of the people it carries. */
function touchedFamily(family: Family, members: Member[] = family.members): Family {
  let highest = seqOf(family);
  for (const member of members) highest = Math.max(highest, seqOf(member));
  return { ...family, members, seq: highest + 1, updatedAt: Date.now() };
}

function applyIntent(
  family: Family,
  memberId: string | undefined,
  intent: Intent,
): { members: Member[]; note: string } {
  if (intent === 'unknown') {
    return { members: family.members, note: 'Saved only — the message was unclear' };
  }
  const targets = memberId
    ? family.members.filter((m) => m.id === memberId)
    : family.members;
  const members = family.members.map((m) => {
    if (!targets.some((t) => t.id === m.id)) return m;
    switch (intent) {
      case 'arrived':
        return m.attendance === 'arrived'
          ? m
          : touchedMember({ ...m, attendance: 'arrived' as Attendance });
      case 'ready':
        return m.attendance === 'arrived' && m.homeState === 'ready'
          ? m
          : touchedMember({
              ...m,
              attendance: 'arrived' as Attendance,
              homeState: 'ready' as HomeState,
            });
      case 'going':
        return m.attendance === 'arrived'
          ? m
          : touchedMember({ ...m, attendance: 'going' as Attendance });
      case 'declined':
        return m.attendance === 'not_going'
          ? m
          : touchedMember({ ...m, attendance: 'not_going' as Attendance });
      default:
        return m;
    }
  });
  const names = targets.map((t) => t.name || 'Unnamed').join(', ');
  const note =
    intent === 'arrived'
      ? `${names} marked as arrived`
      : intent === 'ready'
        ? `${names} marked ready to go home`
        : intent === 'going'
          ? `${names} marked as still coming`
          : `${names} marked as not coming`;
  return { members, note };
}

/**
 * Keeps this device and a shared D1-backed roster in step.
 *
 * Local edits are always written to localStorage first, so the app is fully
 * usable offline; the engine pushes a debounced copy when it can reach the
 * server and pulls on an interval, merging rather than overwriting.
 */
function useSharedRoster(
  state: AppState,
  setState: Dispatch<SetStateAction<AppState>>,
): SyncActions & { sync: SyncInfo } {
  const [meta, setMeta] = useState<SyncMeta | null>(() => loadSyncMeta());
  const [status, setStatus] = useState<SyncStatus>(() => (loadSyncMeta() ? 'synced' : 'local'));
  const [pending, setPending] = useState(false);
  const [leftCode, setLeftCode] = useState<string | null>(loadLeftCode);
  const [pendingJoin, setPendingJoin] = useState<PendingJoin | null>(pendingJoinForThisAccount);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | undefined>(undefined);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [needsClaim, setNeedsClaim] = useState(false);

  const metaRef = useRef<SyncMeta | null>(meta);
  const pendingJoinRef = useRef<PendingJoin | null>(pendingJoin);
  const stateRef = useRef(state);
  const pushedRef = useRef('');
  const pulledRef = useRef(false);
  const inflightRef = useRef(false);
  const pendingRef = useRef(false);
  const timerRef = useRef<number | undefined>(undefined);

  // Pending is read by the poll timer as well as rendered, so both follow one
  // setter instead of drifting apart.
  const markPending = useCallback((value: boolean) => {
    pendingRef.current = value;
    setPending(value);
  }, []);

  const rememberLeft = useCallback((code: string | null) => {
    saveLeftCode(code);
    setLeftCode(code);
  }, []);

  const rememberPendingJoin = useCallback((next: PendingJoin | null) => {
    pendingJoinRef.current = next;
    savePendingJoin(next);
    setPendingJoin(next);
  }, []);

  const applyMeta = useCallback((next: SyncMeta | null) => {
    metaRef.current = next;
    setMeta(next);
    saveSyncMeta(next);
  }, []);

  const pushNow = useCallback(async (): Promise<void> => {
    const current = metaRef.current;
    if (!current || inflightRef.current) return;

    const snapshot = normalise(stateRef.current);
    const serialized = JSON.stringify(snapshot);
    if (serialized === pushedRef.current) {
      markPending(false);
      return;
    }

    inflightRef.current = true;
    setStatus('syncing');
    try {
      const result = await pushState(current.code, current.revision, snapshot);
      // The phone may have switched to another code while this was in flight; the
      // answer belongs to the code we just left, so it must not touch the new one.
      if (metaRef.current?.code !== current.code) return;
      if (result.ok) {
        pushedRef.current = serialized;
        applyMeta({ ...current, revision: result.revision });
        setStatus('synced');
        setLastSyncedAt(Date.now());
        setError('');
        markPending(false);
      } else {
        const remote = normalise(result.state);
        const merged = mergeStates(stateRef.current, result.state);
        pushedRef.current = JSON.stringify(remote);
        stateRef.current = merged;
        setState(merged);
        applyMeta({ ...current, revision: result.revision });
        setStatus('synced');
        setLastSyncedAt(Date.now());
        markPending(JSON.stringify(merged) !== JSON.stringify(remote));
      }
    } catch (err) {
      if (metaRef.current?.code !== current.code) return;
      if (err instanceof ApiError && err.status === 403) {
        if (err.data?.pending === true) {
          // The account is on the event but not approved yet, so there is
          // nothing to push and nothing to explain away.
          rememberPendingJoin({ code: current.code, userId: loadSession()?.user.id ?? '' });
          setNeedsClaim(false);
          setStatus('synced');
          setError('');
          return;
        }
        setNeedsClaim(true);
      }
      setStatus(navigator.onLine === false ? 'offline' : 'error');
      setError(err instanceof Error ? err.message : 'Could not reach the shared roster.');
      markPending(true);
    } finally {
      inflightRef.current = false;
      if (JSON.stringify(normalise(stateRef.current)) !== pushedRef.current) {
        window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => {
          void pushNow();
        }, 1500);
      }
    }
  }, [applyMeta, markPending, rememberPendingJoin, setState]);

  const pullNow = useCallback(async (force = false): Promise<boolean> => {
    const current = metaRef.current;
    if (!current) return false;
    // A waiting request has no roster to read yet; asking again would only 403.
    if (pendingJoinRef.current?.code === current.code) return false;
    try {
      const remote = await pullEvent(current.code);
      // A switch to another code while this poll was in flight must not write the
      // old code's roster, or the old code, back over the new one.
      if (metaRef.current?.code !== current.code) return false;
      // A pull that worked means this device may push again, even when the first
      // attempt after opening the app failed and left pushes switched off.
      pulledRef.current = true;
      // A poll usually finds the revision it left behind. Merging and
      // re-serialising the whole roster every 15 seconds is wasted work on a
      // slow phone, so only do it when the server actually moved.
      if (!force && pushedRef.current && remote.revision === current.revision) {
        if (remote.role && remote.role !== current.role) {
          applyMeta({ ...current, role: remote.role });
        }
        setStatus('synced');
        setLastSyncedAt(Date.now());
        setError('');
        return true;
      }
      const remoteJson = JSON.stringify(normalise(remote.state));
      const merged = mergeStates(stateRef.current, remote.state);
      pushedRef.current = remoteJson;
      if (JSON.stringify(merged) !== JSON.stringify(normalise(stateRef.current))) {
        stateRef.current = merged;
        setState(merged);
      }
      applyMeta({
        ...current,
        revision: Math.max(current.revision, remote.revision),
        role: remote.role ?? current.role,
      });
      setStatus('synced');
      setLastSyncedAt(Date.now());
      setError('');
      return true;
    } catch (err) {
      if (metaRef.current?.code !== current.code) return false;
      if (err instanceof ApiError && err.status === 403) {
        if (err.data?.pending === true) {
          rememberPendingJoin({ code: current.code, userId: loadSession()?.user.id ?? '' });
          setNeedsClaim(false);
          setStatus('synced');
          setError('');
          return false;
        }
        // Claiming is deliberately explicit. The first person to claim an
        // unclaimed code becomes its admin, so that must never happen as a
        // background side effect of a poll.
        setNeedsClaim(true);
        // The role belonged to whoever was signed in before, so drop it rather
        // than label this account "Admin" on a code it has not claimed.
        applyMeta({ ...current, role: undefined });
        setStatus('error');
        setError(`This account has not claimed ${current.code} yet.`);
        return false;
      }
      setStatus(navigator.onLine === false ? 'offline' : 'error');
      setError(err instanceof Error ? err.message : 'Could not reach the shared roster.');
      return false;
    }
  }, [applyMeta, rememberPendingJoin, setState]);

  const createSharedEvent = useCallback(async (): Promise<void> => {
    setStatus('syncing');
    setError('');
    setNotice('');
    try {
      const snapshot = normalise(stateRef.current);
      const created = await createEvent(snapshot);
      pushedRef.current = JSON.stringify(snapshot);
      pulledRef.current = true;
      applyMeta({ code: created.code, revision: created.revision, role: created.role });
      rememberLeft(null);
      setStatus('synced');
      setLastSyncedAt(Date.now());
      markPending(false);
    } catch (err) {
      setStatus('error');
      setError(err instanceof Error ? err.message : 'Could not create a shared event.');
    }
  }, [applyMeta, markPending, rememberLeft]);

  /**
   * Takes this phone onto an event's roster, once the server has admitted the
   * account. A phone that already holds another code, or the sample households,
   * adopts the event's list instead of merging two events together.
   */
  const adoptEvent = useCallback(
    async (
      code: string,
      role: Role,
      claimed: boolean,
      previous: string | null,
    ): Promise<void> => {
      const switching = previous !== null && previous !== code;
      const sampleOnly = isSampleRoster(stateRef.current);
      const replaced = switching || sampleOnly;
      const remote = await pullEvent(code);
      const remoteState = normalise(remote.state);
      const remoteJson = JSON.stringify(remoteState);
      const merged = replaced ? remoteState : mergeStates(stateRef.current, remote.state);
      pushedRef.current = remoteJson;
      stateRef.current = merged;
      setState(merged);
      pulledRef.current = true;
      applyMeta({ code, revision: remote.revision, role });
      rememberLeft(null);
      setStatus('synced');
      setLastSyncedAt(Date.now());
      markPending(!replaced && JSON.stringify(merged) !== remoteJson);
      setNeedsClaim(false);
      setError('');
      const notes: string[] = [];
      if (claimed) {
        notes.push(
          role === 'admin'
            ? `You claimed ${code}, so you are its admin.`
            : `Joined ${code} as a user.`,
        );
      }
      if (switching) {
        notes.push(`This phone now follows ${code}. Nothing on ${previous} was changed.`);
      }
      if (sampleOnly) {
        notes.push(
          'The sample households on this device were not added to the shared roster — you are looking at the real list now.',
        );
      }
      setNotice(notes.join(' '));
    },
    [applyMeta, markPending, rememberLeft, setState],
  );

  const joinSharedEvent = useCallback(
    async (raw: string): Promise<void> => {
      const code = raw.trim().toUpperCase();
      if (!/^[A-Z0-9]{6}$/.test(code)) {
        setStatus('error');
        setError('A code is 6 letters or numbers, like 7KQ4MP.');
        return;
      }
      setStatus('syncing');
      setError('');
      setNotice('');
      // The code this phone is on, or the one it stopped sharing but still holds
      // the list from: either way that list belongs to another event.
      const previous = metaRef.current?.code ?? leftCode;
      try {
        const joined = await joinEvent(code);
        if (joined.status === 'pending') {
          // Nothing on this phone changes yet: the roster stays behind the
          // admin's approval, and this list (if any) keeps syncing as before.
          rememberPendingJoin({ code, userId: loadSession()?.user.id ?? '' });
          setStatus(metaRef.current ? 'synced' : 'local');
          setNotice(
            `Request sent to ${code}. An admin on it approves each new phone before the roster opens here; this screen switches over by itself once they do.`,
          );
          return;
        }
        rememberPendingJoin(null);
        await adoptEvent(code, joined.role ?? 'member', joined.claimed, previous);
      } catch (err) {
        setStatus('error');
        setError(err instanceof Error ? err.message : 'Could not open that shared event.');
      }
    },
    [adoptEvent, leftCode, rememberPendingJoin],
  );

  const claimSharedEvent = useCallback(async (): Promise<void> => {
    const current = metaRef.current;
    if (!current) return;
    setStatus('syncing');
    setError('');
    try {
      const joined = await joinEvent(current.code);
      if (joined.status === 'pending') {
        rememberPendingJoin({ code: current.code, userId: loadSession()?.user.id ?? '' });
        // The role belonged to whoever was signed in before; this account has
        // not been approved yet.
        applyMeta({ ...current, role: undefined });
        setNeedsClaim(false);
        setStatus('synced');
        setNotice(
          `Request sent to ${current.code}. An admin on it must approve this account before it can read the roster.`,
        );
        return;
      }
      rememberPendingJoin(null);
      applyMeta({ ...current, role: joined.role });
      setNeedsClaim(false);
      setNotice(
        joined.claimed
          ? joined.role === 'admin'
            ? `You claimed ${current.code}, so you are its admin.`
            : `You joined ${current.code} as a user.`
          : `Back on ${current.code}.`,
      );
      await pullNow();
    } catch (err) {
      setStatus('error');
      setError(err instanceof Error ? err.message : 'Could not claim that code.');
    }
  }, [applyMeta, pullNow, rememberPendingJoin]);

  /**
   * Polled while a request waits, so an approved phone switches over without
   * anyone having to press a button. It reads no roster until the answer is yes.
   */
  const checkPendingJoin = useCallback(async (): Promise<void> => {
    const pending = pendingJoinRef.current;
    if (!pending || !hasSession()) return;
    try {
      const answer = await joinStatus(pending.code);
      if (pendingJoinRef.current?.code !== pending.code) return;
      if (answer.status === 'active') {
        rememberPendingJoin(null);
        const previous = metaRef.current?.code ?? loadLeftCode();
        await adoptEvent(pending.code, answer.role ?? 'member', false, previous);
        setNotice(`An admin approved this account on ${pending.code}. You are on that roster now.`);
      } else if (answer.status === 'none') {
        rememberPendingJoin(null);
        setError('');
        setNotice(
          `The request to join ${pending.code} is no longer waiting. Ask an admin on it to approve you.`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not check the join request.');
    }
  }, [adoptEvent, rememberPendingJoin]);

  const cancelPendingJoin = useCallback((): void => {
    const pending = pendingJoinRef.current;
    // When the phone was already following that code, stopping the wait also
    // stops the poll that would otherwise find the request again.
    if (pending && metaRef.current?.code === pending.code) {
      rememberLeft(pending.code);
      applyMeta(null);
      pulledRef.current = false;
      pushedRef.current = '';
      setStatus('local');
      markPending(false);
      setNeedsClaim(false);
    }
    rememberPendingJoin(null);
    setNotice(
      'Stopped waiting on this phone. The admin can still approve the request; if they do, join the code again to switch over.',
    );
  }, [applyMeta, markPending, rememberLeft, rememberPendingJoin]);

  const leaveSharedEvent = useCallback((): void => {
    // The list stays on this phone, but it is still that event's roster, so a
    // later join to a different code has to replace it instead of merging it.
    rememberLeft(metaRef.current?.code ?? null);
    applyMeta(null);
    pulledRef.current = false;
    pushedRef.current = '';
    setStatus('local');
    markPending(false);
    setError('');
    setNotice('');
    setNeedsClaim(false);
    setLastSyncedAt(undefined);
  }, [applyMeta, markPending, rememberLeft]);

  const syncNow = useCallback(async (): Promise<void> => {
    await pullNow();
    await pushNow();
  }, [pullNow, pushNow]);

  const refreshNow = useCallback(async (): Promise<void> => {
    await pullNow(true);
    await pushNow();
  }, [pullNow, pushNow]);

  // Signing in, out or up changes who may read this code, so re-check at once.
  // A pending request belongs to one account, so another account drops it.
  useEffect(() => {
    const onAuthChange = () => {
      rememberPendingJoin(pendingJoinForThisAccount());
      void syncNow();
    };
    window.addEventListener('crusade-transport.auth-changed', onAuthChange);
    return () => window.removeEventListener('crusade-transport.auth-changed', onAuthChange);
  }, [rememberPendingJoin, syncNow]);

  // Debounced push after any local edit.
  useEffect(() => {
    stateRef.current = state;
    // Having a code is enough to try sending. Requiring a successful pull first
    // is what silently dropped an edit when that first read failed: the list
    // looked saved on the phone and never left it. A stale base revision is
    // refused by the server with a 409 carrying its copy, which pushNow merges,
    // so an early push cannot overwrite a newer roster.
    if (!metaRef.current) return;

    const serialized = JSON.stringify(normalise(state));
    if (serialized === pushedRef.current) {
      markPending(false);
      return;
    }

    markPending(true);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      void pushNow();
    }, 1200);
    return () => window.clearTimeout(timerRef.current);
  }, [state, pushNow]);

  // Pull once when a code is set, then poll while the app is on screen.
  const code = meta?.code ?? null;
  useEffect(() => {
    if (!code) {
      pulledRef.current = false;
      pushedRef.current = '';
      return;
    }

    let cancelled = false;
    // Read the server, then send anything still waiting here. A pull that works
    // also reopens pushing, so a device whose first attempt failed recovers.
    const refresh = async () => {
      if (cancelled || !hasSession()) return;
      // After a reload this device may hold edits it never managed to send.
      const first = !pushedRef.current;
      if (!(await pullNow())) return;
      if (pendingRef.current || first) await pushNow();
    };
    void refresh();

    const poll = window.setInterval(() => {
      // Deliberately no `navigator.onLine` test here. Inside the installed
      // Android app that property only repeats what the WebView was told by
      // hand, so it can sit on "offline" and switch syncing off for good. A
      // request that cannot go out fails on its own and shows as offline.
      if (document.visibilityState !== 'visible') return;
      // Signed out, every request would only 401: wait for a sign-in.
      if (!hasSession()) return;
      void refresh();
    }, 15_000);

    // Coming back to the app is exactly when its owner looks at the list, so
    // read the roster at once instead of up to fifteen seconds later.
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        // Background timers are throttled, so a finished edit is sent now
        // rather than left waiting until the app is opened again.
        if (pendingRef.current) void pushNow();
        return;
      }
      void refresh();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onVisibility);
    window.addEventListener('online', onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onVisibility);
      window.removeEventListener('online', onVisibility);
    };
  }, [code, pullNow, pushNow]);

  // A waiting phone checks its own request, so approval lands on its own while
  // the screen is open. This call is not rate limited and reads no roster.
  useEffect(() => {
    if (!pendingJoin) return;
    let cancelled = false;
    const tick = () => {
      if (cancelled || !hasSession()) return;
      void checkPendingJoin();
    };
    tick();
    const timer = window.setInterval(tick, 15_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onVisibility);
    };
  }, [pendingJoin, checkPendingJoin]);

  const sync = useMemo<SyncInfo>(
    () => ({
      code: meta?.code ?? null,
      status,
      pending,
      lastSyncedAt,
      error,
      notice,
      role: meta?.role ?? null,
      needsClaim,
      leftCode,
      pendingCode: pendingJoin?.code ?? null,
    }),
    [meta, status, pending, lastSyncedAt, error, notice, needsClaim, leftCode, pendingJoin],
  );

  // One stable object, so a sync status change does not hand every screen a new
  // store and re-render the whole app.
  return useMemo(
    () => ({
      sync,
      createSharedEvent,
      joinSharedEvent,
      claimSharedEvent,
      checkPendingJoin,
      cancelPendingJoin,
      leaveSharedEvent,
      syncNow,
      refreshNow,
    }),
    [
      sync,
      createSharedEvent,
      joinSharedEvent,
      claimSharedEvent,
      checkPendingJoin,
      cancelPendingJoin,
      leaveSharedEvent,
      syncNow,
      refreshNow,
    ],
  );
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppState>(() => load());

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* storage can be full or blocked; the app keeps working in memory */
    }
  }, [state]);

  const roster = useSharedRoster(state, setState);

  // Removed households and landmarks stay in storage as tombstones so the
  // deletion survives a merge with another device, but never reach the screens.
  const visible = useMemo<AppState>(
    () => ({
      ...state,
      // Removed people stay in storage as tombstones but never reach a screen.
      families: state.families
        .filter((family) => !family.removed)
        .map((family) =>
          family.members.some((member) => member.gone === true)
            ? { ...family, members: family.members.filter((member) => member.gone !== true) }
            : family,
        ),
      spots: state.spots.filter((spot) => !spot.removed),
    }),
    [state],
  );

  const store = useMemo<Store>(() => {
    const update = (mutator: (current: AppState) => AppState) => setState(mutator);

    const people: PersonRow[] = [];
    for (const family of visible.families) {
      for (const member of family.members) people.push({ family, member });
    }

    return {
      state: visible,
      people,
      update,
      updateSettings: (patch) =>
        setState((current) => ({
          ...current,
          settings: {
            ...current.settings,
            ...patch,
            seq: nextSeq(current.settings),
            updatedAt: Date.now(),
          },
        })),
      saveFamily: (family) =>
        setState((current) => {
          const previous = current.families.find((f) => f.id === family.id);
          const keep = new Set(family.members.map((member) => member.id));
          // Only a person who actually changed gets a new counter; bumping one
          // who did not would let a stale copy outrank a newer edit elsewhere.
          const members = family.members.map((member) => {
            const before = previous?.members.find((m) => m.id === member.id);
            return before && sameMember(before, member)
              ? { ...member, gone: false }
              : touchedMember({ ...member, gone: false });
          });
          // A person taken out in the editor stays as a tombstone, so a merge
          // with another phone cannot bring them back.
          for (const member of previous?.members ?? []) {
            if (keep.has(member.id) || member.gone === true) continue;
            members.push({ ...member, gone: true, seq: nextSeq(member) });
          }
          const next = touchedFamily({ ...family, removed: false }, members);
          const exists = current.families.some((f) => f.id === family.id);
          return {
            ...current,
            families: exists
              ? current.families.map((f) => (f.id === family.id ? next : f))
              : [next, ...current.families],
          };
        }),
      deleteFamily: (id) =>
        setState((current) => ({
          ...current,
          families: current.families.map((f) =>
            f.id === id ? touched({ ...f, removed: true }) : f,
          ),
        })),
      setAttendance: (familyId, memberId, attendance) =>
        setState((current) => ({
          ...current,
          families: current.families.map((f) => {
            if (f.id !== familyId) return f;
            return touchedFamily(
              f,
              f.members.map((m) =>
                m.id === memberId
                  ? touchedMember({
                      ...m,
                      attendance,
                      homeState: attendance === 'not_going' ? 'pending' : m.homeState,
                    })
                  : m,
              ),
            );
          }),
        })),
      setHomeState: (familyId, memberId, homeState) =>
        setState((current) => ({
          ...current,
          families: current.families.map((f) => {
            if (f.id !== familyId) return f;
            return touchedFamily(
              f,
              f.members.map((m) =>
                m.id === memberId ? touchedMember({ ...m, homeState }) : m,
              ),
            );
          }),
        })),
      markEveryoneReady: () =>
        setState((current) => ({
          ...current,
          families: current.families.map((f) =>
            touchedFamily(
              f,
              f.members.map((m) => {
                if (m.attendance !== 'arrived' && m.attendance !== 'going') return m;
                if (m.attendance === 'arrived' && m.homeState === 'ready') return m;
                return touchedMember({
                  ...m,
                  attendance: 'arrived' as Attendance,
                  homeState: 'ready' as HomeState,
                });
              }),
            ),
          ),
        })),
      saveSpot: (spot) =>
        setState((current) => {
          const next: MeetingSpot = touched({ ...spot, removed: false });
          const exists = current.spots.some((s) => s.id === spot.id);
          return {
            ...current,
            spots: exists
              ? current.spots.map((s) => (s.id === spot.id ? next : s))
              : [...current.spots, next],
          };
        }),
      deleteSpot: (id) =>
        setState((current) => ({
          ...current,
          spots: current.spots.map((s) =>
            s.id === id ? touched({ ...s, removed: true }) : s,
          ),
        })),
      logMessage: (input) => {
        const family = visible.families.find((f) => f.id === input.familyId);
        if (!family) return undefined;
        const intent = detectIntent(input.text);
        const { members, note } = applyIntent(family, input.memberId, intent);
        const message: InboxMessage = {
          id: uid(),
          at: new Date().toISOString(),
          from: input.from?.trim() || family.phone,
          text: input.text.trim(),
          intent,
          familyId: family.id,
          memberId: input.memberId,
          note,
          before: family.members,
        };
        setState((current) => ({
          ...current,
          families: current.families.map((f) =>
            f.id === family.id ? touchedFamily(f, members) : f,
          ),
          messages: [message, ...current.messages],
        }));
        return message;
      },
      undoMessage: (id) =>
        setState((current) => {
          const message = current.messages.find((m) => m.id === id);
          if (!message?.before) return current;
          const before = message.before;
          return {
            ...current,
            families: current.families.map((f) => {
              if (f.id !== message.familyId) return f;
              // The restored people get fresh counters, so a phone still holding
              // the earlier copy cannot undo this undo.
              const members = before.map((member) => {
                const live = f.members.find((m) => m.id === member.id);
                return live && sameMember(live, member) ? member : touchedMember(member);
              });
              return touchedFamily(f, members);
            }),
            // The undo has to outlive a sync: another device may still hold the
            // message, and a merge would otherwise restore it along with the
            // statuses it had changed.
            messages: current.messages.filter((m) => m.id !== id),
            messageTombstones: tombstonedMessages(current, id),
          };
        }),
      deleteMessage: (id) =>
        setState((current) => ({
          ...current,
          messages: current.messages.filter((m) => m.id !== id),
          messageTombstones: tombstonedMessages(current, id),
        })),
      replaceState: (next) =>
        setState(() => ({
          ...next,
          settings: { ...next.settings, seq: nextSeq(next.settings), updatedAt: Date.now() },
          families: next.families.map((family) => touchedFamily(family)),
          spots: next.spots.map((spot) => touched(spot)),
        })),
      resetDemo: () => setState(seedState()),
      clearAll: () =>
        setState((current) => {
          const at = Date.now();
          const empty = emptyState();
          // Every household and landmark is marked removed rather than dropped,
          // so the clear stays cleared after merging with the other devices.
          return {
            ...empty,
            settings: { ...empty.settings, updatedAt: at },
            families: current.families.map((family) => ({
              ...family,
              removed: true,
              seq: nextSeq(family),
              updatedAt: at,
            })),
            spots: current.spots.map((spot) => ({
              ...spot,
              removed: true,
              seq: nextSeq(spot),
              updatedAt: at,
            })),
            messages: [],
            messageTombstones: [
              ...new Set([
                ...(current.messageTombstones ?? []),
                ...current.messages.map((message) => message.id),
              ]),
            ],
          };
        }),
      sync: roster.sync,
      createSharedEvent: roster.createSharedEvent,
      joinSharedEvent: roster.joinSharedEvent,
      claimSharedEvent: roster.claimSharedEvent,
      checkPendingJoin: roster.checkPendingJoin,
      cancelPendingJoin: roster.cancelPendingJoin,
      leaveSharedEvent: roster.leaveSharedEvent,
      syncNow: roster.syncNow,
      refreshNow: roster.refreshNow,
    };
  }, [visible, roster]);

  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const value = useContext(StoreContext);
  if (!value) throw new Error('useStore must be used inside StoreProvider');
  return value;
}

/** One pass over everyone, rather than eight passes over a flattened copy. */
export function countsOf(state: AppState) {
  let people = 0;
  let going = 0;
  let arrived = 0;
  let ready = 0;
  let invited = 0;
  let notGoing = 0;
  let maybe = 0;

  for (const family of state.families) {
    for (const member of family.members) {
      people += 1;
      if (member.attendance === 'going') going += 1;
      else if (member.attendance === 'arrived') arrived += 1;
      else if (member.attendance === 'invited') invited += 1;
      else if (member.attendance === 'not_going') notGoing += 1;
      else if (member.attendance === 'maybe') maybe += 1;
      if (member.homeState === 'ready') ready += 1;
    }
  }

  return {
    families: state.families.length,
    people,
    going,
    arrived,
    ready,
    invited,
    notGoing,
    maybe,
    pendingAnswers: invited + maybe,
  };
}
