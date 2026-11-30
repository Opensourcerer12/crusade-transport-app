# Crusade Transport — handover for a sync investigation

Prepared 27 November 2026. Repo: `/workspace/chats/8fd4073ea8ed4a49cf678cbf`
(at commit `9b0e715`, branch `freebuff/8fd4073ea8ed4a49cf678cbf`).

This document hands the app to another engineer/agent because the owner reports
that **"the syncing problem is still not solved"**. Everything below is either
measured against the live deployment or cited to a line in this repo; where
something is a guess it says so.

> **Update, 28 November 2026 — both merge faults are fixed in 1.9.**
> Household people are now merged one by one, and ordering comes from a
> per-record counter (`seq`) instead of the phone's clock. The rules moved to
> `src/lib/merge.ts`, the probe now imports that real module instead of a copy,
> and its two fault fixtures pass: **18/18 checks** against production
> (`handover/sync-probe-results.json`). The website is deployed and APK 1.9 is
> built. Sections 0.1, 0.2 and the "Merge" line in section 2 describe 1.7, when
> the faults were still open.
>
> **Update, 30 November 2026 — sidebar redesign, WhatsApp bot, APK 1.14.**
> The UI is one sidebar now: a 268 px rail on a laptop, and the same panel as a
> drawer behind a hamburger on a phone. The WhatsApp line answers for itself —
> the bot went out with the webhook and is deployed to production (operation
> `deploy-20261130-web-bot-1`, 29 Nov 2026 23:10 UTC). APK **1.14**
> (versionCode 14) sits in `release/Crusade-Transport-1.14.apk` and fixes 1.13,
> where the phone drawer dimmed the screen but never appeared. Section 12 covers
> both.

---

## 0. Read this first

1. The server side of sync was **working** — a probe passed 15/17 checks
   against production (section 3). The two failures were client-side and are
   fixed in 1.9 (see the update above).
2. Both failures are in the **client merge rules**, and both are silent data
   loss: a device's edit can be dropped and even reverted while the UI still
   says "Up to date". That is the strongest candidate for the complaint.
3. The single biggest missing input is **the owner's exact symptom**. Nobody has
   written down what they actually see. Section 1 is the intake list; get those
   answers before changing code, because the same complaint can come from four
   different faults (merge loss, clock skew, a stale session, a blocked account).
4. Do **not** use the production event code `XXXXXX` for testing. Create your own
   event by running `handover/sync-probe.mjs`.

---

## 1. What is actually known about the complaint

The owner's words, in order, across the project:

- "make sure the syncing is working"
- later: "the syncing problem is still not solved"

No device, screen, error text or reproduction has ever been supplied. The
missed detail matters because these all look identical to a user:
"my change did not appear on the other phone".

### Intake questions (ask the owner, then delete/answer here)

| # | Question | Why it matters |
|---|---|---|
| 1 | Which device made the change, and which one did not show it? Phone (APK) / phone (website) / Windows laptop? | The APK bundles its own JS, so an old APK behaves differently from the website. |
| 2 | Does the red **"Not synced."** banner appear at the top of every screen? What exactly does Settings → Shared roster say under the code (`Up to date · synced 20s ago` / `Sending your latest changes…` / `Not reaching the server right now`)? | Distinguishes a transport fault (banner) from merge loss (no banner at all). |
| 3 | Does the edit **revert by itself** seconds later on the device that made it, or does it stay there and simply never arrive elsewhere? | Reverting = merge loss (sections 3 and 4.1/4.2). Staying but not arriving = transport/auth. |
| 4 | Do both devices show the **same 6-character code** in Settings? | A device that was "moved" to another code holds a different roster. |
| 5 | Are both devices signed in as the **same account or different accounts**, and is each one approved? (Settings → Who has access, or the "Waiting for approval" banner.) | A pending or unclaimed account is deliberately read-only and cannot push. |
| 6 | What do the counts say on each device (`N families · N landmarks · N messages`, bottom of Settings)? | Shows whether the rosters have drifted or are merely merged differently. |
| 7 | Is either device's clock wrong (compare its time to the laptop's)? | Merge order is decided by the phone's wall clock (section 4.2); a slow clock loses. |
| 8 | Which app version is on each phone (Android → App info)? | Current build is 1.14 (versionCode 14). 1.13's drawer only dimmed the screen on a phone, and 1.6 and earlier do not understand pending joins. |
| 9 | Does pressing **Sync now** change anything, and does the status line change? | If the line stays "Up to date", the engine believes it is in step and the fault is merge/lookup, not network. |
| 10 | Does closing and reopening the app change what is shown? | A reload re-pulls and re-merges, so this can "fix" a merge loss temporarily — a strong signal. |

