/**
 * Sites entrypoint.
 *
 * The app shell is a static single-page build served from the assets binding.
 * `/api/*` is the shared roster: one JSON document per event code in D1, with a
 * revision number so two devices cannot silently overwrite each other.
 */

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_STATE_BYTES = 900_000;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  let code = '';
  for (const byte of bytes) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return code;
}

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
}

function invalidState(state) {
  return !state || typeof state !== 'object' || !Array.isArray(state.families);
}

async function readEvent(db, code) {
  const row = await db
    .prepare('SELECT revision, state, updated_at FROM events WHERE code = ?')
    .bind(code)
    .first();
  if (!row) return json({ error: 'No shared roster with that code.' }, 404);
  return json({
    code,
    revision: row.revision,
    updatedAt: row.updated_at,
    state: JSON.parse(row.state),
  });
}

async function createEvent(request, db) {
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
        .prepare(
          'INSERT INTO events (code, revision, state, updated_at) VALUES (?, 1, ?, ?)',
        )
        .bind(code, payload, new Date().toISOString())
        .run();
      return json({ code, revision: 1 });
    } catch (error) {
      if (attempt === 4) throw error;
    }
  }
  return json({ error: 'Could not create a code. Try again.' }, 500);
}

async function writeEvent(request, db, code) {
  const body = await request.json().catch(() => null);
  const baseRevision = body?.baseRevision;
  const state = body?.state;
  if (typeof baseRevision !== 'number' || invalidState(state)) {
    return json({ error: 'Send baseRevision and state.' }, 400);
  }
  const payload = JSON.stringify(state);
  if (payload.length > MAX_STATE_BYTES) {
    return json({ error: 'That roster is too large to share.' }, 413);
  }

  const current = await db
    .prepare('SELECT revision, state FROM events WHERE code = ?')
    .bind(code)
    .first();
  if (!current) return json({ error: 'No shared roster with that code.' }, 404);

  if (current.revision !== baseRevision) {
    return json(
      {
        conflict: true,
        revision: current.revision,
        state: JSON.parse(current.state),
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
        state: JSON.parse(latest.state),
      },
      409,
    );
  }

  return json({ revision: baseRevision + 1, updatedAt: new Date().toISOString() });
}

async function handle(request, url, env) {
  const db = env.DB;
  await ensureSchema(db);

  const path = url.pathname.replace(/\/+$/, '');

  if (path === '/api/event') {
    if (request.method === 'POST') return createEvent(request, db);
    return json({ error: 'Method not allowed' }, 405);
  }

  const match = path.match(/^\/api\/event\/([A-Za-z0-9]{6})$/);
  if (match) {
    const code = match[1].toUpperCase();
    if (request.method === 'GET') return readEvent(db, code);
    if (request.method === 'PUT') return writeEvent(request, db, code);
    return json({ error: 'Method not allowed' }, 405);
  }

  return json({ error: 'Not found' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (!env.DB) {
      return json({ error: 'Sharing is not set up on this deployment.' }, 503);
    }
    try {
      return await handle(request, url, env);
    } catch (error) {
      return json(
        { error: 'The shared roster is unavailable.', detail: String(error?.message ?? error) },
        500,
      );
    }
  },
};
