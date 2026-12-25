'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createHabits, ApiError } = require('./habits');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MAX_BODY = 64 * 1024;

// Отдаются только эти файлы, поэтому база и исходники сервера недоступны
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8']
};

async function readJson(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    throw new ApiError(415, 'Ожидался Content-Type: application/json');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new ApiError(413, 'Слишком большой запрос');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ApiError(400, 'Некорректный JSON');
  }
}

const sha256 = (text) => crypto.createHash('sha256').update(text).digest();

// HTTP Basic: окно входа показывает сам браузер, логин может быть любым
function isAuthorized(req, password) {
  const encoded = /^Basic (.+)$/i.exec(req.headers.authorization || '')?.[1];
  if (!encoded) return false;
  const pair = Buffer.from(encoded, 'base64').toString('utf8');
  const colon = pair.indexOf(':');
  return colon >= 0 && crypto.timingSafeEqual(sha256(pair.slice(colon + 1)), sha256(password));
}

// Без password вход не требуется: так приложение работает локально
function createHandler(db, getToday, password) {
  const habits = createHabits(db, getToday);

  // Возвращает [код, тело]
  async function handleApi(req, url) {
    const { method } = req;
    const { pathname } = url;

    if (method === 'GET' && pathname === '/api/overview') {
      return [200, await habits.overview(url.searchParams.get('week') ?? undefined)];
    }
    if (method === 'POST' && pathname === '/api/habits') {
      return [201, await habits.create(await readJson(req))];
    }
    const habit = /^\/api\/habits\/(\d{1,15})$/.exec(pathname);
    if (habit && method === 'PATCH') {
      return [200, await habits.update(Number(habit[1]), await readJson(req))];
    }
    if (habit && method === 'DELETE') {
      await habits.remove(Number(habit[1]));
      return [204];
    }
    const mark = /^\/api\/habits\/(\d{1,15})\/marks\/([^/]+)$/.exec(pathname);
    if (mark && (method === 'PUT' || method === 'DELETE')) {
      await habits.setMark(Number(mark[1]), mark[2], method === 'PUT');
      return [204];
    }
    throw new ApiError(404, 'Маршрут не найден');
  }

  return async (req, res) => {
    const send = (status, body) => {
      if (body === undefined) return res.writeHead(status).end();
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };

    if (password && !isAuthorized(req, password)) {
      res.setHeader('WWW-Authenticate', 'Basic realm="Habit tracker", charset="UTF-8"');
      return send(401, { error: 'Нужен пароль' });
    }

    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) {
        return send(...await handleApi(req, url));
      }
      const file = Object.hasOwn(STATIC, url.pathname) ? STATIC[url.pathname] : null;
      if (!file || (req.method !== 'GET' && req.method !== 'HEAD')) throw new ApiError(404, 'Не найдено');
      const content = fs.readFileSync(path.join(PUBLIC_DIR, file[0]));
      res.writeHead(200, { 'Content-Type': file[1], 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : content);
    } catch (err) {
      if (err instanceof ApiError) return send(err.status, { error: err.message });
      console.error(err);
      send(500, { error: 'Внутренняя ошибка сервера' });
    }
  };
}

const createServer = (...args) => http.createServer(createHandler(...args));

module.exports = { createHandler, createServer };
