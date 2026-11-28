/**
 * Crusade Transport — sync probe.
 *
 * Runs two throwaway accounts against one throwaway event on a deployment and
 * checks the whole shared-roster path: join + admin approval, push, pull,
 * stale-revision conflict, deletion tombstones, and the client's real merge
 * rules (src/lib/merge.ts) applied offline to two diverging devices.
 *
 *   node handover/sync-probe.mjs                      # live production
 *   BASE=http://127.0.0.1:8787 node handover/sync-probe.mjs   # local wrangler
 *
 * It creates two accounts (`handover-a-*@crusade.test` / `handover-b-*`) and one
 * event; there is no API to delete them afterwards, so remove the event row from
 * D1 when you are done (see HANDOVER.md → Cleanup).
 *
 * Exit code 0 = every check passed, 1 = a check failed, 2 = the run could not
 * start (rate limit or network).
 */

import { writeFile } from 'node:fs/promises';
// Node 24 runs this TypeScript file directly, so the probe exercises the exact
// merge code the app ships rather than a copy that can drift.
import { mergeStates } from '../src/lib/merge.ts';

const BASE = (process.env.BASE ?? 'https://crusade-transport-75kg9y.freebuff.site').replace(/\/+$/, '');
const PASSWORD = 'testing-1234';
const RUN = Date.now().toString(36).toUpperCase();

const results = [];
let failed = 0;

function check(name, condition, detail = '') {
  results.push({ name, ok: Boolean(condition), detail });
  if (!condition) failed += 1;
  const mark = condition ? 'PASS' : 'FAIL';
  console.log(`${mark}  ${name}${detail ? `  — ${detail}` : ''}`);
}

async function api(path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const parsed = await response.json().catch(() => null);
  return { status: response.status, body: parsed };
}

/* ---------- the roster shape the app sends ---------- */

const family = (id, name, updatedAt, extra = {}) => ({
  id,
  name,
  phone: '+2340000000000',
  address: '1 Probe Street',
  area: 'Probe Area',
  ownTransport: false,
  notes: '',
  members: [
    { id: `${id}-m1`, name: 'Ada', attendance: 'invited', homeState: 'pending' },
    { id: `${id}-m2`, name: 'Bola', attendance: 'invited', homeState: 'pending' },
  ],
  updatedAt,
  removed: false,
  ...extra,
});

const roster = (families, updatedAt = 1) => ({
  version: 1,
  settings: {
    eventName: 'Probe event',
    eventDate: '2026-12-01',
    venueName: 'Probe venue',
    seatsPerVehicle: 4,
    clusterRadiusKm: 1,
    snapRadiusKm: 0.5,
    updatedAt,
  },
  families,
  spots: [],
  messages: [],
  messageTombstones: [],
});

/* ---------- scenario ---------- */