---

## 2. How the app is put together

- **Client**: React 18 + Vite, single page, localStorage-first. Built to
  `chrome66`/`safari11` because the owner's phone is EMUI 9 (Chromium 66). No
  `?.`/`??` in source that survives the build. See `vite.config.ts`.
- **Offline**: the whole roster is a single JSON document in
  `localStorage["crusade-transport.v1"]`. Every edit writes there first, then a
  debounced push sends the whole document. There is no field-level queue and no
  service-worker sync; the service worker only caches the app shell
  (`public/sw.js`) and never serves `/api/`.
- **Server**: Cloudflare Worker (`worker.js`) serving `/api/*` plus the static
  build. D1 (SQLite) holds one row per event: `events(code, revision, state,
  updated_at)` where `state` is the full JSON document. Writes are
  compare-and-swap on `revision`: send `baseRevision`, get `200` and a new
  revision, or `409` with the server's current document.
- **Accounts**: bearer-token sessions in `sessions`, PBKDF2 hashes in `users`,
  roles in `event_members(code, user_id, role, status)`. `status` is `active` or
  `pending`; a join is pending until an admin approves it.
- **Merge**: the client merges, the server does not. `mergeStates()` in
  `src/lib/merge.ts` unions records by id. Each record carries a counter `seq`
  that only moves forward, and the higher counter wins, with a deletion
  (`removed: true`) always final. People inside a household are merged
  individually by member id, so two phones editing two different people of one
  family both keep their edit. `updatedAt` is only the fallback for records
  written before counters existed.
- **Polling**: pull on open, on `focus`/`online`/visibility change, and every
  15 s while visible. Push is debounced 1.2 s after an edit. `src/lib/store.tsx:633-700`.

### Where the sync engine lives

| What | File:line |
|---|---|
| Sync engine hook | `src/lib/store.tsx:220` (`useSharedRoster`) |
| Push (with 409 merge) | `src/lib/store.tsx:267` (`pushNow`) → `src/lib/sync.ts:279` |
| Pull | `src/lib/store.tsx:331` (`pullNow`) → `src/lib/sync.ts:222` |
| Adopt a roster after join/approval | `src/lib/store.tsx:424` (`adoptEvent`) |
| Pending-join status poll | `src/lib/store.tsx:546`, effect at `src/lib/store.tsx:701` |
| Debounced push after an edit | `src/lib/store.tsx:619` |
| Pull/poll effect | `src/lib/store.tsx:633` (interval at `:659`) |
| Merge rules | `src/lib/merge.ts` (`mergeStates`, `mergeFamily`, `mergeMembers`) |
| Schema/migrations | `worker.js:141` (`ensureSchema`) |
| Server-side deletion folding | `worker.js:593` (`foldRemovals`) |
| Read/write roster | `worker.js:630`, `worker.js:742` |
| Join + approval | `worker.js:682`, `worker.js:735`, `worker.js:823` |
| Routes | `worker.js:901` (`handle`) |

### The four refs that decide everything (in `useSharedRoster`)

- `pushedRef` — JSON string of the last document known to be on the server
  (either just pushed or just pulled). Used to skip identical pushes.
- `pulledRef` — set once the first pull succeeded; **no local edit is pushed
  until this is true** (`src/lib/store.tsx:622`).
- `inflightRef` — a push is running; a second push returns immediately
  (`src/lib/store.tsx:269`).
- `pendingJoinRef` — the account is waiting for approval, so pull/push on that
  code are skipped (`src/lib/store.tsx:335`).

### localStorage keys (for inspecting a real device)

| Key | Meaning |
|---|---|
| `crusade-transport.v1` | the roster (all families, spots, messages, tombstones) |
| `crusade-transport.auth.v1` | `{token, user}` — signed-in account |
| `crusade-transport.sync.v1` | `{code, revision, role}` — which event and what revision this device believes |
| `crusade-transport.sync.left.v1` | code this device stopped sharing but still holds the list from |
| `crusade-transport.sync.pending.v1` | `{code, userId}` — join waiting for approval |

A five-line console snippet that answers "is this device in step?":

```js
const m = JSON.parse(localStorage.getItem('crusade-transport.sync.v1') || 'null');
const r = JSON.parse(localStorage.getItem('crusade-transport.v1') || 'null');
console.log('code', m && m.code, 'rev', m && m.revision, 'role', m && m.role);
console.log('families', r && r.families.length, 'removed',
  r && r.families.filter(f => f.removed).length,
  'bytes', JSON.stringify(r || {}).length,
  'newestUpdatedAt', Math.max(0, ...(r ? r.families.map(f => f.updatedAt || 0) : [0])),
  'deviceNow', Date.now());
```

