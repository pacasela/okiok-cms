import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pool from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(__dirname, '..', 'db', 'migrations');

/** Числовой префикс миграции: 012_auctions.sql -> 12. */
function migrationNumber(filename) {
  const match = /^(\d+)/.exec(filename);
  return match ? Number.parseInt(match[1], 10) : Number.POSITIVE_INFINITY;
}

function compareMigrations(a, b) {
  const na = migrationNumber(a);
  const nb = migrationNumber(b);
  if (na !== nb) return na - nb;
  return a.localeCompare(b, 'ru');
}

async function run() {
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Директория миграций не найдена: ${migrationsDir}`);
  }

  // Учёт применённых миграций: без него migrate.js перезапускает ВСЕ файлы
  // на каждом деплое, и любая неидемпотентная миграция разрушает данные.
  await pool.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       filename text PRIMARY KEY,
       applied_at timestamptz NOT NULL DEFAULT now()
     )`
  );
  const { rows: appliedRows } = await pool.query('SELECT filename FROM schema_migrations');
  const applied = new Set(appliedRows.map((r) => r.filename));

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort(compareMigrations); // числовой префикс, а не лексикография ('076' шёл перед '012')

  // Дубли номеров недопустимы для НОВЫХ миграций: два файла с одним номером
  // применяются в неопределённом порядке. Исторические дубли (012, 057,
  // 058, 066), уже записанные в schema_migrations, не ломают деплой — только
  // предупреждаем. СУЩЕСТВУЮЩИЕ файлы переименовывать нельзя.
  const byNumber = new Map();
  for (const file of files) {
    const number = migrationNumber(file);
    if (!Number.isFinite(number)) continue;
    if (!byNumber.has(number)) byNumber.set(number, []);
    byNumber.get(number).push(file);
  }
  const duplicates = [...byNumber.entries()].filter(([, group]) => group.length > 1);
  const blocking = duplicates.filter(([, group]) => group.some((file) => !applied.has(file)));
  if (blocking.length) {
    const details = blocking
      .map(([number, group]) => `  ${String(number).padStart(3, '0')}: ${group.join(', ')}`)
      .join('\n');
    throw new Error(
      `Найдены дубли номеров миграций, один из файлов ещё не применён:\n${details}\n`
      + 'Дайте новой миграции свободный номер (после максимального). '
      + 'Существующие файлы переименовывать нельзя.'
    );
  }
  if (duplicates.length) {
    console.warn('Внимание: исторические дубли номеров (все уже применены): '
      + duplicates.map(([n, group]) => `${String(n).padStart(3, '0')} -> ${group.join(', ')}`).join('; '));
  }

  console.log(`Найдено миграций: ${files.length} (уже применено: ${applied.size})`);
  const client = await pool.connect();
  try {
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      console.log(`>>> Применяю миграцию: ${file}`);
      // BEGIN/COMMIT и запись в журнал — на одном клиенте и в одной транзакции:
      // при ошибке миграция не останется «полуприменённой».
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING',
          [file]
        );
        await client.query('COMMIT');
        console.log(`    OK: ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Миграция ${file} не применена (транзакция откачена): ${err.message}`);
      }
    }
  } finally {
    client.release();
  }
}

try {
  await run();
  console.log('Миграции успешно применены.');
} catch (err) {
  console.error('Ошибка при выполнении миграций:', err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
