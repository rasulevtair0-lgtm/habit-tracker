'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServer } = require('../server/app');
const { vercelConfig } = require('../server/config');
const vercelHandler = require('../api/index');

const ENV = {
  TURSO_DATABASE_URL: 'libsql://example.turso.io', TURSO_AUTH_TOKEN: 't',
  APP_PASSWORD: 'секрет:1', APP_TIMEZONE: 'Asia/Tokyo'
};

async function withServer(server, fn) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test('на Vercel обязательны все переменные', () => {
  assert.equal(vercelConfig(ENV).password, ENV.APP_PASSWORD);
  for (const name of Object.keys(ENV)) {
    assert.throws(() => vercelConfig({ ...ENV, [name]: '' }), new RegExp(name));
  }
  assert.throws(() => vercelConfig({ ...ENV, APP_TIMEZONE: 'Nowhere' }), /APP_TIMEZONE/);
});

test('пароль закрывает и страницу, и API', async () => {
  // До базы запросы дойти не должны, поэтому её нет
  await withServer(createServer(null, undefined, ENV.APP_PASSWORD), async (base) => {
    const status = async (url, password) => (await fetch(base + url, {
      headers: password === undefined ? {} : { Authorization: 'Basic ' + Buffer.from('me:' + password).toString('base64') }
    })).status;
    for (const url of ['/', '/app.js', '/api/overview']) {
      assert.equal(await status(url), 401, url);
      assert.equal(await status(url, 'нет'), 401, url);
    }
    assert.equal(await status('/', ENV.APP_PASSWORD), 200);
    assert.match((await fetch(base)).headers.get('www-authenticate'), /^Basic /);
  });
});

test('без настроек функция Vercel закрыта', async (t) => {
  t.mock.method(console, 'error', () => {});
  const saved = process.env.APP_PASSWORD;
  delete process.env.APP_PASSWORD;
  try {
    await withServer(http.createServer(vercelHandler), async (base) => {
      assert.equal((await fetch(base)).status, 503);
    });
  } finally {
    if (saved !== undefined) process.env.APP_PASSWORD = saved;
  }
});