`newestUpdatedAt` far below `deviceNow` on a device that just edited something is
the clock-skew smell. `removed` growing without bound is the tombstone-bloat
smell (section 4.6).

---

## 3. Measured state (run this yourself, it is in the repo)

`handover/sync-probe.mjs` is dependency-free. It registers two throwaway
accounts, creates an event, and walks the real API:

```bash
node handover/sync-probe.mjs
# BASE=http://127.0.0.1:8787 node handover/sync-probe.mjs   # against local wrangler
```

Last run against production
(`https://crusade-transport-75kg9y.freebuff.site`), 27 Nov 2026 09:10 UTC,
event `PNUY47`, output kept in `handover/sync-probe-results.json`:

| Check | Result |
|---|---|
| account A created; A creates event and is admin | PASS (`PNUY47` rev 1) |
| B joins → `pending`; pending B cannot read (403 `pending:true`) | PASS |
| admin sees B waiting; approves; B can read | PASS |
| B pushes an edit; A pulls it | PASS (rev 2) |
| stale `baseRevision` → 409 + server copy; retry with merge → 200 | PASS (rev 3) |
| A deletes a household; B receives it as a tombstone | PASS (rev 4) |
| an old client pushing the household live cannot revive it | PASS |
| **merge keeps edits to two different members of one household** | **FAIL — one edit dropped** |
| **a slow clock cannot lose a later edit** | **FAIL — edit reverted** |

Interpretation:

- Auth, join approval, revision CAS, conflict return, deletion tombstones and
  the anti-revival guard are all fine on the deployed API. The transport is not
  the problem.
- The two failures are in `mergeStates`/`mergeRecords` (`src/lib/sync.ts:125-183`),
  reproduced by importing the same rules into the probe. They are properties of
  the algorithm, not of the network, so they happen identically on the website,
  in the APK, and offline.

---

## 4. Ranked hypotheses for "syncing is not working"

### 4.1 Whole-household last-writer-wins loses one device's edit — **proved**

`mergeRecords` compares only the household's `updatedAt` and keeps one whole
record. Two people working the same household at the same moment (one marks Ada
arrived, the other marks Bola ready) end up with only one of those changes. At a
busy venue this is the normal case, not an edge case: everyone edits the same
"Who's coming" list.

- Confirm: two browsers signed in as two accounts on one event; edit two
  different members of the same household within a few seconds; pull on both.
  One change disappears with no error.
- Also affects: meeting spots (same shape) and **settings**, where the entire
  settings object is replaced (`src/lib/sync.ts:161-163`), so two admins changing
  different fields lose one.

### 4.2 Wall-clock ordering lets a slow phone lose every edit — **proved**

`updatedAt` is `Date.now()` from the editing device. A phone five minutes slow
stamps its edit *before* the copy already on the server, so the merge discards
it and the UI flips back to the old value. Android phones with automatic time
off, or a laptop in another timezone with manual time, are common.

- Confirm: set one device's clock back 10 minutes, edit a household that was
  edited recently, press *Sync now*. The edit reverts.
- Note the asymmetry: a *fast* clock always wins, so its owner sees "it works"
  while the other side sees "nothing I do sticks". That is exactly the shape of
  a bug report that never reproduces for the person testing.

### 4.3 A hung request freezes pushes until the app is reloaded — **code reading**

`fetch` is called with no timeout anywhere (`src/lib/sync.ts:186`, `:279`).
`pushNow` sets `inflightRef = true` and only clears it in `finally`
(`src/lib/store.tsx:267-330`). On venue WiFi a request can sit half-open for
minutes; while it does, every later push returns immediately at
`src/lib/store.tsx:269`. Edits stay local and the status line keeps saying
"Sending your latest changes…".

- Confirm: while it is stuck, Settings shows `pending`; the console shows one
  in-flight PUT; a reload fixes it.
- Fix direction: `AbortController` with ~20 s, and clear `inflightRef` in a
  `finally` that also runs on abort.

### 4.4 Persistent failures retry every 1.5 s forever, with no backoff

The `finally` in `pushNow` reschedules whenever local state differs from
`pushedRef` (`src/lib/store.tsx:320-328`). On a 413 (too large), a 403
(`needsClaim`/pending), or no signal at all, that is an infinite 1.5-second
retry loop: battery drain at the venue, and a lot of pointless D1 writes when
the failure is server-side.

- Confirm: throttle the network in devtools, watch the network panel.
- Fix direction: exponential backoff (1.5 s → … → 2 min), reset on success or
  on `online`/`focus`.

