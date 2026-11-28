import type { AppState, Family, MeetingSpot, Member, Settings } from './types';

/**
 * How two copies of the roster are combined.
 *
 * Order is decided by a small counter (`seq`) that each record carries, not by
 * the wall clock of the phone that edited it. A phone whose clock runs slow
 * used to look "older" than a phone whose clock runs fast, so a genuine later
 * edit could be thrown away and even reverted on screen. A counter cannot drift:
 * it only ever moves forward, and an edit made after reading the other copy
 * always carries the higher number.
 *
 * `updatedAt` is still written (it is what the older builds compare), but it is
 * only the fallback for records that predate the counter.
 */

type Stamped = {
  seq?: number;
  updatedAt?: number;
  removed?: boolean;
  gone?: boolean;
};

const stamp = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

/** The merge counter of a record, 0 for anything written before it existed. */
export function seqOf(record: { seq?: number }): number {
  return stamp(record.seq);
}

/** The counter a record gets when it is about to change. */
export function nextSeq(...records: { seq?: number }[]): number {
  let highest = 0;
  for (const record of records) highest = Math.max(highest, seqOf(record));
  return highest + 1;
}

/** A last resort both devices can agree on, so a tie cannot ping-pong forever. */
function contentOrder(a: unknown, b: unknown): number {
  const left = JSON.stringify(a) ?? '';
  const right = JSON.stringify(b) ?? '';
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/**
 * The winning copy of one record. A deletion is final whatever the counters
 * say; otherwise the higher counter wins, then the later `updatedAt` (records
 * written before counters existed), then the content itself.
 */
function pickRecord<T extends Stamped>(a: T, b: T): T {
  if (a.removed !== b.removed) return a.removed === true ? a : b;
  if (a.gone !== b.gone) return a.gone === true ? a : b;
  const seqA = seqOf(a);
  const seqB = seqOf(b);
  if (seqA !== seqB) return seqB > seqA ? b : a;
  const timeA = stamp(a.updatedAt);
  const timeB = stamp(b.updatedAt);
  if (timeA !== timeB) return timeB > timeA ? b : a;
  return contentOrder(a, b) >= 0 ? a : b;
}

function mergeList<T extends Stamped & { id: string }>(
  local: T[],
  remote: T[],
  combine: (a: T, b: T) => T,
): T[] {
  const records = new Map<string, T>();
  for (const record of local) records.set(record.id, record);
  for (const record of remote) {
    const existing = records.get(record.id);
    records.set(record.id, existing ? combine(existing, record) : record);
  }
  return [...records.values()];
}

/**
 * People are merged one by one inside the household. Two phones editing two
 * different people of the same family used to collide, because the whole
 * household was replaced by whichever copy had the later stamp and one of the
 * two edits was silently lost.
 */
function mergeMembers(base: Member[], other: Member[]): Member[] {
  const members = new Map<string, Member>();
  for (const member of base) members.set(member.id, member);
  for (const member of other) {
    const existing = members.get(member.id);
    members.set(member.id, existing ? pickRecord(existing, member) : member);
  }
  return [...members.values()];
}

/** One household: its own fields from the winning copy, then people by person. */
function mergeFamily(local: Family, remote: Family): Family {
  const base = pickRecord(local, remote);
  const other = base === local ? remote : local;
  return { ...base, members: mergeMembers(base.members ?? [], other.members ?? []) };
}

export function normalise(input: AppState): AppState {
  return {
    version: 1,
    settings: {
      ...input.settings,
      updatedAt: stamp(input.settings?.updatedAt),
      seq: seqOf(input.settings ?? {}),
    },
    families: (input.families ?? []).map((family) => ({
      ...family,
      updatedAt: stamp(family.updatedAt),
      removed: family.removed === true,
      seq: seqOf(family),
      members: (family.members ?? []).map((member) => ({
        ...member,
        seq: seqOf(member),
        gone: member.gone === true,
      })),
    })),
    spots: (input.spots ?? []).map((spot) => ({
      ...spot,
      updatedAt: stamp(spot.updatedAt),
      removed: spot.removed === true,
      seq: seqOf(spot),
    })),
    messages: [...(input.messages ?? [])],
    messageTombstones: tombstoneList(input.messageTombstones),
  };
}

const tombstoneList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];

/**
 * Union of both copies. Records carry `seq`, so the newest edit of a household,
 * a person or a landmark wins while edits to different records are kept.
 */
export function mergeStates(local: AppState, remote: AppState): AppState {
  const mine = normalise(local);
  const theirs = normalise(remote);

  const settings = pickRecord<Settings>(mine.settings, theirs.settings);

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
    families: mergeList<Family>(mine.families, theirs.families, mergeFamily),
    spots: mergeList<MeetingSpot>(mine.spots, theirs.spots, pickRecord),
    messages: [...messages.values()].sort((a, b) => (a.at < b.at ? 1 : -1)),
    messageTombstones: [...cleared],
  };
}
