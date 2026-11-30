/**
 * Exercises the WhatsApp bridge against the real Worker code and real SQLite.
 *
 * OpenWA cannot run in this workspace (it needs Docker, Node and a phone to scan
 * a QR with), so its deliveries are replayed here instead: the envelope shapes
 * below are the ones its documentation shows, and the assertions are what the
 * roster should look like afterwards.
 *
 *   node handover/whatsapp-probe.mjs
 */
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker.js';

const SECRET = 'probe-secret';

/* ---------- a D1-shaped wrapper over SQLite ---------- */

class Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    return new Statement(this.db, this.sql, params);
  }

  async run() {
    const info = this.db.prepare(this.sql).run(...this.params);
    return { success: true, meta: { changes: Number(info.changes ?? 0) } };
  }

  async first(column) {
    const row = this.db.prepare(this.sql).get(...this.params);
    if (!row) return null;
    return column ? row[column] : row;
  }

  async all() {
    return { success: true, results: this.db.prepare(this.sql).all(...this.params) };
  }
}

class D1 {
  constructor(db) {
    this.db = db;
  }

  prepare(sql) {
    return new Statement(this.db, sql);
  }
}

/* ---------- fixtures ---------- */

const db = new DatabaseSync(':memory:');
db.exec(
  `CREATE TABLE events (code TEXT PRIMARY KEY, revision INTEGER NOT NULL, state TEXT NOT NULL, updated_at TEXT NOT NULL)`,
);

const state = {
  version: 1,
  settings: { eventName: 'Probe crusade', eventDate: '2026-11-28', venueName: 'Ground', seatsPerVehicle: 4, clusterRadiusKm: 3, snapRadiusKm: 1 },
  families: [
    {
      id: 'fam-1',
      name: 'The Okafors',
      phone: '08031234567',
      address: '12 Market Road',
      area: 'North',
      ownTransport: false,
      notes: '',
      seq: 4,
      members: [
        { id: 'mum', name: 'Ada', phone: '08031234567', attendance: 'invited', homeState: 'pending', seq: 2 },
        { id: 'son', name: 'Chidi', attendance: 'invited', homeState: 'pending', seq: 1 },
      ],
    },
    {
      id: 'fam-2',
      name: 'The Bello family',
      phone: '08199998888',
      address: '',
      area: 'South',
      ownTransport: true,
      notes: '',
      seq: 1,
      members: [],
    },
  ],
  spots: [],
  messages: [],
};

db.prepare('INSERT INTO events (code, revision, state, updated_at) VALUES (?, 1, ?, ?)').run(
  'PROBE1',
  JSON.stringify(state),
  new Date().toISOString(),
);

const env = {
  DB: new D1(db),
  ASSETS: { fetch: () => new Response('assets') },
  OPENWA_API_KEY: 'probe-key',
  OPENWA_SESSION_ID: 'probe-session',
  OPENWA_WEBHOOK_SECRET: SECRET,
  WHATSAPP_EVENT_CODE: 'PROBE1',
};

/* ---------- plumbing ---------- */

const encoder = new TextEncoder();

async function signature(body) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = await crypto.subtle.sign('HMAC', key, encoder.encode(body));
  return `sha256=${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

async function deliver(payload, { signed = true } = {}) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const headers = { 'content-type': 'application/json' };
  if (signed) headers['x-openwa-signature'] = await signature(body);
  const response = await worker.fetch(
    new Request('https://roster.test/api/whatsapp/webhook', { method: 'POST', headers, body }),
    env,
  );
  return { status: response.status, body: await response.json().catch(() => null) };
}

const eventRow = () => {
  const row = db.prepare('SELECT revision, state FROM events WHERE code = ?').get('PROBE1');
  return { revision: row.revision, state: JSON.parse(row.state) };
};

let failures = 0;
function check(label, condition, detail) {
  if (condition) {
    console.log(`  ok   ${label}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${String(JSON.stringify(detail))}`}`);
  }
}

/* ---------- cases ---------- */

console.log('OpenWA v0.30 envelope, known number, "arrived"');

