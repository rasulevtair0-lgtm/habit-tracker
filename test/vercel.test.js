'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServer } = require('../server/app');
const { vercelConfig } = require('../server/config');
const { sessionCookie, hasSession } = require('../server/session');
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
    const get = (url, cookie) => fetch(base + url, { headers: cookie ? { cookie } : {} });
    const login = (password) => fetch(base + '/login', {
      method: 'POST', redirect: 'manual', body: new URLSearchParams({ password })
    });

    const page = await get('/');
    assert.equal(page.status, 401);
    assert.match(await page.text(), /action="\/login"[^]*role="alert" hidden/);
    assert.equal((await get('/style.css')).status, 200);
    for (const url of ['/app.js', '/api/overview']) assert.equal((await get(url)).status, 401, url);

    const wrong = await login('нет');
    assert.equal(wrong.status, 401);
    assert.equal(wrong.headers.get('set-cookie'), null);
    assert.match(await wrong.text(), /role="alert">Неверный пароль/);

    const ok = await login(ENV.APP_PASSWORD);
    assert.equal(ok.status, 303);
    assert.match(ok.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
    const cookie = ok.headers.get('set-cookie').split(';')[0];
    assert.equal((await get('/app.js', cookie)).status, 200);
    assert.equal((await get('/app.js', cookie + 'x')).status, 401);
  });
});

test('сеанс истекает и не переживает смену пароля', () => {
  const now = Date.now();
  const cookie = sessionCookie('a', true, now).split(';')[0];
  assert.equal(hasSession(cookie, 'a', now), true);
  assert.equal(hasSession(cookie, 'b', now), false);
  assert.equal(hasSession(cookie, 'a', now + 31 * 86400000), false);
  assert.equal(hasSession(cookie.replace(/=\d+/, '=99999999999'), 'a', now), false);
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