### 4.5 A machine running schema DDL on every API request

`worker.js` calls `await ensureSchema(env.DB)` before handling **every**
`/api/*` request (`worker.js:1002`). That is six `CREATE TABLE IF NOT
EXISTS` plus one failing `ALTER TABLE` per request — including every 15 s poll
from every phone, and every 20 s member-list poll in Settings. With 20 phones
that is hundreds of DDL statements a minute on one D1 database, which can show
up as intermittent latency or "database is locked" errors and failed polls.

- Confirm: add timing logs around `ensureSchema` / time a `/api/event/:code`
  request with `curl -w`.
- Fix direction: run migrations once (a `schema_version` row, or a top-level
  `await` that is guarded by a module-scope promise), not per request.

### 4.6 Tombstones and messages grow the document until pushes are rejected

Deleted families/spots are kept forever as `removed: true` records
(`worker.js:593`), and messages are never trimmed. `MAX_STATE_BYTES` is 900,000
(`worker.js:15`); past it every push returns `413` and the device silently stops
syncing (see 4.4 — it will retry forever).

- Confirm: `JSON.stringify(roster).length` from the console snippet; check the
  message count in Settings.
- Fix direction: prune tombstones once every device revision is past them (or
  after N days), drop old messages, and surface "roster too large" as a real
  error.

### 4.7 The account is not allowed to write, and the UI is easy to miss

Three deliberate gates stop syncing and all look like a bug:

- `403 {pending:true}` — join still awaiting approval; the waiting banner is in
  Settings only.
- `403` no membership → `needsClaim` banner in Settings only; a phone handed to a
  new account keeps showing the old roster from localStorage while nothing syncs.
- `401` — session expired (30 days, `worker.js:16`) or an admin reset the
  password; the app returns to the sign-in screen, and at a venue with no signal
  the owner cannot sign back in.

- Confirm: look at the response codes in devtools, and at Settings → Your
  account (it prints the role, or "No access yet").

### 4.8 Two accounts, one phone

`SyncMeta.role` is stored per device, and `auth-changed` triggers an immediate
pull. It does recover, but between sign-in and the first successful pull the
screen shows a role and a roster belonging to the previous account. If the
network is down at that moment the wrong role stays on screen indefinitely.

### 4.9 Older APK

1.6 and earlier send and parse the pre-approval join shape. A 1.6 client asking
to join shows a generic failure even though the request is filed, and it does
not understand `status: "pending"`. If the venue phones are not on 1.7, expect
exactly "joining doesn't work".

### 4.10 Service-worker staleness (website/PWA only)

`public/sw.js` is cache-first for assets and network-first for navigations, and
the build hashes asset filenames, so a deploy is picked up on the next
navigation. It is *not* an issue for the APK (registration is skipped there,
  `src/main.tsx:41-49`). Only worth checking if the website behaves differently
from the APK.

---

## 5. Repository map

```
worker.js                  Cloudflare Worker: auth, events, joins, approvals, rate limits
src/App.tsx                shell; "Not synced." banner at :108-113
src/main.tsx               providers; flex-gap probe; service-worker registration
src/lib/store.tsx          state + sync engine (the file to read first)
src/lib/sync.ts            API calls, localStorage meta, merge rules
src/lib/auth.tsx           sessions, members, approvals, password reset
src/lib/types.ts           AppState / Family / MeetingSpot / Role / MemberStatus
src/lib/seed.ts            sample roster; isSampleRoster()
src/lib/api.ts             API_BASE + ApiError (keeps the JSON body)
src/components/Settings.tsx  shared-roster UI, waiting banner, "Who has access"
src/components/*.tsx       Dashboard, Families, Attendance, Meetups, Rides, Messages
public/sw.js               offline shell cache (never /api/)
android/                   Capacitor shell; app/build.gradle has versionCode 14 / 1.14
sites.deploy.json          deploy manifest (worker.js + ./dist)
handover/sync-probe.mjs    the probe used above
handover/sync-probe-results.json
handover/whatsapp-probe.mjs  the WhatsApp route and bot probe (44 assertions)
release/                   built APKs handed to the owner (gitignored)
```

No test framework is installed and there are no automated tests. `tsc --noEmit`
is the only automated gate, run by `npm run build`.

---

## 6. Running it

```bash
npm ci                       # lockfile is authoritative; do not upgrade
npm run dev                  # http://localhost:3000 (UI only — see below)
npm run build                # tsc --noEmit + vite build → dist/
```

**The local dev server has no API.** `API_BASE` is `''` on the website
(`src/lib/api.ts`), so the UI calls `/api/...` on `localhost:3000` and gets the
SPA fallback. Two options for client work:

