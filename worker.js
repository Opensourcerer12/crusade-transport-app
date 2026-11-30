/**
 * Sites entrypoint.
 *
 * The app shell is a static single-page build served from the assets binding.
 * `/api/*` is the shared roster: one JSON document per event code in D1, with a
 * revision number so two devices cannot silently overwrite each other.
 *
 * Every roster call now needs a signed-in account (a bearer token from
 * `/api/auth/login`), and each account holds a role on each event it has joined:
 * `admin` manages access, `member` works the roster. Accounts and roles live in
 * D1 so they survive redeployments, and every device stays offline-first.
 */

import { botCommand, botReply, detectIntent, digitsOf, sameNumber } from './whatsapp-rules.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_STATE_BYTES = 900_000;
const SESSION_DAYS = 30;
// Workers rejects PBKDF2 above 100,000 iterations, so this is the platform
// maximum. The hash never leaves D1 and each salt is unique per account.
const PASSWORD_ITERATIONS = 100_000;

// Hashing is deliberately expensive, so guesses are counted before any hashing
// happens. Windows are short for sign-in (brute force) and long for sign-up
// (account spam), and the email counter is cleared by a correct password.
const LOGIN_WINDOW_MS = 10 * 60_000;
// Only wrong passwords are counted against the network. Everyone arriving on one
// WiFi and typing their password correctly is never throttled; repeated guesses
// from the same network still are.
const LOGIN_FAILURES_PER_NETWORK = 20;
const LOGIN_ATTEMPTS_PER_EMAIL = 5;
const REGISTER_WINDOW_MS = 60 * 60_000;
// A group creating accounts on venue WiFi is bursty, so this only stops spam.
const REGISTER_ATTEMPTS_PER_IP = 20;
// Reset codes are short-lived and read out loud, so guessing is counted per
// network and per email like a sign-in, and the code dies after one use.
const RESET_WINDOW_MS = 60 * 60_000;
const RESET_ATTEMPTS_PER_IP = 20;
const RESET_ATTEMPTS_PER_EMAIL = 5;
const RESET_CODE_MINUTES = 60;
// Joining costs one cheap read, so code guessing is stopped by counting attempts
// per network and per account instead of by making the call expensive.
const JOIN_WINDOW_MS = 15 * 60_000;
const JOIN_ATTEMPTS_PER_IP = 20;
const JOIN_ATTEMPTS_PER_USER = 10;

const encoder = new TextEncoder();

/**
 * The installed Android app runs from its own bundled files, so its requests
 * arrive from the WebView's local origin rather than this one. The website sends
 * no Origin header for these calls and needs nothing here.
 */
const APP_ORIGINS = new Set(['https://localhost', 'http://localhost', 'capacitor://localhost']);

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function withCors(response, request) {
  const origin = request.headers.get('Origin');
  if (!origin || !APP_ORIGINS.has(origin)) return response;
  const copy = new Response(response.body, response);
  copy.headers.set('access-control-allow-origin', origin);
  copy.headers.set('vary', 'Origin');
  return copy;
}

function preflight(request) {
  const origin = request.headers.get('Origin');
  if (!origin || !APP_ORIGINS.has(origin)) {
    return json({ error: 'Origin not allowed.' }, 403);
  }
  return new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST, PUT, PATCH, OPTIONS',
      'access-control-allow-headers': 'content-type, authorization, x-api-key, x-gateway-sync',
      'access-control-max-age': '86400',
      vary: 'Origin',
    },
  });
}

/* ---------- small helpers ---------- */

const hex = (buffer) =>
  [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

function unhex(value) {
  const out = new Uint8Array(value.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function sha256(value) {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
}

/** PBKDF2-SHA256, which Web Crypto provides inside a Worker. */
async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: unhex(salt), iterations: PASSWORD_ITERATIONS, hash: 'SHA-256' },
    key,
    256,
  );
  return hex(bits);
}

function gatewayKeyMatches(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function randomHex(bytes) {
  return hex(crypto.getRandomValues(new Uint8Array(bytes)));
}

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  let code = '';
  for (const byte of bytes) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return code;
}

const normaliseEmail = (value) => String(value ?? '').trim().toLowerCase();
const validEmail = (value) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);

/* ---------- storage ---------- */