const arrived = await deliver({
  event: 'message.received',
  timestamp: '2026-11-28T10:00:00.000Z',
  sessionId: 'probe-session',
  idempotencyKey: 'msg_probe_1',
  deliveryId: 'dlv_1',
  data: {
    id: 'true_2348031234567@c.us_3EB0A',
    from: '2348031234567@c.us',
    to: '2348100000000@c.us',
    chatId: '2348031234567@c.us',
    body: 'We have arrived at the venue',
    type: 'text',
    fromMe: false,
    isGroup: false,
    kind: 'individual',
  },
});

check('accepted with 200', arrived.status === 200, arrived);
check('applied to the roster', arrived.body?.applied === true, arrived.body);
check('matched the household', arrived.body?.family === 'Ada (The Okafors)', arrived.body);
check('read as arrived', arrived.body?.intent === 'arrived', arrived.body);
check('revision moved on', eventRow().revision === 2, eventRow().revision);

let after = eventRow().state;
check('one message in the inbox', after.messages.length === 1, after.messages.length);
check('inbox keeps the number', after.messages[0]?.from === '+2348031234567', after.messages[0]?.from);
check('inbox explains itself', String(after.messages[0]?.note).startsWith('WhatsApp: '), after.messages[0]?.note);
check('undo copy kept', Array.isArray(after.messages[0]?.before) && after.messages[0].before.length === 2, after.messages[0]?.before);
check('mum marked arrived', after.families[0].members[0].attendance === 'arrived', after.families[0].members[0]);
check('mum counter bumped', after.families[0].members[0].seq === 3, after.families[0].members[0].seq);
check('son untouched', after.families[0].members[1].attendance === 'invited', after.families[0].members[1]);
check('household counter leads its people', after.families[0].seq === 5, after.families[0].seq);
check('other household untouched', after.families[1].seq === 1, after.families[1].seq);

console.log('Same delivery again');

const replay = await deliver({
  event: 'message.received',
  data: { id: 'true_2348031234567@c.us_3EB0A', from: '2348031234567@c.us', body: 'We have arrived at the venue' },
});
check('reported as duplicate', replay.body?.reason === 'duplicate', replay.body);
check('nothing written twice', eventRow().revision === 2, eventRow().revision);

console.log('Older open-wa envelope, household number, "ready"');

const ready = await deliver({
  event: 'message.received',
  sessionId: 'probe-session',
  payload: {
    message: {
      id: 'false_2348199998888@c.us_ABC',
      from: '2348199998888@c.us',
      body: 'We are ready to go home, please send a car',
      type: 'chat',
      fromMe: false,
      isGroupMsg: false,
    },
  },
});
check('accepted with 200', ready.status === 200, ready);
check('applied', ready.body?.applied === true, ready.body);
check('read as ready', ready.body?.intent === 'ready', ready.body);
check('revision moved again', eventRow().revision === 3, eventRow().revision);

console.log('A number that is not on the roster');

const stranger = await deliver({
  event: 'message.received',
  data: { id: 'true_2348000000000@c.us_X', from: '2348000000000@c.us', body: 'Hello?' },
});
check('accepted, not applied', stranger.body?.applied === false && stranger.body?.reason === 'unmatched', stranger.body);
check('no extra message', eventRow().state.messages.length === 2, eventRow().state.messages.length);

console.log('Things that must be dropped');

const group = await deliver({
  event: 'message.received',
  data: { id: 'false_123@c.us_G', from: '2348031234567@c.us', chatId: '1203630@g.us', body: 'We arrived', isGroup: true },
});
check('group ignored', group.body?.applied === false && group.body?.reason === 'group', group.body);

const own = await deliver({
  event: 'message.received',
  data: { id: 'true_2348031234567@c.us_OWN', from: '2348031234567@c.us', body: 'We arrived', fromMe: true },
});
check('own message ignored', own.body?.reason === 'self', own.body);

const receipt = await deliver({ event: 'message.ack', data: { id: 'x', status: 'read' } });
check('receipt ignored', receipt.body?.reason === 'event', receipt.body);

console.log('Delivery that is not really from the gateway');

const unsigned = await deliver(
  { event: 'message.received', data: { id: 'spoof', from: '2348031234567@c.us', body: 'We arrived' } },
  { signed: false },
);
check('refused with 401', unsigned.status === 401, unsigned);