1. Add a Vite proxy for `/api` to production (or to a local `wrangler dev`), or
2. work against production and deploy.

Do **not** try `VITE_API_BASE=https://crusade-transport-…` from
`localhost:3000`: the Worker only allows CORS for the app's own origins
(`https://localhost`, `http://localhost`, `capacitor://localhost` —
`worker.js:52`), so browser calls from port 3000 are refused. That is why the
current loop builds and deploys to test client changes.

For API-only work you do not need any of this: the probe talks to production
directly.

---

## 7. Deploying and building the APK

Production site: `https://crusade-transport-75kg9y.freebuff.site`
(Freebuff Sites; site id `6f1a0c2e-8d4b-4e77-9b3f-2a5c7d90e1b4`, production
environment `bcef5a49-1312-429b-97e3-42370d3da849`, D1 binding `DB`).
The **preview** environment `60ded693-b83d-4e3a-8372-6eae9a296ac6` has no `DB`
binding, so `/api` there returns 503 — do not use it for sync tests.

Web deploy (only with the owner's Sites tooling access; requires
`npm run build` first — `dist/` is what gets uploaded):

```bash
npm run build
# then deploy sites.deploy.json (worker.js + ./dist) with a fresh request id
```

APK:

```bash
export JAVA_HOME=/tmp/jdk21-extract/jdk-21.0.13.1+2
export ANDROID_HOME=/tmp/android-toolchain/sdk
export PATH=$JAVA_HOME/bin:$PATH
npm run build:app                                  # overwrites dist with the capacitor build
(cd android && ./gradlew assembleDebug --no-daemon)
# → android/app/build/outputs/apk/debug/app-debug.apk
cp android/app/build/outputs/apk/debug/app-debug.apk release/Crusade-Transport-1.14.apk
# 1.14 bundles assets/public/assets/index-CS9dUIeK.css + index-BxYW6yFG.js
```

Gotchas:

- `npm run build:app` **overwrites `dist/`** with a build that has
  `VITE_API_BASE` baked in. Re-run `npm run build` before any web deploy.
- The Android toolchain lives in `/tmp` and does not survive a VM restore
  (Temurin JDK 21, cmdline-tools, platform 35, build-tools 35.0.0). Reinstall it
  if missing. The JDK zip comes from `api.adoptium.net` and has to be extracted
  with `/c/Windows/System32/tar.exe` — this machine has no `unzip`, and a JDK
  unpacked without it arrives missing every exe but `java.exe`, which gradle
  reports as "does not provide the required capabilities: [JAVA_COMPILER]".
- `dist/` is not committed; rebuild before deploying.
- The signing key is unchanged since 1.4 (SHA-256
  `f8d47b3e1820e81c610153f4972df554337c0f27a12ce09f81cd45357bcff781`), so new
  builds install over old ones. Keep it that way or phones must uninstall.
- Bump `versionCode`/`versionName` in `android/app/build.gradle` for every build
  that reaches a phone. Next build is 15 / "1.15".
- Never deploy over production to test: create an event with the probe instead.

---

## 8. Test data and cleanup

The probe created event `PNUY47` and two accounts
`handover-a-mwyrg81f@crusade.test` / `handover-b-mwyrg81f@crusade.test`
(password `testing-1234` — throwaway, delete them). Earlier runs left events
`3UKRH9`, `JE3CTB`, `SCZH52`, `Q6DXTA`, `M7ES74`, `2KWVXP`, `2ER5CK` and a set
of `join-*`, `re-*`, `probe-*`, `switch-*`, `pwd-*`, `member*` accounts on the
same password. None of these hold real data.

`XXXXXX` is the owner's real code. **It currently has no memberships** — the
owner must claim it before the event, and nothing in a test may touch it.

There is no API to delete an event or account. Cleanup is SQL in the D1 console
(owner or Sites-access agent only):

```sql
DELETE FROM event_members WHERE code IN ('PNUY47','3UKRH9','JE3CTB','SCZH52','Q6DXTA','M7ES74','2KWVXP','2ER5CK');
DELETE FROM events        WHERE code IN ('PNUY47','3UKRH9','JE3CTB','SCZH52','Q6DXTA','M7ES74','2KWVXP','2ER5CK');
DELETE FROM sessions      WHERE user_id IN (SELECT id FROM users WHERE email LIKE '%@crusade.test');
DELETE FROM event_members WHERE user_id IN (SELECT id FROM users WHERE email LIKE '%@crusade.test');
DELETE FROM users         WHERE email LIKE '%@crusade.test';
```

---

## 9. What has already been done about syncing (do not redo)

