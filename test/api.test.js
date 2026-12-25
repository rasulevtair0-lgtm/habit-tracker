'use strict';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { databaseConfig, openDatabase } = require('../server/db');
const { createServer } = require('../server/app');

const TODAY = '2026-12-23'; // среда
let dir, db, server, base;

async function start() {
  db = await openDatabase(databaseConfig({ DB_PATH: path.join(dir, 'test.db') }));
  server = createServer(db, () => TODAY);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
}

async function stop() {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  db.close();
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'habits-'));
  await start();
});

afterEach(async () => {
  await stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function call(method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const add = async (name, goal = 7) =>
  (await call('POST', '/api/habits', { name, goal, color: 'blue' })).body.id;
const overview = async (query = '') => (await call('GET', '/api/overview' + query)).body;

test('A1: создание и проверка данных', async () => {
  const created = await call('POST', '/api/habits', { name: '  Чтение ', goal: 7, color: 'blue' });
  assert.equal(created.status, 201);
  assert.equal(created.body.name, 'Чтение');

  const send = async (patch) =>
    (await call('POST', '/api/habits', { name: 'Бег', goal: 3, color: 'red', ...patch })).status;
  assert.equal(await send({ name: 'ЧТЕНИЕ' }), 409);
  assert.equal(await send({ name: '  ' }), 400);
  assert.equal(await send({ name: 'x'.repeat(41) }), 400);
  assert.equal(await send({ goal: 0 }), 400);
  assert.equal(await send({ goal: 2.5 }), 400);
  assert.equal(await send({ color: 'url(x)' }), 400);
});

test('A1: одновременные запросы не создают дубликат', async () => {
  const body = { name: 'Чтение', goal: 7, color: 'blue' };
  const results = await Promise.all([1, 2, 3].map(() => call('POST', '/api/habits', body)));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
});

test('настройки базы: Turso с токеном, без токена ошибка', () => {
  const url = 'libsql://example.turso.io';
  assert.deepEqual(databaseConfig({ TURSO_DATABASE_URL: url, TURSO_AUTH_TOKEN: 't' }), { url, authToken: 't' });
  assert.throws(() => databaseConfig({ TURSO_DATABASE_URL: url }), /TURSO_AUTH_TOKEN/);
});

test('A2, A3: отметки идемпотентны, будущее и неверные даты запрещены', async () => {
  const id = await add('Чтение');
  const url = (date) => `/api/habits/${id}/marks/${date}`;
  assert.equal((await call('PUT', url(TODAY))).status, 204);
  assert.equal((await call('PUT', url(TODAY))).status, 204);
  assert.equal((await call('PUT', url('2026-12-21'))).status, 204);
  assert.deepEqual((await overview()).habits[0].marks, ['2026-12-21', TODAY]);
  assert.equal((await call('DELETE', url(TODAY))).status, 204);
  assert.equal((await call('DELETE', url(TODAY))).status, 204);
  assert.deepEqual((await overview()).habits[0].marks, ['2026-12-21']);
  assert.equal((await call('PUT', url('2026-12-24'))).status, 400);
  assert.equal((await call('PUT', url('2026-02-30'))).status, 400);
  assert.equal((await call('PUT', '/api/habits/999/marks/' + TODAY)).status, 404);
});

test('A4, A9: прошлая неделя и активность', async () => {
  const id = await add('Чтение');
  await call('PUT', `/api/habits/${id}/marks/2026-12-16`);
  const past = await overview('?week=2026-12-18');
  assert.equal(past.days[0], '2026-12-14');
  assert.deepEqual(past.habits[0].marks, ['2026-12-16']);
  assert.deepEqual((await overview()).habits[0].marks, []);
  assert.equal(past.activity.find((d) => d.date === '2026-12-16').count, 1);
  assert.equal(past.activity.length, 17 * 7 + 3);
  assert.equal(past.activity.at(-1).date, TODAY);
  assert.equal((await call('GET', '/api/overview?week=abc')).status, 400);
});

test('A6: перевыполнение не компенсирует другую привычку', async () => {
  const gym = await add('Зал', 1);
  await add('Бег', 1);
  for (const date of ['2026-12-21', '2026-12-22', TODAY]) {
    await call('PUT', `/api/habits/${gym}/marks/${date}`);
  }
  assert.deepEqual((await overview()).summary, { todayDone: 1, todayTotal: 2, weekPercent: 50 });
});

test('A7, A8: изменение, архив и удаление', async () => {
  const id = await add('Чтение');
  await add('Бег');
  await call('PUT', `/api/habits/${id}/marks/${TODAY}`);

  assert.equal((await call('PATCH', `/api/habits/${id}`, { name: 'бег' })).status, 409);
  assert.equal((await call('PATCH', `/api/habits/${id}`, { name: 'ЧТЕНИЕ', goal: 5 })).status, 200);

  await call('PATCH', `/api/habits/${id}`, { archived: true });
  let data = await overview();
  assert.equal(data.habits.length, 1);
  assert.equal(data.archived[0].name, 'ЧТЕНИЕ');
  assert.equal(data.summary.todayDone, 0);
  assert.equal((await call('PUT', `/api/habits/${id}/marks/${TODAY}`)).status, 409);

  await call('PATCH', `/api/habits/${id}`, { archived: false });
  data = await overview();
  assert.deepEqual(data.habits[0].marks, [TODAY]);
  assert.equal(data.habits[0].goal, 5);

  assert.equal((await call('DELETE', `/api/habits/${id}`)).status, 204);
  assert.equal((await call('DELETE', `/api/habits/${id}`)).status, 404);
  assert.equal((await db.execute('SELECT COUNT(*) AS n FROM marks')).rows[0].n, 0);
});

test('A10: данные сохраняются после перезапуска', async () => {
  const id = await add('Чтение');
  await call('PUT', `/api/habits/${id}/marks/${TODAY}`);
  await stop();
  await start();
  assert.deepEqual((await overview()).habits[0].marks, [TODAY]);
});

test('сервер отдаёт только нужные файлы и отклоняет неверные запросы', async () => {
  const status = async (url, init) => (await fetch(base + url, init)).status;
  assert.equal(await status('/'), 200);
  for (const url of ['/data/habits.db', '/package.json', '/server/app.js', '/..%2fpackage.json', '/api/nope']) {
    assert.equal(await status(url), 404, url);
  }
  const json = { 'Content-Type': 'application/json' };
  assert.equal(await status('/api/habits', { method: 'POST', headers: json, body: '{bad' }), 400);
  assert.equal(await status('/api/habits', { method: 'POST', body: '{}' }), 415);
});