async function main() {
  console.log(`Crusade Transport sync probe → ${BASE}\n`);

  const a = await api('/api/auth/register', {
    method: 'POST',
    body: { name: 'Probe A', email: `handover-a-${RUN}@crusade.test`, password: PASSWORD },
  });
  if (a.status === 429) {
    console.error(`Registration was rate limited: ${JSON.stringify(a.body)}`);
    process.exit(2);
  }
  check('account A created', a.status === 201, `HTTP ${a.status}`);
  if (a.status !== 201) process.exit(2);

  const tokenA = a.body.token;

  const created = await api('/api/event', {
    method: 'POST',
    token: tokenA,
    body: { state: roster([family('fam-a', 'A household', 100)]) },
  });
  check('A creates an event and is admin', created.status === 200 && created.body.role === 'admin',
    `${created.body?.code} rev ${created.body?.revision}`);
  if (created.status !== 200) process.exit(2);
  const code = created.body.code;

  const b = await api('/api/auth/register', {
    method: 'POST',
    body: { name: 'Probe B', email: `handover-b-${RUN}@crusade.test`, password: PASSWORD },
  });
  check('account B created', b.status === 201, `HTTP ${b.status}`);
  if (b.status !== 201) process.exit(2);
  const tokenB = b.body.token;

  const joined = await api(`/api/event/${code}/join`, { method: 'POST', token: tokenB });
  check('B joins as pending', joined.body?.status === 'pending', JSON.stringify(joined.body));

  const blocked = await api(`/api/event/${code}`, { token: tokenB });
  check('pending B cannot read the roster', blocked.status === 403 && blocked.body?.pending === true,
    `HTTP ${blocked.status}`);

  const members = await api(`/api/event/${code}/members`, { token: tokenA });
  const pendingRow = (members.body?.members ?? []).find((row) => row.status === 'pending');
  check('admin sees B waiting', Boolean(pendingRow), pendingRow?.email ?? 'none');

  const approved = await api(`/api/event/${code}/members/${pendingRow?.userId}/approve`, {
    method: 'POST',
    token: tokenA,
  });
  check('admin approves B', approved.status === 200, `HTTP ${approved.status}`);

  const readB = await api(`/api/event/${code}`, { token: tokenB });
  check('approved B can read the roster', readB.status === 200 && readB.body?.state,
    `rev ${readB.body?.revision}`);

  // Push from B.
  const bState = structuredClone(readB.body.state);
  bState.families[0].members[0].attendance = 'arrived';
  bState.families[0].updatedAt = 200;
  const pushed = await api(`/api/event/${code}`, {
    method: 'PUT',
    token: tokenB,
    body: { baseRevision: readB.body.revision, state: bState },
  });
  check('B pushes an edit', pushed.status === 200, `rev ${pushed.body?.revision}`);

  const readA = await api(`/api/event/${code}`, { token: tokenA });
  check('A pulls B\'s edit',
    readA.body?.state?.families?.[0]?.members?.[0]?.attendance === 'arrived',
    `A sees ${readA.body?.state?.families?.[0]?.members?.[0]?.attendance}`);

  // Stale revision from A (it still thinks revision is 1).
  const stalePush = await api(`/api/event/${code}`, {
    method: 'PUT',
    token: tokenA,
    body: { baseRevision: 1, state: roster([family('fam-a', 'A household', 300)]) },
  });
  check('stale write returns 409 + the server copy',
    stalePush.status === 409 && stalePush.body?.conflict === true && stalePush.body?.state,
    `HTTP ${stalePush.status}, rev ${stalePush.body?.revision}`);

  // A merged copy pushes on top of the 409.
  const mergedA = mergeStates(
    { ...roster([family('fam-a', 'A household', 300)]) },
    stalePush.body.state,
  );
  const retry = await api(`/api/event/${code}`, {
    method: 'PUT',
    token: tokenA,
    body: { baseRevision: stalePush.body.revision, state: mergedA },
  });
  check('A retries with the merge and succeeds', retry.status === 200, `rev ${retry.body?.revision}`);

  // Deletion travels as a record.
  const latest = await api(`/api/event/${code}`, { token: tokenA });
  const deleted = structuredClone(latest.body.state);
  deleted.families = deleted.families.map((record) => ({ ...record, removed: true, updatedAt: 400 }));
  const deletePush = await api(`/api/event/${code}`, {
    method: 'PUT',
    token: tokenA,
    body: { baseRevision: latest.body.revision, state: deleted },
  });
  check('A deletes a household', deletePush.status === 200, `rev ${deletePush.body?.revision}`);

  const afterDelete = await api(`/api/event/${code}`, { token: tokenB });
  const tombstone = (afterDelete.body?.state?.families ?? []).find((record) => record.id === 'fam-a');
  check('B receives the removal as a tombstone', tombstone?.removed === true,
    `removed=${tombstone?.removed}`);

  // An old client that never saw the deletion pushes the household live again.
  const revive = structuredClone(afterDelete.body.state);
  revive.families = [
    ...revive.families.filter((record) => record.id !== 'fam-a'),
    family('fam-a', 'A household', 9999),
  ];
  const revivePush = await api(`/api/event/${code}`, {
    method: 'PUT',
    token: tokenB,
    body: { baseRevision: afterDelete.body.revision, state: revive },
  });
  const afterRevive = await api(`/api/event/${code}`, { token: tokenB });
  const stillGone = (afterRevive.body?.state?.families ?? []).find((record) => record.id === 'fam-a');
  check('a live copy cannot revive a deleted household', revivePush.status === 200 && stillGone?.removed === true,
    `removed=${stillGone?.removed}`);

  /* ---------- offline merge, two devices, no network ---------- */

  // The two faults the 1.7 build shipped with, kept as fixtures: a merge must
  // keep two people's edits inside one household, and it must not let a slow
  // clock revert a newer edit.
  const base = roster([family('fam-1', 'Household', 1000, { seq: 6 })]);
  base.families[0].members.forEach((member) => {
    member.seq = 5;
  });

  // Fault 1 — same household, two different people, edited at almost the same
  // moment on two phones. The whole household used to be replaced by whichever
  // copy had the later stamp, so one of these two edits vanished.
  const device1 = structuredClone(base);
  const device2 = structuredClone(base);
  device1.families[0].members[0] = {
    ...device1.families[0].members[0],
    attendance: 'arrived',
    seq: 6,
  };
  device1.families[0].seq = 7;
  device1.families[0].updatedAt = 2000;
  device2.families[0].members[1] = {
    ...device2.families[0].members[1],
    homeState: 'ready',
    seq: 6,
  };
  device2.families[0].seq = 7;
  device2.families[0].updatedAt = 1999;

  const merged = mergeStates(device1, device2);
  const survivors = merged.families[0].members;
  const keptBoth = survivors[0].attendance === 'arrived' && survivors[1].homeState === 'ready';
  check(
    'merge keeps edits to two different members of one household',
    keptBoth,
    keptBoth
      ? 'both edits survive'
      : `attendance="${survivors[0].attendance}", homeState="${survivors[1].homeState}"`,
  );

  // Fault 2 — the phone whose clock runs five minutes slow makes the *later*
  // edit, after pulling the other phone's. It carries the higher counter, so it
  // wins even though its updatedAt is far older.
  const fastPhone = structuredClone(base);
  fastPhone.families[0] = {
    ...fastPhone.families[0],
    notes: 'note from a phone with a correct clock',
    seq: 7,
    updatedAt: 1000 + 60_000,
  };
  const slowPhone = structuredClone(base);
  slowPhone.families[0] = {
    ...slowPhone.families[0],
    name: 'Renamed by the slow phone',
    seq: 8,
    updatedAt: 1000 - 5 * 60_000,
  };

  const skewed = mergeStates(slowPhone, fastPhone);
  const keptLate = skewed.families[0].name === 'Renamed by the slow phone';
  check(
    'a slow clock cannot lose a later edit',
    keptLate,
    `name "${skewed.families[0].name}", seq ${skewed.families[0].seq}, updatedAt ${skewed.families[0].updatedAt}`,
  );

  // Merging is order-independent, so both phones settle on the same document
  // instead of pushing the same edits at each other forever.
  const forwards = JSON.stringify(mergeStates(device1, device2));
  const backwards = JSON.stringify(mergeStates(device2, device1));
  check(
    'both phones settle on the same list',
    forwards === backwards,
    forwards === backwards ? 'merge is symmetric' : 'merge order changes the result',
  );

  await writeFile(
    new URL('./sync-probe-results.json', import.meta.url),
    `${JSON.stringify({ base: BASE, event: code, run: RUN, at: new Date().toISOString(), failed, results }, null, 2)}\n`,
  );

  console.log(`\n${results.length - failed}/${results.length} checks passed. Event ${code}.`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(`Probe could not run: ${error?.message ?? error}`);
  process.exit(2);
});