| Commit | Change | Symptom it addressed |
|---|---|---|
| `0c98b44` | Chromium 66 build target, flex-gap probe | blank page on EMUI 9 |
| `910ac08` | message undo tombstones; demo check | undone message coming back after a pull |
| `e38ca51` | offline APK with shared roster | no installable app |
| `896896a` | accounts + roles | no per-person access |
| `bfb5330` | rate limits, explicit claim | anyone with the code could edit |
| `5f0b0c1` | admin-issued reset codes; correct sign-ins not counted | lockouts, shared-WiFi throttling |
| `a919afa` | one-step move between codes; keep polling | switching codes wiped/merged the wrong roster |
| `3781596` | stop polling when signed out | 401 storm |
| `d5c60d8` | self-service password change | no way to rotate |
| `0b5189a` | added/removed household reaches the phone | additions not appearing |
| `cb43fee` | deletion carried on the record, final on the server | deleted households coming back |
| `9b0e715` | joins wait for admin approval | code alone exposed everyone's details |

Also fixed along the way: `navigator.onLine` no longer gates syncing (inside the
APK it lies); merging skips re-serialising the whole roster when the revision
has not moved; a switch while a request is in flight cannot write the old code's
roster over the new one; a pull that succeeds re-enables pushes after a failed
first attempt.

**None of these changed the core merge rules**, which is why the complaint can
still be true while every previous fix is real.

---

## 10. Suggested order of work

1. **Get the symptom** (section 1). Do not skip; the fix below may be right and
   still not be what the owner is seeing.
2. **Reproduce the two proved failures in the actual UI** (4.1, 4.2) and show the
   owner. Five minutes with two browser tabs, and it stops being "flaky
   syncing" and becomes a named bug.
