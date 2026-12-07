import './env.js';
import fs from 'node:fs';
import pg from 'pg';

const { Pool } = pg;

// Локальная БД работает без TLS — DATABASE_SSL не задан, поведение не меняется.
// Для внешнего PostgreSQL включаем TLS только с проверкой сертификата:
//   DATABASE_SSL=true DATABASE_SSL_CA=/path/to/ca.crt
// rejectUnauthorized: false здесь намеренно запрещён (mitm-риск).
const sslEnabled = process.env.DATABASE_SSL === 'true';
let ssl;
if (sslEnabled) {
  const caPath = process.env.DATABASE_SSL_CA;
  if (!caPath) {
    throw new Error(
      'DATABASE_SSL=true требует DATABASE_SSL_CA с путём к корневому CA.'
    );
  }
  if (!fs.existsSync(caPath)) {
    throw new Error(`DATABASE_SSL_CA не найден: ${caPath}`);
  }
  ssl = { rejectUnauthorized: true, ca: fs.readFileSync(caPath, 'utf8') };
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ...(ssl ? { ssl } : {}),
  // Allow reuse across module instances and during cold starts
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  // Соединение, убитое на стороне сервера (перезапуск Postgres, сетевой блип),
  // иначе эмитит 'error' на пул без обработчика — и Node завершает процесс.
  // Логируем и продолжаем: следующий запрос возьмёт новое соединение.
  allowExitOnIdle: false,
});

pool.on('error', (err) => {
  console.error('[db] idle client error:', err.message);
});

export default pool;