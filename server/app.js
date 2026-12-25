'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createHabits, ApiError } = require('./habits');
const { isSame, sessionCookie, hasSession } = require('./session');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MAX_BODY = 64 * 1024;

// Отдаются только эти файлы, поэтому база и исходники сервера недоступны
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8']
};

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new ApiError(413, 'Слишком большой запрос');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readJson(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    throw new ApiError(415, 'Ожидался Content-Type: application/json');
  }
  const body = await readBody(req);
  try {
    return JSON.parse(body);
  } catch {
    throw new ApiError(400, 'Некорректный JSON');
  }
}

function loginPage(failed) {
  const html = fs.readFileSync(path.join(PUBLIC_DIR, 'login.html'), 'utf8');
  return failed ? html.replace('role="alert" hidden', 'role="alert"') : html;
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

    const sendLogin = (failed) => {
      res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(loginPage(failed));
    };

    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/login') {
        if (password && req.method === 'POST') {
          const given = new URLSearchParams(await readBody(req)).get('password') || '';
          if (!isSame(given.trim(), password)) return sendLogin(true);
          res.setHeader('Set-Cookie', sessionCookie(password, req.headers['x-forwarded-proto'] === 'https'));
        }
        return res.writeHead(303, { Location: '/' }).end();
      }
      // Без входа доступны только страница входа и её стили
      if (password && url.pathname !== '/style.css' && !hasSession(req.headers.cookie, password)) {
        return url.pathname === '/' ? sendLogin(false) : send(401, { error: 'Нужен пароль' });
      }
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