3. **Fix the merge**, in this order of value:
   - merge `members` by id inside a household, so two people editing different
     people in one family both survive;
   - merge household scalar fields individually (name/phone/address/area/notes)
     instead of the whole record;
   - make ordering independent of wall clocks: accept only a bounded clock skew
     (clamp `updatedAt` to the server's `updated_at` when it is in the future),
     and/or carry a per-device counter + server revision so ties and skew cannot
     discard an edit;
   - same treatment for `settings`.
   Extend `handover/sync-probe.mjs` with a fixture per rule before changing the
   algorithm; it is the only regression test this project has.
4. **Robustness**: fetch timeout + abort (4.3), backoff (4.4), schema once per
   isolate (4.5), tombstone/message pruning and a real error for 413 (4.6).
5. Move the whole-roster PUT to something cheaper only if measurements say the
   document size is a problem — do not rewrite the protocol speculatively.

### Constraints to respect

- Offline-first is non-negotiable: an edit must work with no signal and reach
  the server later. Never gate syncing on `navigator.onLine`.
- A deletion must stay final across devices (the owner asked for this twice).
  Any merge change must keep `removed: true` outranking a live copy.
- Existing members must keep access: `event_members.status` has a `DEFAULT
  'active'` migration; a new column or table needs the same care.
- The join model is deliberate: a code is an invite, the first claimer of an
  unclaimed roster becomes admin, every later join is pending until approved,
  and pending accounts are blocked server-side (403 `pending:true`), not merely
  hidden.
- Android + Windows from one build; EMUI 9/Chromium 66 syntax limits; the APK
  must stay offline-capable.
- The public deployment holds a real family's names, phone numbers and
  addresses. Read-only tests only, on events you created.

### Known unfinished, unrelated to sync

- A solo admin cannot recover their own account (no second admin to issue a
  reset code); `XXXXXX` must be claimed before the venue.
- Email self-service password reset needs a verified sending domain; not built.
- No undo for deleted households/spots beyond restoring a backup.
- No minimum-client-version prompt, so 1.6 phones still join with the old shape.

---

## 11. The WhatsApp bridge (OpenWA)

Inbound only. `POST /api/whatsapp/webhook` takes a delivery from a self-hosted
[OpenWA](https://github.com/rmyndharis/OpenWA) gateway, matches the sender's
number against the configured event's roster, and writes the message into
`state.messages` while applying the same status change `logMessage` makes in the
app. The inbox row keeps `before`, so **Undo changes** works on it.

OpenWA cannot be hosted on Sites: it is a NestJS server with a persistent
WhatsApp session (Docker, a QR scan, ~30–500 MB RAM per session) and Workers
cannot run that. Everything below assumes the operator runs one container
somewhere reachable over HTTPS — a VPS, or a laptop on a phone hotspot — and
that the venue still has internet at the time messages are expected.

### Configuration (Sites → Secrets)

| Name | Value |
|---|---|
| `GATEWAY_SYNC_KEY` | shared secret the gateway machine uses to publish its own address |
| `OPENWA_API_KEY` | a session-scoped operator key from OpenWA's dashboard |
| `OPENWA_SESSION_ID` | the session that owns the WhatsApp number |
| `OPENWA_WEBHOOK_SECRET` | any long random string, registered on the webhook |
| `WHATSAPP_EVENT_CODE` | the 6-character code this number speaks for, e.g. `XXXXXX` |

### Where the gateway address comes from

A gateway on a home connection sits behind a tunnel, so its address is not
baked into a secret. The machine POSTs the address it is on now to
`/api/whatsapp/gateway` with `x-gateway-sync: <GATEWAY_SYNC_KEY>`; the Worker
stores it in `gateway_config` and reads the address from there only. There is
deliberately no environment fallback: `OPENWA_BASE_URL` is no longer read, so
production cannot point at a hostname that has since died. Only a public https
origin is accepted — loopback and private ranges are refused, because the
Worker is the one fetching it, so an accepted address would otherwise be a
proxy into the deployment's own network. A wrong key answers 403 and an
address the Worker cannot use answers 400.

On the gateway PC, `gateway-service.mjs` (run through `start-gateway.cmd`) keeps
OpenWA and cloudflared alive, re-publishes the address whenever the tunnel comes
back on a new host, and passes `AUTO_START_SESSIONS=true` so a linked session
reconnects by itself after a reboot. `install-autostart.cmd` copies a shortcut
into the Startup folder. `/api/whatsapp/status` reports the address in use as
`gateway` and its `registeredAt` timestamp.

Until `OPENWA_WEBHOOK_SECRET` is set the route answers 503 and nothing can be
posted to it. `/api/whatsapp/status` (signed in) reports `configured`,
`hasSecret`, `event`, `session` and a live `reachable` probe of `/health`; the
**WhatsApp line** card in Settings shows it to admins along with the webhook
address to copy into OpenWA.

### Registering the webhook

In OpenWA's dashboard, on that session: URL = `https://…/api/whatsapp/webhook`,
events = `message.received`, secret = `OPENWA_WEBHOOK_SECRET`. Deliveries carry
`X-OpenWA-Signature: sha256=<hex HMAC of the raw body>`; a `?key=<secret>` query
is accepted too, so a manual `curl` can prove the route without computing an
HMAC.

### Behaviour worth knowing

- A sender on a WhatsApp privacy id arrives as `…@lid`, not a phone number. Set
  `RESOLVE_LID_TO_PHONE=true` in the gateway's `.env` (next to `dist/`, loaded at
  boot) so the delivery also carries `senderPhone`, which the Worker prefers over
  `from`. Without it every such message answers `unmatched` and nothing appears.
- Both envelopes are read: v0.30's `{event, data:{from, body, …}}` and older
  open-wa's `{event, payload:{message:{…}}}`.
- Dropped and answered `200 {applied:false, reason}`: receipts and other events
  (`event`), `fromMe` (`self`), group chats (`group`), no text (`empty`).
  Unmatched numbers answer `unmatched` and are not stored anywhere.
- Each gateway message id is claimed in `whatsapp_seen`, so a retried delivery is
  a no-op; rows older than 30 days are pruned on the next successful write.
- The write is optimistic: read `revision`, merge into that copy, `UPDATE … WHERE
  revision = ?`, three attempts. A phone saving at the same moment cannot be
  overwritten, and a 409 is returned rather than a silent loss.
- The intent and phone-number rules live in `whatsapp-rules.js`, imported by both
  `src/lib/whatsapp.ts` and `worker.js`, so a pasted message and a delivered one
  are read the same way. It is plain JavaScript because the Worker cannot import
  TypeScript; the Worker upload lists it as a second module.

### The line answers for itself

The bot is the same webhook, one step further: after a message has been written
into the roster, the Worker sends one short reply back through the gateway. It
lives on the server on purpose — people are answered when nobody has the app
open, and the wording cannot drift between phones.

| What they sent | What the line answers |
|---|---|
| `ARRIVED`, `I'm here` | marked as at the venue, and told to send `READY` for a car |
| `READY`, `pick us up` | on the list for a car home; someone sends the car and time |
| `coming`, `on my way` | down as coming, and told to send `ARRIVED` on arrival |
| `not coming` | marked as not coming |
| `HELP`, `menu` | the three words the line understands |
| anything else | the same menu, at most once per ten minutes per number |

Rules it follows:

- **Only a number already on the roster is answered.** Replying to strangers
  would let anyone make the transport line message from its own number, and
  would confirm a roster exists here. Unmatched numbers stay `unmatched`.
- **A reply can never fail a delivery.** It is sent only after the roster write
  succeeded, with a 6 s timeout, and every error is swallowed: the message is
  already saved, so a sleeping gateway must not trigger an OpenWA retry.
- **One menu reply per ten minutes per number** for messages the app cannot use,
  so a chatty number is not answered line by line. That marker is a row in
  `whatsapp_seen` (`bot:<digits>:<10-minute bucket>`), pruned with the rest.
- **`WHATSAPP_BOT=off`** (also `false`/`0`) silences it entirely; unset means on.
- The reply is stored on the inbox row as `botReply`, so the Messages screen
  shows both halves of the exchange. Status and send failures are not recorded
  there — a silent gateway simply leaves `botSent:false` in the webhook response.
- Wording lives in `botReply`/`botCommand` in `whatsapp-rules.js`, next to the
  intent rules, so it can be changed without touching the Worker.

`handover/whatsapp-probe.mjs` covers it offline: it registers a fake gateway
address, stubs `fetch`, and checks the reply target, the wording, the ten-minute
throttle, that a stranger is never answered, and that `WHATSAPP_BOT=off` is
respected.
- The inbox is capped at 200 messages, so the shared document cannot grow past
  `MAX_STATE_BYTES` from WhatsApp traffic alone.

### Testing it without a phone

```bash
node handover/whatsapp-probe.mjs
```

This loads the real `worker.js` against real SQLite (a D1-shaped wrapper over
`node:sqlite`) and replays both envelope shapes, a duplicate delivery, an
unmatched number, a group, the line's own message, a receipt, a bad signature
and an unconfigured deployment, plus the bot: its reply text, the ten-minute
throttle, that a stranger is never answered, and `WHATSAPP_BOT=off`. 44
assertions; it is the regression test for
this route.

### Not built / not verified

- **Outbound from the app**: the Worker sends the bot's answers, but the app
  itself has no button to send WhatsApp. OpenWA's
  `POST /api/sessions/{id}/messages/send-text` with `X-API-Key` is all that is
  needed; there is no UI for it.
- **The gateway is live.** The line is linked (`phone: "27XXXXXXXXX"`), the
  webhook `00000000-0000-0000-0000-000000000000` is registered for
  `message.received`, and inbound deliveries have been confirmed working end to
  end. What has *not* been seen yet is the **bot's reply on a real phone** — only
  the probe has exercised it — so the first message from a `XXXXXX` roster
  number is still the check to watch: the Messages screen shows it as
  `botReply`, and the webhook response carries `botSent`.
- **Ban risk is real.** OpenWA is an unofficial client (whatsapp-web.js or
  Baileys), not Meta's Cloud API. Use a spare number, keep the rate limiter on,
  and never link the owner's main line. For anything regulated, use the official
  API instead.
- OpenWA must stay running and logged in; if the phone unlinks the session, the
  bridge silently stops delivering and only `/api/whatsapp/status` (or OpenWA's
  own dashboard) shows it.

---

## 12. The sidebar and the redesign (1.13 / 1.14)

There is one navigation now. On a laptop the sidebar is a 268 px rail down the
left of every screen; on a phone the same element is a drawer that slides over
the page behind a hamburger in the top bar, with a scrim that closes it.

- Markup: `src/App.tsx` — `<aside className="sidebar">`, the `.scrim`, and the
  `menu-btn` that sets `menuOpen`. The class `menu-open` lands on `.app` and CSS
  does the rest. Icons are in `src/components/Icons.tsx`.
- Styles: `src/styles.css`, from `/* ---------- sidebar details ---------- */`
  to the drawer block at the end. The rail is `position: sticky`; under
  `max-width: 860px` it becomes `position: fixed` with
  `transform: translateX(-104%)`, and `.app.menu-open .sidebar` moves it to 0.
- Every existing class name was kept, so screens that were not touched still
  match.

**The 1.13 bug (fixed in 1.14).** Tapping the hamburger dimmed the screen and
showed nothing. The old responsive block near the top of `styles.css` still has
`.sidebar { display: none }` under `max-width: 860px`; the drawer rules added
later set position, transform and width but never turned `display` back on, so
the scrim faded in over a rail that was still `display: none`. The drawer rule
now begins with `display: flex`. If the rail ever disappears again on a phone,
check that line first.

Checked at a 390 px viewport: the rail computes `display: flex`, sits at
`left: -293` closed and `left: 0` open (282 px wide, seven sections), and
choosing a section closes it and changes the screen. The APK's own WebView was
not exercised — 1.14 needs installing on the phone to confirm.
