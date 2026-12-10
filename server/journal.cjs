'use strict';
const { createHash, randomBytes } = require('node:crypto');
const { mkdirSync, openSync, closeSync } = require('node:fs');
const { dirname, resolve } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { validate } = require('../web/core.js');

const databasePath = () => resolve(process.env.FOREST_JOURNAL_DB || resolve(__dirname, '../.forest-data/journal.sqlite'));
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const digest = key => createHash('sha256').update(key).digest('hex');
const maxRequestBytes = 4 * 1024 * 1024;

function openJournalStore(file = databasePath()) {
  if (file !== ':memory:') {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    closeSync(openSync(file, 'a', 0o600));
  }
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS journals (
      token_hash TEXT PRIMARY KEY,
      revision INTEGER NOT NULL,
      journal TEXT NOT NULL
    ) STRICT;
  `);
  const insert = db.prepare('INSERT INTO journals (token_hash, revision, journal) VALUES (?, 0, ?)');
  const select = db.prepare('SELECT revision, journal FROM journals WHERE token_hash = ?');
  const update = db.prepare('UPDATE journals SET revision = revision + 1, journal = ? WHERE token_hash = ? AND revision = ?');
  return {
    create() {
      const key = randomBytes(32).toString('base64url');
      const initial = validate({ version: 1, points: [], base: { lat: 50.55, lng: 30.35 }, baseSet: false });
      insert.run(digest(key), JSON.stringify(initial));
      return key;
    },
    read(key) { return select.get(digest(key)); },
    replace(key, revision, journal) { return update.run(JSON.stringify(journal), digest(key), revision).changes === 1; },
    close() { db.close(); },
  };
}

async function readJson(request) {
  if (!request.body || Number(request.headers.get('content-length')) > maxRequestBytes) throw new RangeError();
  const reader = request.body.getReader();
  const parts = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxRequestBytes) throw new RangeError();
      parts.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(parts, length).toString('utf8'));
}

function createJournalApi(store) {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  const json = (data, status = 200) => Response.json(data, { status, headers });
  return async function journalApi(request) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (!['GET', 'PUT'].includes(request.method)) return json({ error: 'Дозволено GET і PUT.' }, 405);
    const key = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
    const record = key && tokenPattern.test(key) ? store.read(key) : null;
    if (!record) return json({ error: 'Перевірте ключ спільного журналу.' }, 401);
    if (request.method === 'GET') {
      if (new URL(request.url).searchParams.get('revision') === String(record.revision)) {
        return new Response(null, { status: 204, headers });
      }
      return json({ revision: record.revision, journal: JSON.parse(record.journal) });
    }
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) {
      return json({ error: 'Потрібен запит у форматі JSON.' }, 415);
    }
    let data, journal;
    try {
      data = await readJson(request);
      if (!Number.isSafeInteger(data?.revision) || data.revision < 0) return json({ error: 'Некоректна версія журналу.' }, 400);
      journal = validate(data.journal);
    } catch (error) {
      return error instanceof RangeError
        ? json({ error: 'Журнал завеликий для синхронізації. Зменште кількість або розмір фото.' }, 413)
        : json({ error: 'Не вдалося прочитати журнал. Перевірте записи або експорт.' }, 400);
    }
    if (!store.replace(key, data.revision, journal)) {
      return json({ error: 'Інший пристрій уже змінив журнал.' }, 409);
    }
    return json({ revision: data.revision + 1 });
  };
}

module.exports = { openJournalStore, createJournalApi };

if (require.main === module) {
  const store = openJournalStore();
  try { console.log(store.create()); }
  finally { store.close(); }
}
