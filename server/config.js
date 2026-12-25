'use strict';

const { databaseConfig } = require('./db');
const { todayIn } = require('./stats');

// Настройки сервера на Vercel. Там нет ни постоянного диска, ни вашего часового пояса,
// а адрес открыт всем, поэтому без любой из этих переменных приложение не запускается.
const REQUIRED = ['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'APP_PASSWORD', 'APP_TIMEZONE'];

function vercelConfig(env) {
  const missing = REQUIRED.filter((name) => !env[name]?.trim());
  if (missing.length) throw new Error(`Не заданы переменные окружения: ${missing.join(', ')}`);
  return { database: databaseConfig(env), ...appOptions(env) };
}

// Локально обе переменные необязательны
function appOptions(env) {
  const timeZone = env.APP_TIMEZONE?.trim();
  if (timeZone) {
    try {
      todayIn(timeZone);
    } catch {
      throw new Error('Неверный APP_TIMEZONE, пример правильного значения: Europe/Berlin');
    }
  }
  return {
    password: env.APP_PASSWORD?.trim() || undefined,
    getToday: timeZone ? () => todayIn(timeZone) : undefined
  };
}

module.exports = { vercelConfig, appOptions };
