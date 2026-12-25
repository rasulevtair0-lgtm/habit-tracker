'use strict';

// Точка входа для Vercel. Локально приложение запускает server/index.js.

const { createHandler } = require('../server/app');
const { vercelConfig } = require('../server/config');
const { openDatabase } = require('../server/db');

// Подключение переживает запрос и используется следующими
let ready;

async function start() {
  const { database, getToday, password } = vercelConfig(process.env);
  return createHandler(await openDatabase(database), getToday, password);
}

module.exports = async (req, res) => {
  let handler;
  try {
    ready ??= start();
    handler = await ready;
  } catch (err) {
    ready = undefined; // следующий запрос попробует снова
    console.error(err.message);
    res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ error: 'Приложение не настроено или база недоступна. Подробности в логах Vercel' }));
  }
  return handler(req, res);
};