async function ensureSchema(db) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS events (
         code TEXT PRIMARY KEY,
         revision INTEGER NOT NULL,
         state TEXT NOT NULL,
         updated_at TEXT NOT NULL
       )`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS users (
         id TEXT PRIMARY KEY,
         email TEXT NOT NULL UNIQUE,
         name TEXT NOT NULL,
         salt TEXT NOT NULL,
         hash TEXT NOT NULL,
         created_at TEXT NOT NULL
       )`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS sessions (
         token TEXT PRIMARY KEY,
         user_id TEXT NOT NULL,
         created_at TEXT NOT NULL,
         expires_at TEXT NOT NULL
       )`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS event_members (
         code TEXT NOT NULL,
         user_id TEXT NOT NULL,
         role TEXT NOT NULL,
         status TEXT NOT NULL DEFAULT 'active',
         joined_at TEXT NOT NULL,
         PRIMARY KEY (code, user_id)
       )`,
    )
    .run();
  // Everyone who joined before approval existed is already a member.
  try {
    await db
      .prepare("ALTER TABLE event_members ADD COLUMN status TEXT NOT NULL DEFAULT 'active'")
      .run();
  } catch {
    /* the column is already there */
  }
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS auth_attempts (
         key TEXT PRIMARY KEY,
         window_start INTEGER NOT NULL,
         count INTEGER NOT NULL
       )`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS password_resets (
         user_id TEXT PRIMARY KEY,
         code_hash TEXT NOT NULL,
         created_by TEXT NOT NULL,
         created_at TEXT NOT NULL,
         expires_at INTEGER NOT NULL
       )`,
    )
    .run();
  // WhatsApp retries a delivery it did not hear a 2xx for, so each gateway
  // message id is claimed once here and the second copy is ignored.
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS whatsapp_seen (
         id TEXT PRIMARY KEY,
         at TEXT NOT NULL
       )`,
    )
    .run();
}

async function issueSession(db, userId) {
  const token = randomHex(32);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db
    .prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256(token), userId, now.toISOString(), expires.toISOString())
    .run();
  return token;
}

function bearerToken(request) {
  const header = request.headers.get('Authorization') ?? '';
  const match = header.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : '';
}

async function currentUser(request, db) {
  const token = bearerToken(request);
  if (!token) return null;
  const hashed = await sha256(token);
  const row = await db
    .prepare(
      `SELECT s.expires_at, u.id, u.email, u.name
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token = ?`,
    )
    .bind(hashed)
    .first();
  if (!row) return null;
  if (Date.parse(row.expires_at) < Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE token = ?').bind(hashed).run();
    return null;
  }
  return { id: row.id, email: row.email, name: row.name };
}

function membership(db, code, userId) {
  return db
    .prepare('SELECT role, status FROM event_members WHERE code = ? AND user_id = ?')
    .bind(code, userId)
    .first();
}

/** Only an approved member may read or write the roster. */
function activeMembership(db, code, userId) {
  return db
    .prepare("SELECT role FROM event_members WHERE code = ? AND user_id = ? AND status = 'active'")
    .bind(code, userId)
    .first();
}

const memberStatus = (value) => (value === 'pending' ? 'pending' : 'active');

function clientIp(request) {
  const direct = request.headers.get('CF-Connecting-IP');
  if (direct) return direct;
  const forwarded = request.headers.get('X-Forwarded-For');
  return forwarded ? forwarded.split(',')[0].trim() : 'unknown';
}

/**
 * Counts one attempt for every key. Each upsert is one atomic statement, so two
 * parallel attempts cannot both open a fresh window.
 */
async function spendAttempts(db, checks) {
  const now = Date.now();
  for (const { key, windowMs } of checks) {
    await db
      .prepare(
        `INSERT INTO auth_attempts (key, window_start, count) VALUES (?, ?, 1)
         ON CONFLICT(key) DO UPDATE SET
           count = CASE
             WHEN excluded.window_start - auth_attempts.window_start >= ? THEN 1
             ELSE auth_attempts.count + 1
           END,
           window_start = CASE
             WHEN excluded.window_start - auth_attempts.window_start >= ? THEN excluded.window_start
             ELSE auth_attempts.window_start
           END`,
      )
      .bind(key, now, windowMs, windowMs)
      .run();
  }

  // Sweep counters for addresses and emails that never came back. It runs only
  // on an attempt, so the table stays small and no timer is needed.
  await db
    .prepare('DELETE FROM auth_attempts WHERE window_start < ?')
    .bind(now - 2 * 24 * 60 * 60 * 1000)
    .run();
}

/** The count for a key in its current window, without spending an attempt. */
async function attemptCount(db, key, windowMs) {
  const row = await db
    .prepare('SELECT window_start, count FROM auth_attempts WHERE key = ?')
    .bind(key)
    .first();
  if (!row) return { count: 0, windowStart: Date.now() };
  if (Date.now() - row.window_start >= windowMs) return { count: 0, windowStart: Date.now() };
  return { count: row.count, windowStart: row.window_start };
}

/** Returns a 429 response when any of the counters has reached its limit. */
async function overLimit(db, checks) {
  for (const check of checks) {
    const state = await attemptCount(db, check.key, check.windowMs);
    if (state.count >= check.limit) {
      const retryAfter = Math.max(
        1,
        Math.ceil((state.windowStart + check.windowMs - Date.now()) / 1000),
      );
      const response = json({ error: check.message }, 429);
      response.headers.set('retry-after', String(retryAfter));
      return response;
    }
  }
  return null;
}

/* ---------- accounts ---------- */

async function register(request, db) {
  // Counted before parsing or hashing: a burst of sign-ups must not cost CPU.
  const registerKey = { key: `register:ip:${clientIp(request)}`, windowMs: REGISTER_WINDOW_MS };
  const limited = await overLimit(db, [
    {
      ...registerKey,
      limit: REGISTER_ATTEMPTS_PER_IP,
      message: 'Too many accounts created from this network. Try again in a little while.',
    },
  ]);
  if (limited) return limited;
  await spendAttempts(db, [registerKey]);

  const body = await request.json().catch(() => null);
  const email = normaliseEmail(body?.email);
  const name = String(body?.name ?? '').trim();
  const password = String(body?.password ?? '');
  if (!validEmail(email)) return json({ error: 'Enter a valid email address.' }, 400);
  if (name.length < 2) return json({ error: 'Enter your name.' }, 400);
  if (password.length < 8) {
    return json({ error: 'Use at least 8 characters for the password.' }, 400);
  }

  const existing = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  if (existing) {
    return json({ error: 'That email already has an account. Sign in instead.' }, 409);
  }

  const id = crypto.randomUUID();
  const salt = randomHex(16);
  const hash = await hashPassword(password, salt);
  await db
    .prepare('INSERT INTO users (id, email, name, salt, hash, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, email, name, salt, hash, new Date().toISOString())
    .run();
  const token = await issueSession(db, id);
  return json({ token, user: { id, email, name } }, 201);
}

async function login(request, db) {
  const body = await request.json().catch(() => null);
  const email = normaliseEmail(body?.email);
  const password = String(body?.password ?? '');

  const network = { key: `login:ip:${clientIp(request)}`, windowMs: LOGIN_WINDOW_MS };
  const perEmail = { key: `login:email:${email || 'blank'}`, windowMs: LOGIN_WINDOW_MS };

  // Both counters are checked before PBKDF2 runs, so guessing costs the
  // attacker wall-clock time without costing us processor time. Only wrong
  // passwords are counted, so a room signing in on one WiFi at the venue is
  // never held up by the people typing correctly.
  const limited = await overLimit(db, [
    {
      ...network,
      limit: LOGIN_FAILURES_PER_NETWORK,
      message: 'Too many wrong passwords from this network. Wait a few minutes and try again.',
    },
    {
      ...perEmail,
      limit: LOGIN_ATTEMPTS_PER_EMAIL,
      message: 'Too many tries for this email. Wait a few minutes and try again.',
    },
  ]);
  if (limited) return limited;

  const row = await db
    .prepare('SELECT id, email, name, salt, hash FROM users WHERE email = ?')
    .bind(email)
    .first();
  const wrong = json({ error: 'Email or password is not right.' }, 401);
  const failed = async (response) => {
    await spendAttempts(db, [network, perEmail]);
    return response;
  };
  if (!row) return failed(wrong);
  if (!gatewayKeyMatches(await hashPassword(password, row.salt), row.hash)) return failed(wrong);
  // The right password clears the per-email counter, so a mistyped password
  // cannot lock the real owner out for the rest of the window.
  await db
    .prepare('DELETE FROM auth_attempts WHERE key = ?')
    .bind(`login:email:${email}`)
    .run();
  const token = await issueSession(db, row.id);
  return json({ token, user: { id: row.id, email: row.email, name: row.name } });
}

/**
 * Changing a password needs the current one, so a phone left signed in cannot be
 * used to lock its owner out. Every other device is signed out; the device that
 * made the change keeps working.
 */
async function changePassword(request, db, user) {
  const body = await request.json().catch(() => null);
  const currentPassword = String(body?.current ?? '');
  const nextPassword = String(body?.next ?? '');
  if (nextPassword.length < 8) {
    return json({ error: 'Use at least 8 characters for the new password.' }, 400);
  }

  const row = await db.prepare('SELECT salt, hash FROM users WHERE id = ?').bind(user.id).first();
  if (!row || !gatewayKeyMatches(await hashPassword(currentPassword, row.salt), row.hash)) {
    return json({ error: 'That is not your current password.' }, 401);
  }

  const salt = randomHex(16);
  await db
    .prepare('UPDATE users SET salt = ?, hash = ? WHERE id = ?')
    .bind(salt, await hashPassword(nextPassword, salt), user.id)
    .run();
  await db
    .prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?')
    .bind(user.id, await sha256(bearerToken(request)))
    .run();
  return json({ ok: true });
}

async function logout(request, db) {
  const token = bearerToken(request);
  if (token) {
    await db.prepare('DELETE FROM sessions WHERE token = ?').bind(await sha256(token)).run();
  }
  return json({ ok: true });
}

/**
 * A forgotten password is reset by an admin, not by email: no account here has a
 * mailbox we can send to, and the venue may have no signal. The admin reads the
 * code out, it works once, and it expires on its own.
 */
async function issueResetCode(db, code, userId, actorId, actorRole) {
  if (actorRole !== 'admin') {
    return json({ error: 'Only an admin can reset a password.' }, 403);
  }
  const target = await membership(db, code, userId);
  if (!target) return json({ error: 'That person is not on this event.' }, 404);

  const reset = randomCode();
  const expiresAt = Date.now() + RESET_CODE_MINUTES * 60_000;
  await db
    .prepare(
      `INSERT INTO password_resets (user_id, code_hash, created_by, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         code_hash = excluded.code_hash,
         created_by = excluded.created_by,
         created_at = excluded.created_at,
         expires_at = excluded.expires_at`,
    )
    .bind(userId, await sha256(reset), actorId, new Date().toISOString(), expiresAt)
    .run();
  return json({ code: reset, minutes: RESET_CODE_MINUTES });
}

async function resetPassword(request, db) {
  const ip = { key: `reset:ip:${clientIp(request)}`, windowMs: RESET_WINDOW_MS };
  const limited = await overLimit(db, [
    {
      ...ip,
      limit: RESET_ATTEMPTS_PER_IP,
      message: 'Too many reset attempts from this network. Try again in a little while.',
    },
  ]);
  if (limited) return limited;
  await spendAttempts(db, [ip]);

  const body = await request.json().catch(() => null);
  const email = normaliseEmail(body?.email);
  const reset = String(body?.code ?? '').trim().toUpperCase();
  const password = String(body?.password ?? '');

  if (password.length < 8) {
    return json({ error: 'Use at least 8 characters for the new password.' }, 400);
  }

  const perEmail = { key: `reset:email:${email || 'blank'}`, windowMs: RESET_WINDOW_MS };
  const emailLimited = await overLimit(db, [
    {
      ...perEmail,
      limit: RESET_ATTEMPTS_PER_EMAIL,
      message: 'Too many reset codes tried for this email. Ask for a new code later.',
    },
  ]);
  if (emailLimited) return emailLimited;

  // The same answer for an unknown email, a stale code and a wrong code, so this
  // endpoint cannot be used to find out which addresses have accounts.
  const noMatch = json(
    { error: 'That email and reset code do not match. Ask an admin for a new code.' },
    400,
  );
  const reject = async () => {
    await spendAttempts(db, [perEmail]);
    return noMatch;
  };

  if (!validEmail(email) || reset.length !== 6) return reject();

  const user = await db
    .prepare('SELECT id, email, name FROM users WHERE email = ?')
    .bind(email)
    .first();
  if (!user) return reject();

  const row = await db
    .prepare('SELECT code_hash, expires_at FROM password_resets WHERE user_id = ?')
    .bind(user.id)
    .first();
  if (!row) return reject();
  if (row.expires_at < Date.now()) {
    await db.prepare('DELETE FROM password_resets WHERE user_id = ?').bind(user.id).run();
    return reject();
  }
  if (!gatewayKeyMatches(await sha256(reset), row.code_hash)) return reject();

  const salt = randomHex(16);
  const hash = await hashPassword(password, salt);
  await db.prepare('UPDATE users SET salt = ?, hash = ? WHERE id = ?').bind(salt, hash, user.id).run();
  await db.prepare('DELETE FROM password_resets WHERE user_id = ?').bind(user.id).run();
  // Whoever had the old password loses every device: a reset is also the repair
  // when a phone was shared or lost.
  await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id).run();
  await db.prepare('DELETE FROM auth_attempts WHERE key = ?').bind(`login:email:${email}`).run();

  const token = await issueSession(db, user.id);
  return json({ token, user: { id: user.id, email: user.email, name: user.name } });
}

/* ---------- shared rosters ---------- */

function invalidState(state) {
  return !state || typeof state !== 'object' || !Array.isArray(state.families);
}

const REMOVED_KINDS = [
  {
    list: 'families',
    tombstones: 'familyTombstones',
    blank: { name: '', phone: '', address: '', area: '', ownTransport: false, notes: '', members: [] },
  },
  { list: 'spots', tombstones: 'spotTombstones', blank: { name: '', area: '', notes: '' } },
];

const listOf = (value) => (Array.isArray(value) ? value : []);

/**
 * A deletion is carried by the record itself: `removed: true`. Devices used to
 * settle removals by comparing their own clock with the roster they received,
 * and the 1.5 app kept the ids in a separate list, so every roster is folded
 * into that one shape here — on the way in and on the way out.
 *
 * This is also what stops an older app from reviving a removed household: its
 * copy of that record is already marked removed, and a state that sends it back
 * live is stored without it.
 */
function foldRemovals(state, previous) {
  const next = { ...state };
  for (const { list, tombstones, blank } of REMOVED_KINDS) {
    const records = listOf(next[list]);
    const gone = new Map();
    // What the stored roster already knows is removed outranks the copy being
    // written, so a device that still holds the household cannot revive it.
    for (const source of [listOf(previous?.[list]), records]) {
      for (const record of source) {
        if (record && record.removed === true && typeof record.id === 'string') {
          gone.set(record.id, record);
        }
      }
    }
    for (const source of [previous, next]) {
      for (const id of listOf(source?.[tombstones])) {
        if (typeof id === 'string' && !gone.has(id)) gone.set(id, null);
      }
    }
    delete next[tombstones];
    if (gone.size === 0) {
      next[list] = records;
      continue;
    }
    next[list] = records.filter(
      (record) => record?.removed === true || !gone.has(record?.id),
    );
    // Keep the removed record in the roster, so every phone that reads it learns
    // of the deletion even if it never saw the newer revision.
    for (const [id, record] of gone) {
      if (next[list].some((each) => each?.id === id)) continue;
      next[list].push(record ?? { id, ...blank, updatedAt: 0, removed: true });
    }
  }
  return next;
}

async function readEvent(db, code, role) {
  const row = await db
    .prepare('SELECT revision, state, updated_at FROM events WHERE code = ?')
    .bind(code)
    .first();
  if (!row) return json({ error: 'No shared roster with that code.' }, 404);
  // The role travels with the roster: a phone handed to another account must
  // learn that account's role instead of keeping the previous one.
  return json({
    code,
    revision: row.revision,
    updatedAt: row.updated_at,
    state: foldRemovals(JSON.parse(row.state)),
    role,
  });
}

async function createEvent(request, db, user) {
  const body = await request.json().catch(() => null);
  const state = body?.state;
  if (invalidState(state)) return json({ error: 'Send a roster to share.' }, 400);
  const payload = JSON.stringify(state);
  if (payload.length > MAX_STATE_BYTES) {
    return json({ error: 'That roster is too large to share.' }, 413);
  }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = randomCode();
    try {
      await db
        .prepare('INSERT INTO events (code, revision, state, updated_at) VALUES (?, 1, ?, ?)')
        .bind(code, payload, new Date().toISOString())
        .run();
      // Whoever creates an event runs it, so this account starts as its admin.
      await db
        .prepare('INSERT INTO event_members (code, user_id, role, joined_at) VALUES (?, ?, ?, ?)')
        .bind(code, user.id, 'admin', new Date().toISOString())
        .run();
      return json({ code, revision: 1, role: 'admin' });
    } catch (error) {
      if (attempt === 4) throw error;
    }
  }
  return json({ error: 'Could not create a code. Try again.' }, 500);
}

/**
 * A code is an invite, not a key. An account that joins a roster nobody has
 * claimed (every roster made before accounts existed) becomes its admin, because
 * there is nobody else to approve it. After that a join waits as `pending` until
 * an admin accepts it, and only then can the account read the roster.
 */
async function joinEvent(request, db, code, user) {
  const network = { key: `join:ip:${clientIp(request)}`, windowMs: JOIN_WINDOW_MS };
  const perUser = { key: `join:user:${user.id}`, windowMs: JOIN_WINDOW_MS };
  const limited = await overLimit(db, [
    {
      ...network,
      limit: JOIN_ATTEMPTS_PER_IP,
      message: 'Too many join attempts from this network. Wait a few minutes and try again.',
    },
    {
      ...perUser,
      limit: JOIN_ATTEMPTS_PER_USER,
      message: 'Too many codes tried from this account. Wait a few minutes and try again.',
    },
  ]);
  if (limited) return limited;
  await spendAttempts(db, [network, perUser]);

  const event = await db.prepare('SELECT code FROM events WHERE code = ?').bind(code).first();
  if (!event) return json({ error: 'No shared roster with that code.' }, 404);

  const mine = await membership(db, code, user.id);
  if (mine) {
    // Asking again is also how a phone checks whether an admin has decided yet.
    const status = memberStatus(mine.status);
    return json({
      code,
      role: status === 'active' ? mine.role : undefined,
      status,
      claimed: false,
    });
  }

  const active = await db
    .prepare("SELECT COUNT(*) AS total FROM event_members WHERE code = ? AND status = 'active'")
    .bind(code)
    .first();
  const unclaimed = (active?.total ?? 0) === 0;
  const role = unclaimed ? 'admin' : 'member';
  const status = unclaimed ? 'active' : 'pending';
  await db
    .prepare(
      'INSERT INTO event_members (code, user_id, role, status, joined_at) VALUES (?, ?, ?, ?, ?)',
    )
    .bind(code, user.id, role, status, new Date().toISOString())
    .run();
  return json({ code, role: unclaimed ? role : undefined, status, claimed: unclaimed });
}

/**
 * Where a join request stands. It reads only this account's own row, so it can
 * never be used to find out whether a code exists.
 */
async function joinStatus(db, code, user) {
  const mine = await membership(db, code, user.id);
  if (!mine) return json({ status: 'none' });
  const status = memberStatus(mine.status);
  return json({ status, role: status === 'active' ? mine.role : undefined });
}

async function writeEvent(request, db, code) {
  const body = await request.json().catch(() => null);
  const baseRevision = body?.baseRevision;
  const incoming = body?.state;
  if (typeof baseRevision !== 'number' || invalidState(incoming)) {
    return json({ error: 'Send baseRevision and state.' }, 400);
  }
  const current = await db
    .prepare('SELECT revision, state FROM events WHERE code = ?')
    .bind(code)
    .first();
  if (!current) return json({ error: 'No shared roster with that code.' }, 404);

  const state = foldRemovals(incoming, JSON.parse(current.state));
  const payload = JSON.stringify(state);
  if (payload.length > MAX_STATE_BYTES) {
    return json({ error: 'That roster is too large to share.' }, 413);
  }

  if (current.revision !== baseRevision) {
    return json(
      {
        conflict: true,
        revision: current.revision,
        state: foldRemovals(JSON.parse(current.state)),
      },
      409,
    );
  }

  const updated = await db
    .prepare(
      'UPDATE events SET revision = revision + 1, state = ?, updated_at = ? WHERE code = ? AND revision = ?',
    )
    .bind(payload, new Date().toISOString(), code, baseRevision)
    .run();

  if (!updated.meta || updated.meta.changes === 0) {
    // Another device wrote between our read and our update.
    const latest = await db
      .prepare('SELECT revision, state FROM events WHERE code = ?')
      .bind(code)
      .first();
    if (!latest) return json({ error: 'No shared roster with that code.' }, 404);
    return json(
      {
        conflict: true,
        revision: latest.revision,
        state: foldRemovals(JSON.parse(latest.state)),
      },
      409,
    );
  }

  return json({ revision: baseRevision + 1, updatedAt: new Date().toISOString() });
}

async function listMembers(db, code) {
  const rows = await db
    .prepare(
      `SELECT m.user_id, m.role, m.status, m.joined_at, u.name, u.email
         FROM event_members m JOIN users u ON u.id = m.user_id
        WHERE m.code = ?
        ORDER BY CASE m.status WHEN 'pending' THEN 1 ELSE 0 END,
                 CASE m.role WHEN 'admin' THEN 0 ELSE 1 END,
                 u.name`,
    )
    .bind(code)
    .all();
  return json({
    members: (rows.results ?? []).map((row) => ({
      userId: row.user_id,
      name: row.name,
      email: row.email,
      role: row.role,
      status: memberStatus(row.status),
      joinedAt: row.joined_at,
    })),
  });
}

async function approveMember(db, code, userId, actorRole) {
  if (actorRole !== 'admin') {
    return json({ error: 'Only an admin can approve who joins.' }, 403);
  }
  const target = await membership(db, code, userId);
  if (!target) return json({ error: 'That person has not asked to join.' }, 404);
  await db
    .prepare("UPDATE event_members SET status = 'active' WHERE code = ? AND user_id = ?")
    .bind(code, userId)
    .run();
  return json({ ok: true, status: 'active' });
}

async function setMemberRole(request, db, code, userId, actorRole) {
  if (actorRole !== 'admin') {
    return json({ error: 'Only an admin can change who has access.' }, 403);
  }
  const body = await request.json().catch(() => null);
  const role = body?.role;
  if (role !== 'admin' && role !== 'member') {
    return json({ error: 'Role must be admin or member.' }, 400);
  }

  const target = await membership(db, code, userId);
  if (!target) return json({ error: 'That person is not on this event.' }, 404);
  if (memberStatus(target.status) !== 'active') {
    return json({ error: 'Approve that person before changing their role.' }, 400);
  }

  if (role === 'member' && target.role === 'admin') {
    const admins = await db
      .prepare(
        "SELECT COUNT(*) AS total FROM event_members WHERE code = ? AND role = 'admin' AND status = 'active'",
      )
      .bind(code)
      .first();
    if ((admins?.total ?? 0) <= 1) {
      return json({ error: 'Keep at least one admin on the event.' }, 400);
    }
  }

  await db
    .prepare('UPDATE event_members SET role = ? WHERE code = ? AND user_id = ?')
    .bind(role, code, userId)
    .run();
  return json({ ok: true, role });
}

async function removeMember(db, code, userId, actorId, actorRole) {
  if (actorRole !== 'admin') {
    return json({ error: 'Only an admin can change who has access.' }, 403);
  }
  const target = await membership(db, code, userId);
  if (!target) return json({ error: 'That person is not on this event.' }, 404);

  // An admin cannot remove the other last admin, but may step out themselves:
  // that leaves the event unclaimed, so the next person to claim it runs it.
  if (target.role === 'admin' && userId !== actorId) {
    const admins = await db
      .prepare(
        "SELECT COUNT(*) AS total FROM event_members WHERE code = ? AND role = 'admin' AND status = 'active'",
      )
      .bind(code)
      .first();
    if ((admins?.total ?? 0) <= 1) {
      return json({ error: 'Keep at least one admin on the event.' }, 400);
    }
  }

  await db
    .prepare('DELETE FROM event_members WHERE code = ? AND user_id = ?')
    .bind(code, userId)
    .run();
  return json({ ok: true });
}

/* ---------- WhatsApp bridge (OpenWA) ---------- */

/**
 * OpenWA (rmyndharis/OpenWA) is a self-hosted WhatsApp gateway: an operator
 * links a phone by QR code and every inbound message is POSTed here. Only
 * inbound text is handled — a message from a number already on the roster is
 * logged in the inbox and applied to that household exactly as if it had been
 * typed in on the phone.
 *
 * It cannot run inside this Worker, so it lives elsewhere and this deployment
 * only holds its address and secret (Sites → Secrets). Setup, caveats and the
 * webhook registration steps are in HANDOVER.md §11.
 */
const WA_MAX_TEXT = 1000;
/** Messages are kept in the shared roster, so the inbox is capped. */
const WA_KEEP_MESSAGES = 200;
const WA_SEEN_DAYS = 30;

/**
 * The gateway runs on an ordinary PC behind NAT, so its public address changes
 * whenever its tunnel restarts. The machine registers the address it is on now
 * (POST /api/whatsapp/gateway) and this table remembers it, which keeps the
 * deployment from depending on a host baked into its secrets.
 */
async function ensureGatewayTable(db) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS gateway_config (
         key TEXT PRIMARY KEY,
         value TEXT NOT NULL,
         updated_at TEXT NOT NULL
       )`,
    )
    .run();
}

