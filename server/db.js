'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS habits (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    color       TEXT NOT NULL,
    goal        INTEGER NOT NULL CHECK (goal BETWEEN 1 AND 7),
    archived    INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at  TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS marks (
    habit_id  INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
    date      TEXT NOT NULL,
    PRIMARY KEY (habit_id, date)
  ) WITHOUT ROWID`
];

// С TURSO_DATABASE_URL данные лежат в Turso, без него — в локальном файле
function databaseConfig(env) {
  const url = env.TURSO_DATABASE_URL?.trim();
  if (url) {
    const authToken = env.TURSO_AUTH_TOKEN?.trim();
    if (!authToken) throw new Error('Задан TURSO_DATABASE_URL, но нет TURSO_AUTH_TOKEN. Проверьте файл .env');
    return { url, authToken };
  }
  const file = path.resolve(env.DB_PATH || path.join(__dirname, '..', 'data', 'habits.db'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return { url: pathToFileURL(file).href };
}

async function openDatabase(config) {
  // Для Turso хватает сетевого клиента, модуль для локальных файлов на Vercel не нужен
  const { createClient } = config.url.startsWith('file:')
    ? require('@libsql/client')
    : require('@libsql/client/web');
  const db = createClient(config);
  try {
    await db.batch(SCHEMA, 'write');
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}

module.exports = { databaseConfig, openDatabase };
