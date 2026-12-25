'use strict';

const { databaseConfig, openDatabase } = require('./db');
const { createServer } = require('./app');
const { appOptions } = require('./config');

const PORT = Number(process.env.PORT) || 3100;

async function main() {
  const config = databaseConfig(process.env);
  const { getToday, password } = appOptions(process.env);
  let db;
  try {
    db = await openDatabase(config);
  } catch (err) {
    throw new Error(`Не удалось открыть базу ${config.url}: ${err.message}`, { cause: err });
  }
  const server = createServer(db, getToday, password);

  server.on('error', (err) => {
    console.error(err.code === 'EADDRINUSE'
      ? `Порт ${PORT} занят. Запустите на другом: PORT=3101 npm start`
      : err.message);
    process.exit(1);
  });

  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Трекер привычек: http://127.0.0.1:${PORT}`);
    console.log(`База данных: ${config.authToken ? 'Turso' : 'локальный файл'}, ${config.url}`);
  });

  function shutdown() {
    server.close(() => {
      db.close();
      process.exit(0);
    });
    server.closeAllConnections();
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