/** Compares the gateway sync key without leaking where it first differs. */
function gatewaySyncKeyMatches(given, expected) {
  if (!given || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1)
    diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

/**
 * Only a public https origin is accepted. A registered address is fetched by
 * this Worker, so loopback and private ranges would make it a proxy into the
 * deployment's own network.
 */
function gatewayOrigin(value) {
  let url = null;
  try {
    url = new URL(String(value ?? '').trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isPrivate =
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^(0\.|10\.|127\.|169\.254\.|192\.168\.)/.test(host) ||
    /^172\.(1[6-9]|2[0-9]|3[01])\./.test(host) ||
    /^(::1|fc[0-9a-f]{2}|fd[0-9a-f]{2}|fe80)/.test(host);
  if (isPrivate) return null;
  return url.origin;
}

/**
 * The gateway machine says where it currently listens. It holds a shared sync
 * key because it is a machine, not a person, and it is not signed in.
 */
async function registerGateway(request, env) {
  const expected = String(env?.GATEWAY_SYNC_KEY ?? '').trim();
  if (expected.length < 16)
    return json({ error: 'The gateway sync key is not configured.' }, 503);
  const given = String(request.headers.get('x-gateway-sync') ?? '').trim();
  if (!gatewaySyncKeyMatches(given, expected)) return json({ error: 'Not allowed.' }, 403);

  const payload = await request.json().catch(() => null);
  const base = gatewayOrigin(payload?.baseUrl);
  if (!base)
    return json({ error: 'Send a public https address for the gateway.' }, 400);

  const now = new Date().toISOString();
  await ensureGatewayTable(env.DB);
  await env.DB.prepare(
    `INSERT INTO gateway_config (key, value, updated_at)
     VALUES ('openwa_base_url', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(base, now)
    .run();
  return json({ ok: true, baseUrl: base, updatedAt: now });
}

/** The address the machine last registered, or null when it never has. */
async function registeredGateway(db) {
  if (!db) return null;
  try {
    return await db
      .prepare("SELECT value, updated_at FROM gateway_config WHERE key = 'openwa_base_url'")
      .first();
  } catch {
    /* the table is created by the first registration */
    return null;
  }
}

/**
 * Environment config with the registered address layered on top, so a tunnel
 * that comes back on a new host needs no redeploy and no secret change.
 */
async function whatsappConfigResolved(env) {
  const fromEnv = whatsappConfig(env);
  const registered = await registeredGateway(env?.DB);
  const base = String(registered?.value ?? '').trim().replace(/\/+$/, '');
  if (!base) return fromEnv;
  return {
    ...fromEnv,
    base,
    registeredAt: registered?.updated_at ?? null,
    configured: Boolean(base && fromEnv.key && fromEnv.session),
  };
}

function whatsappConfig(env) {
  const value = (name) => String(env?.[name] ?? '').trim();
  const base = ''; // the gateway publishes its address; there is no env fallback
  // The line answers people by itself unless this is switched off. "off",
  // "false" and "0" all silence it.
  const botFlag = value('WHATSAPP_BOT').toLowerCase();
  const bot = !(botFlag === 'off' || botFlag === 'false' || botFlag === '0');
  const key = value('OPENWA_API_KEY');
  const session = value('OPENWA_SESSION_ID');
  return {
    base,
    key,
    session,
    secret: value('OPENWA_WEBHOOK_SECRET'),
    code: value('WHATSAPP_EVENT_CODE').toUpperCase(),
    bot,
    configured: false, // whatsappConfigResolved knows the address, so it decides
  };
}

async function hmacHex(secret, body) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(body)));
}

const waSeq = (record) =>
  Number.isFinite(record?.seq) && record.seq > 0 ? Math.floor(record.seq) : 0;

/** Bumps a record so this edit outranks every copy already on a phone. */
const waBump = (record) => ({
  ...record,
  seq: waSeq(record) + 1,
  updatedAt: Date.now(),
});

/**
 * Reads one delivery from either OpenWA envelope: v0.30 posts the message under
 * `data`, older open-wa builds put it under `payload.message`.
 */
function waInbound(payload) {
  if (String(payload?.event ?? '') !== 'message.received') return { reason: 'event' };
  const data = payload?.data ?? payload?.payload ?? {};
  const message = data?.message ?? data;
  if (!message || typeof message !== 'object') return { reason: 'empty' };
  if (message.fromMe === true) return { reason: 'self' };
  const chat = String(message.chatId ?? message.from ?? '');
  if (/@g\.us$/i.test(chat) || message.isGroup === true || message.isGroupMsg === true) {
    return { reason: 'group' };
  }
    const sender = String(message.senderPhone ?? message.from ?? '');
  const digits = digitsOf(sender.split('@')[0]);
  const text = String(message.body ?? message.caption ?? '').slice(0, WA_MAX_TEXT).trim();
  if (digits.length < 7 || !text) return { reason: 'empty' };
  return { id: String(message.id ?? ''), digits, text };
}

/** Which household wrote in, skipping households and people already removed. */
function waMatch(families, digits) {
  for (const family of listOf(families)) {
    if (!family || family.removed === true) continue;
    for (const member of listOf(family.members)) {
      if (!member || member.gone === true) continue;
      if (sameNumber(member.phone, digits)) {
        return { family, memberId: member.id, label: `${member.name || 'Unnamed'} (${family.name})` };
      }
    }
    if (sameNumber(family.phone, digits)) return { family, label: family.name || 'Household' };
  }
  return undefined;
}

/** The same status change the app makes when a message is logged by hand. */
function waApplyIntent(family, memberId, intent) {
  const members = listOf(family.members);
  if (intent === 'unknown') {
    return { members, note: 'Saved only — the message was unclear' };
  }
  const targets = memberId ? members.filter((each) => each.id === memberId) : members;
  const next = members.map((member) => {
    if (!targets.some((each) => each.id === member.id)) return member;
    switch (intent) {
      case 'arrived':
        return member.attendance === 'arrived'
          ? member
          : waBump({ ...member, attendance: 'arrived' });
      case 'ready':
        return member.attendance === 'arrived' && member.homeState === 'ready'
          ? member
          : waBump({ ...member, attendance: 'arrived', homeState: 'ready' });
      case 'going':
        return member.attendance === 'arrived'
          ? member
          : waBump({ ...member, attendance: 'going' });
      case 'declined':
        return member.attendance === 'not_going'
          ? member
          : waBump({ ...member, attendance: 'not_going' });
      default:
        return member;
    }
  });
  const names = targets.map((each) => each.name || 'Unnamed').join(', ');
  const note =
    intent === 'arrived'
      ? `${names} marked as arrived`
      : intent === 'ready'
        ? `${names} marked ready to go home`
        : intent === 'going'
          ? `${names} marked as still coming`
          : `${names} marked as not coming`;
  return { members: next, note };
}

/**
 * One inbound WhatsApp message, from OpenWA's server rather than an account, so
 * it authenticates with the webhook's HMAC signature instead of a session.
 */
/**
 * The reply this message earns, or '' for silence.
 *
 * Only a number already on the roster is answered: replying to anyone else
 * would let a stranger make the transport line send messages from its own
 * number, and would confirm to them that a roster exists here.
 */
function waBotText(config, state, found, intent, text) {
  if (!config.bot) return '';
  const member = found.memberId
    ? listOf(found.family.members).find((each) => each.id === found.memberId)
    : null;
  return botReply({
    intent,
    // The family line writes for the household, so it gets the household name.
    name: member?.name ?? found.family.name,
    eventName: state?.settings?.eventName,
    command: botCommand(text),
  }).slice(0, WA_MAX_TEXT);
}

/**
 * Sends one reply from the line. A reply is a courtesy on top of a message that
 * was already saved, so every failure here is swallowed: the gateway must never
 * turn "I saved it but could not answer" into a retried delivery.
 */
async function waSendBot(config, digits, text) {
  if (!text || !config.base || !config.key || !config.session) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch(
      `${config.base}/api/sessions/${config.session}/messages/send-text`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': config.key,
        },
        body: JSON.stringify({ chatId: `${digits}@c.us`, text }),
        signal: controller.signal,
      },
    );
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function whatsappInbound(request, env) {
  const config = await whatsappConfigResolved(env);
  if (!config.secret) {
    return json({ error: 'The WhatsApp bridge has no webhook secret configured.' }, 503);
  }

  const raw = await request.text();
  if (raw.length > 256_000) return json({ error: 'That delivery is too large.' }, 413);

  const header = request.headers.get('X-OpenWA-Signature') ?? '';
  const signed = header.replace(/^sha256=/i, '').trim().toLowerCase();
  const queryKey = new URL(request.url).searchParams.get('key') ?? '';
  const signatureOk = signed.length > 0 && gatewayKeyMatches(await hmacHex(config.secret, raw), signed);
  if (!signatureOk && !(queryKey && gatewayKeyMatches(queryKey, config.secret))) {
    return json({ error: 'Signature check failed.' }, 401);
  }

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return json({ error: 'Send JSON.' }, 400);
  }

  const message = waInbound(payload);
  // Anything that is not a person's text is accepted and dropped, so OpenWA does
  // not queue retries for receipts, groups and the line's own messages.
  if (!message.digits) return json({ accepted: true, applied: false, reason: message.reason ?? 'ignored' });
  if (!config.code) return json({ accepted: true, applied: false, reason: 'no-event-configured' });

  const db = env.DB;
  const now = new Date().toISOString();
  // A gateway retries a delivery it did not hear a 2xx for. The claim makes the
  // second copy a no-op instead of a second row in everyone's inbox.
  const claimId = `wa:${message.id || `${message.digits}:${await sha256(`${now}:${message.text}`)}`}`;
  const claim = await db
    .prepare('INSERT OR IGNORE INTO whatsapp_seen (id, at) VALUES (?, ?)')
    .bind(claimId, now)
    .run();
  if (!claim?.meta?.changes) return json({ accepted: true, applied: false, reason: 'duplicate' });

  const drop = () => db.prepare('DELETE FROM whatsapp_seen WHERE id = ?').bind(claimId).run();

  // The roster is written without a base revision, so a phone saving at the same
  // moment could be overwritten. Read, merge into that copy and write back only
  // if nobody else moved the revision in between.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const row = await db
      .prepare('SELECT revision, state FROM events WHERE code = ?')
      .bind(config.code)
      .first();
    if (!row) {
      await drop();
      return json({ accepted: true, applied: false, reason: 'no-roster' });
    }

    let state;
    try {
      state = JSON.parse(row.state);
    } catch {
      await drop();
      return json({ error: 'The stored roster could not be read.' }, 500);
    }

    const found = waMatch(state?.families, message.digits);
    if (!found) {
      await drop();
      return json({ accepted: true, applied: false, reason: 'unmatched' });
    }

    const intent = detectIntent(message.text);
    // One menu reply per ten minutes when the message says nothing the app can
    // use, so a chatty number is not answered line by line. Anything that
    // changed the roster, and an explicit HELP, is always answered.
    let reply = waBotText(config, state, found, intent, message.text);
    if (reply && intent === 'unknown' && !botCommand(message.text)) {
      const bucket = Math.floor(Date.now() / 600_000);
      const quiet = await db
        .prepare('INSERT OR IGNORE INTO whatsapp_seen (id, at) VALUES (?, ?)')
        .bind(`bot:${message.digits}:${bucket}`, now)
        .run();
      if (!quiet?.meta?.changes) reply = '';
    }
    const { members, note } = waApplyIntent(found.family, found.memberId, intent);
    let highest = waSeq(found.family);
    for (const member of members) highest = Math.max(highest, waSeq(member));
    const updatedFamily = { ...found.family, members, seq: highest + 1, updatedAt: Date.now() };

    const inbox = {
      id: `wa_${message.id || crypto.randomUUID()}`,
      at: now,
      from: `+${message.digits}`,
      text: message.text,
      intent,
      familyId: found.family.id,
      memberId: found.memberId,
      note: `WhatsApp: ${note}`,
      // What the line said back, so the coordinator can see the other half of
      // the exchange on the Messages screen.
      botReply: reply || undefined,
      // Kept so the person reading it can undo the status change.
      before: found.family.members ?? [],
    };

    const next = {
      ...state,
      families: listOf(state.families).map((family) =>
        family?.id === found.family.id ? updatedFamily : family,
      ),
      messages: [inbox, ...listOf(state.messages)].slice(0, WA_KEEP_MESSAGES),
    };

    const payloadText = JSON.stringify(next);
    if (payloadText.length > MAX_STATE_BYTES) {
      await drop();
      return json({ accepted: true, applied: false, reason: 'roster-full' });
    }

    const written = await db
      .prepare(
        'UPDATE events SET revision = revision + 1, state = ?, updated_at = ? WHERE code = ? AND revision = ?',
      )
      .bind(payloadText, now, config.code, row.revision)
      .run();
    if (written?.meta?.changes) {
      // Sent after the roster is saved, never retried: the message is already
      // recorded, and a sleeping gateway must not fail the delivery.
      const botSent = await waSendBot(config, message.digits, reply);
      await db
        .prepare('DELETE FROM whatsapp_seen WHERE at < ?')
        .bind(new Date(Date.now() - WA_SEEN_DAYS * 86_400_000).toISOString())
        .run();
      return json({
        accepted: true,
        applied: true,
        bot: reply || null,
        family: found.label,
        botSent,
        intent,
        revision: row.revision + 1,
      });
    }
  }

  // Someone kept saving while this was being applied; OpenWA will not retry a
  // 200, so the claim is released and the failure is reported instead.
  await drop();
  return json({ error: 'The roster changed while the message was being applied.' }, 409);
}

/** Whether the gateway is set up, and whether it answers right now. */
async function whatsappStatus(env) {
  const config = await whatsappConfigResolved(env);
  const status = {
    configured: config.configured,
    hasSecret: Boolean(config.secret),
    event: config.code || null,
    session: config.session || null,
    reachable: false,
  };
  status.gateway = config.base ? new URL(config.base).host : null;
  status.registeredAt = config.registeredAt ?? null;
  if (!config.configured) return json(status);

  // The gateway is on someone else's machine and may be asleep, so this probe
  // is best effort and never fails the request.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(`${config.base}/health`, {
      headers: { 'x-api-key': config.key },
      signal: controller.signal,
    });
    status.reachable = response.ok;
  } catch {
    status.reachable = false;
  } finally {
    clearTimeout(timer);
  }
  return json(status);
}

/* ---------- routing ---------- */

async function handle(request, url, env, user) {
  const db = env.DB;
  const path = url.pathname.replace(/\/+$/, '');
  const method = request.method;

  if (path === '/api/auth/register' && method === 'POST') return register(request, db);
  if (path === '/api/auth/login' && method === 'POST') return login(request, db);
  if (path === '/api/auth/logout' && method === 'POST') return logout(request, db);
  if (path === '/api/auth/reset' && method === 'POST') return resetPassword(request, db);
  if (path === '/api/auth/me' && method === 'GET') {
    return user ? json({ user }) : json({ error: 'Sign in first.' }, 401);
  }
  if (path === '/api/auth/password' && method === 'POST') {
    if (!user) return json({ error: 'Sign in first.' }, 401);
    return changePassword(request, db, user);
  }

  // OpenWA's server posts here, so this route proves itself with the webhook's
  // signature instead of an account.
  // The gateway machine reports its own address here, so a tunnel that comes
  // back on a new host does not leave the deployment pointing at a dead one.
  if (path === '/api/whatsapp/gateway') {
    if (method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    return registerGateway(request, env);
  }

  if (path === '/api/whatsapp/webhook') {
    if (method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    return whatsappInbound(request, env);
  }

  // Everything below needs a signed-in account.
  if (!user) return json({ error: 'Sign in to use the shared roster.' }, 401);

    if (path === '/api/whatsapp/status' && method === 'GET') return whatsappStatus(env);

  if (path === '/api/whatsapp/send' && method === 'POST') return whatsappSend(request, env, user);

  if (path === '/api/event') {
    if (method === 'POST') return createEvent(request, db, user);
    return json({ error: 'Method not allowed' }, 405);
  }

  const resetMatch = path.match(
    /^\/api\/event\/([A-Za-z0-9]{6})\/members\/([A-Za-z0-9-]{1,64})\/reset-code$/,
  );
  if (resetMatch) {
    if (method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    const code = resetMatch[1].toUpperCase();
    const mine = await activeMembership(db, code, user.id);
    if (!mine) return json({ error: 'Join this code first.' }, 403);
    return issueResetCode(db, code, resetMatch[2], user.id, mine.role);
  }

  const approveMatch = path.match(
    /^\/api\/event\/([A-Za-z0-9]{6})\/members\/([A-Za-z0-9-]{1,64})\/approve$/,
  );
  if (approveMatch) {
    if (method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    const code = approveMatch[1].toUpperCase();
    const mine = await activeMembership(db, code, user.id);
    if (!mine) return json({ error: 'Join this code first.' }, 403);
    return approveMember(db, code, approveMatch[2], mine.role);
  }

  const membersMatch = path.match(/^\/api\/event\/([A-Za-z0-9]{6})\/members(?:\/([A-Za-z0-9-]{1,64}))?$/);
  if (membersMatch) {
    const code = membersMatch[1].toUpperCase();
    const mine = await activeMembership(db, code, user.id);
    if (!mine) return json({ error: 'Join this code first.' }, 403);
    const targetId = membersMatch[2];
    if (!targetId) {
      if (method === 'GET') return listMembers(db, code);
      return json({ error: 'Method not allowed' }, 405);
    }
    if (method === 'PATCH') return setMemberRole(request, db, code, targetId, mine.role);
    if (method === 'DELETE') return removeMember(db, code, targetId, user.id, mine.role);
    return json({ error: 'Method not allowed' }, 405);
  }

  const joinMatch = path.match(/^\/api\/event\/([A-Za-z0-9]{6})\/join$/);
  if (joinMatch) {
    const code = joinMatch[1].toUpperCase();
    if (method === 'POST') return joinEvent(request, db, code, user);
    if (method === 'GET') return joinStatus(db, code, user);
    return json({ error: 'Method not allowed' }, 405);
  }

  const match = path.match(/^\/api\/event\/([A-Za-z0-9]{6})$/);
  if (match) {
    const code = match[1].toUpperCase();
    const mine = await membership(db, code, user.id);
    if (!mine) return json({ error: 'Join this code first.' }, 403);
    if (memberStatus(mine.status) !== 'active') {
      return json(
        {
          error: `An admin on ${code} must approve this account before it can read the roster.`,
          pending: true,
        },
        403,
      );
    }
    if (method === 'GET') return readEvent(db, code, mine.role);
    if (method === 'PUT') return writeEvent(request, db, code);
    return json({ error: 'Method not allowed' }, 405);
  }

  return json({ error: 'Not found' }, 404);
}

/**
 * A signed-in account sends one text message through the same OpenWA gateway that
 * posts inbound deliveries here. It is optional: an unconfigured bridge returns a
 * clear 503 and the app degrades to pasting messages in by hand.
 */
async function whatsappSend(request, env, user) {
  const config = await whatsappConfigResolved(env);
  if (!config.configured)
    return json({ error: 'The WhatsApp bridge has no gateway set up.', configured: false }, 503);

  const payload = await request.json().catch(() => null);
  const text = String(payload?.text ?? '').trim();
  const to = String(payload?.to ?? '').trim();
  if (!text) return json({ error: 'Send the message text.' }, 400);
  if (!to) return json({ error: 'Send the number to message.' }, 400);
  if (text.length > WA_MAX_TEXT)
    return json({ error: 'The message is too long for WhatsApp.' }, 400);
  const digits = digitsOf(to);
  if (digits.length < 7) return json({ error: 'That number looks wrong.' }, 400);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(
      `${config.base}/api/sessions/${config.session}/messages/send-text`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': config.key,
        },
        body: JSON.stringify({ chatId: `${digits}@c.us`, text }),
        signal: controller.signal,
      },
    );

    if (!response.ok) {
      let detail = '';
      try {
        const parsed = await response.json();
        detail = parsed?.message ?? parsed?.error ?? '';
      } catch {
        detail = await response.text();
      }
      return json(
        {
          error: 'The WhatsApp gateway did not accept the message.',
          detail: detail.slice(0, 500),
          configured: true,
        },
        response.status < 500 ? 400 : 502,
      );
    }

    let sent = true;
    let ok = null;
    try {
      ok = await response.json();
    } catch {
      /* the send endpoint may return text; keep going with what we have */
    }
    if (ok && typeof ok === 'object') {
      if ('messageId' in ok) sent = String(ok.messageId);
      else if ('id' in ok) sent = String(ok.id);
    }

    return json({ ok: true, configured: true, sent });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError')
      return json({ error: 'The WhatsApp gateway did not answer in time.', configured: true }, 504);
    return json({ error: 'The WhatsApp gateway could not be reached.', configured: true }, 502);
  } finally {
    clearTimeout(timer);
  }
}


export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (request.method === 'OPTIONS') return preflight(request);
    if (!env.DB) {
      return withCors(json({ error: 'Sharing is not set up on this deployment.' }, 503), request);
    }
    try {
      await ensureSchema(env.DB);
      const user = await currentUser(request, env.DB);
      return withCors(await handle(request, url, env, user), request);
    } catch (error) {
      return withCors(
        json(
          { error: 'The shared roster is unavailable.', detail: String(error?.message ?? error) },
          500,
        ),
        request,
      );
    }
  },
};

