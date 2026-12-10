'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { openJournalStore, createJournalApi } = require('../server/journal.cjs');

const url = 'http://localhost:4173/api/journal';
const sample = {
  version: 1, baseSet: true, base: { lat: 48.46, lng: 35.06 },
  points: [{
    id: 'water-1', name: 'Водойма', type: 'water', status: 'verified', priority: 'medium',
    lat: 48.45, lng: 35.07, owner: 'Група', checkedAt: '2026-12-09', due: '',
    note: 'Доступ перевірено', photo: 'data:image/jpeg;base64,AA==',
  }],
  log: [{ text: 'Огляд завершено', time: '2026-12-09T12:00:00Z' }],
};
function get(api, key, query = '') {
  return api(new Request(url + query, { headers: key ? { Authorization: 'Bearer ' + key } : {} }));
}
function put(api, key, revision, journal) {
  return api(new Request(url, {
    method: 'PUT',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision, journal }),
  }));
}

test('journal persists across restarts and access keys isolate workspaces', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'forest-journal-'));
  const file = join(dir, 'journal.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let store = openJournalStore(file);
  const key = store.create(), other = store.create();
  let api = createJournalApi(store);
  assert.equal((await get(api)).status, 401);
  assert.equal((await get(api, 'x'.repeat(43))).status, 401);
  assert.equal((await put(api, key, 0, sample)).status, 200);
  store.close();
  store = openJournalStore(file);
  try {
    api = createJournalApi(store);
    const response = await get(api, key);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { revision: 1, journal: { ...sample, demo: false } });
    assert.deepEqual((await (await get(api, other)).json()).journal.points, []);
  } finally { store.close(); }
});

test('simultaneous updates cannot overwrite the winning journal and invalid records are rejected', async t => {
  const store = openJournalStore(':memory:');
  t.after(() => store.close());
  const key = store.create(), api = createJournalApi(store);
  const other = { ...sample, points: [{ ...sample.points[0], name: 'Інша назва' }] };
  const both = await Promise.all([put(api, key, 0, sample), put(api, key, 0, other)]);
  assert.deepEqual(both.map(x => x.status).sort(), [200, 409]);
  const winner = both[0].status === 200 ? sample : other;
  const invalid = { ...sample, points: [{ ...sample.points[0], photo: 'javascript:alert(1)' }] };
  assert.equal((await put(api, key, 1, invalid)).status, 400);
  assert.equal((await put(api, key, 1, { ...sample, surplus: 'x'.repeat(4 * 1024 * 1024) })).status, 413);
  assert.equal((await get(api, key, '?revision=1')).status, 204);
  assert.deepEqual((await (await get(api, key)).json()).journal.points, winner.points);
});

test('cross-platform clients can preflight bearer authentication without exposing journal data', async t => {
  const store = openJournalStore(':memory:');
  t.after(() => store.close());
  const api = createJournalApi(store);
  const response = await api(new Request(url, { method: 'OPTIONS', headers: { Origin: 'https://localhost' } }));
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  assert.match(response.headers.get('access-control-allow-headers'), /Authorization/);
  assert.equal(await response.text(), '');
});