let forgedHeader = await worker.fetch(
  new Request('https://roster.test/api/whatsapp/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-openwa-signature': 'sha256=deadbeef' },
    body: '{"event":"message.received"}',
  }),
  env,
);
check('wrong signature refused', forgedHeader.status === 401, forgedHeader.status);

let queryKey = await worker.fetch(
  new Request('https://roster.test/api/whatsapp/webhook?key=probe-secret', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ event: 'message.received', data: { id: 'true_2348031234567@c.us_Q', from: '2348031234567@c.us', body: 'on my way' } }),
  }),
  env,
);
check('query key accepted', queryKey.status === 200, queryKey.status);

console.log('Bridge not configured');

const unconfigured = await worker.fetch(
  new Request('https://roster.test/api/whatsapp/webhook', { method: 'POST', body: '{}' }),
  { DB: env.DB },
);
check('says so with 503', unconfigured.status === 503, unconfigured.status);

/* ---------- the line answering for itself ---------- */

console.log('Bot replies');

// The gateway is stubbed from here on: every outbound send is recorded instead
// of leaving the machine, so the probe still needs no network.
const replies = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).includes('/messages/send-text')) {
    replies.push({
      url: String(url),
      body: JSON.parse(String(init?.body ?? '{}')),
      key: init?.headers?.['x-api-key'],
    });
    return new Response(JSON.stringify({ messageId: 'BOT-1' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  return realFetch(url, init);
};

env.GATEWAY_SYNC_KEY = 'probe-gateway-sync-key-0123456789';
const gateway = await worker.fetch(
  new Request('https://roster.test/api/whatsapp/gateway', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-gateway-sync': env.GATEWAY_SYNC_KEY },
    body: JSON.stringify({ baseUrl: 'https://probe-gateway.trycloudflare.com' }),
  }),
  env,
);
check('gateway address registered', gateway.status === 200, gateway.status);

const answered = await deliver({
  event: 'message.received',
  data: {
    id: 'true_2348031234567@c.us_BOT1',
    from: '2348031234567@c.us',
    body: 'We are ready to go home',
  },
});
check('applied before answering', answered.body?.applied === true, answered.body);
check('one reply sent', replies.length === 1, replies.length);
check('reply goes to the sender', replies[0]?.body?.chatId === '2348031234567@c.us', replies[0]?.body);
check('reply is about the car home', /car home/i.test(String(replies[0]?.body?.text)), replies[0]?.body?.text);
check('reply uses the session key', replies[0]?.key === 'probe-key', replies[0]?.key);
check('reply names the person', /Ada/.test(String(replies[0]?.body?.text)), replies[0]?.body?.text);

const answeredRow = eventRow().state.messages[0];
check(
  'inbox keeps the reply',
  typeof answeredRow?.botReply === 'string' && answeredRow.botReply.length > 0,
  answeredRow?.botReply,
);
check('response reports the reply', answered.body?.botSent === true, answered.body);

const unclear = await deliver({
  event: 'message.received',
  data: {
    id: 'true_2348031234567@c.us_BOT2',
    from: '2348031234567@c.us',
    body: 'Is the bus leaving soon?',
  },
});
check(
  'an unclear message gets the menu',
  replies.length === 2 && /ARRIVED/.test(String(replies[1]?.body?.text)),
  replies[1]?.body?.text,
);
check('and was still saved', unclear.body?.applied === true, unclear.body);

await deliver({
  event: 'message.received',
  data: {
    id: 'true_2348031234567@c.us_BOT3',
    from: '2348031234567@c.us',
    body: 'And what about tomorrow?',
  },
});
check('a second unclear message is not answered again', replies.length === 2, replies.length);

await deliver({
  event: 'message.received',
  data: { id: 'true_2348000000000@c.us_BOT4', from: '2348000000000@c.us', body: 'ready' },
});
check('a stranger is never answered', replies.length === 2, replies.length);

env.WHATSAPP_BOT = 'off';
const quiet = await deliver({
  event: 'message.received',
  data: {
    id: 'true_2348031234567@c.us_BOT5',
    from: '2348031234567@c.us',
    body: 'we have arrived',
  },
});
check(
  'WHATSAPP_BOT=off keeps the line quiet',
  replies.length === 2 && quiet.body?.applied === true,
  { replies: replies.length, body: quiet.body },
);
delete env.WHATSAPP_BOT;

globalThis.fetch = realFetch;

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
