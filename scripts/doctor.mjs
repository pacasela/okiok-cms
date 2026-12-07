#!/usr/bin/env node
/**
 * Диагностика VibeBoard CMS.
 *
 * Запуск: npm run doctor
 *
 * Проверяет окружение, файлы, .env, доступность PostgreSQL, применённые
 * миграции, права на запись и занятость порта. Ничего не меняет.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SERVER_DIR = path.join(ROOT, 'server');
const ENV_PATH = path.join(SERVER_DIR, '.env');
const MARKER_PATH = path.join(SERVER_DIR, '.installed');
const MIGRATIONS_DIR = path.join(ROOT, 'db', 'migrations');
const DIST_INDEX = path.join(ROOT, 'dist', 'index.html');
const UPLOADS_DIR = path.join(SERVER_DIR, 'uploads');

const results = [];

function add(level, title, detail, hint) {
  results.push({ level, title, detail, hint });
}

function rel(target) {
  return path.relative(ROOT, target).split(path.sep).join('/') || '.';
}

function canWrite(dir) {
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function maskDatabaseUrl(value) {
  try {
    const url = new URL(value);
    if (url.password) url.password = '***';
    return url.toString();
  } catch {
    return '(не удалось разобрать DATABASE_URL)';
  }
}

function checkPort(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', (err) => {
      resolve({ free: false, code: err.code });
    });
    server.once('listening', () => {
      server.close(() => resolve({ free: true }));
    });
    server.listen(port, '0.0.0.0');
  });
}

function readEnvFile() {
  if (!fs.existsSync(ENV_PATH)) return null;
  const raw = fs.readFileSync(ENV_PATH, 'utf8').replace(/^\uFEFF/, '');
  const values = {};
  for (const line of raw.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match) values[match[1]] = match[2];
  }
  return values;
}

async function main() {
  console.log('VibeBoard CMS — диагностика\n');

  // Node.js
  const major = Number(process.versions.node.split('.')[0]);
  add(
    major >= 18 ? 'ok' : 'fail',
    'Node.js',
    `v${process.versions.node}`,
    major >= 18 ? '' : 'Установите Node.js 18+ (рекомендуется 20 LTS): https://nodejs.org/'
  );

  // Зависимости
  const depsReady = fs.existsSync(path.join(ROOT, 'node_modules', 'express'));
  add(
    depsReady ? 'ok' : 'fail',
    'Зависимости',
    depsReady ? 'node_modules на месте' : 'node_modules отсутствует или неполный',
    depsReady ? '' : 'Выполните: npm install'
  );

  // Фронтенд
  const distReady = fs.existsSync(DIST_INDEX);
  add(
    distReady ? 'ok' : 'warn',
    'Собранный фронтенд',
    distReady ? 'dist/index.html найден' : 'dist/index.html отсутствует',
    distReady ? '' : 'Выполните: npm run build'
  );

  // Каталоги
  const migrationsReady = fs.existsSync(MIGRATIONS_DIR);
  add(
    migrationsReady ? 'ok' : 'fail',
    'Миграции',
    migrationsReady ? `${rel(MIGRATIONS_DIR)} найден` : `${rel(MIGRATIONS_DIR)} отсутствует`,
    migrationsReady ? '' : 'Распакуйте архив CMS полностью — без db/migrations установка невозможна.'
  );

  for (const [title, dir] of [
    ['Запись в server/', SERVER_DIR],
    ['Запись в server/uploads', UPLOADS_DIR],
  ]) {
    if (!fs.existsSync(dir)) {
      add('warn', title, 'каталог отсутствует', `Создайте каталог: ${rel(dir)}`);
      continue;
    }
    add(
      canWrite(dir) ? 'ok' : 'fail',
      title,
      canWrite(dir) ? 'доступна' : 'нет прав на запись',
      canWrite(dir) ? '' : `Выдайте права на ${rel(dir)} пользователю, от которого запущен сервер.`
    );
  }

  // .env
  const envFile = readEnvFile();
  const installed = fs.existsSync(MARKER_PATH);
  if (!envFile) {
    add(
      'warn',
      'server/.env',
      'файла нет — при запуске откроется браузерный установщик',
      'Это нормально для первой установки. Запустите npm start и откройте /install.'
    );
  } else {
    const dbUrl = envFile.DATABASE_URL || '';
    const secret = envFile.JWT_SECRET || '';
    const placeholder = /^(your-secret-change-me|change-me|changeme|secret|example)$/i.test(secret.trim());
    const envOk = Boolean(dbUrl) && Boolean(secret) && !placeholder;
    add(
      envOk ? 'ok' : 'fail',
      'server/.env',
      envOk
        ? `DATABASE_URL=${maskDatabaseUrl(dbUrl)}, JWT_SECRET задан`
        : 'DATABASE_URL или JWT_SECRET отсутствует/является заглушкой',
      envOk ? '' : 'Удалите server/.env и запустите npm start — установщик создаст его заново.'
    );
  }

  add(
    installed ? 'ok' : 'warn',
    'Статус установки',
    installed ? 'server/.installed найден' : 'маркер установки отсутствует',
    installed ? '' : 'CMS ещё не установлена — запустите npm start и пройдите установку в браузере.'
  );

  // Порт
  const port = Number(envFile?.PORT || process.env.PORT || 3021);
  const portState = await checkPort(port);
  add(
    portState.free ? 'ok' : 'warn',
    `Порт ${port}`,
    portState.free ? 'свободен' : 'уже занят другим процессом',
    portState.free
      ? ''
      : `Если сервер уже запущен — это нормально. Иначе остановите процесс на порту ${port} или задайте PORT в server/.env.`
  );

  // База данных
  if (!envFile?.DATABASE_URL) {
    add('warn', 'PostgreSQL', 'проверка пропущена — нет DATABASE_URL', '');
  } else {
    loadEnv({ path: ENV_PATH, override: false });
    // TLS только с проверкой сертификата (как в server/db.js). CA задаётся
    // через DATABASE_SSL_CA; без него используется системное хранилище доверия.
    const sslEnabled =
      (envFile.DATABASE_SSL || process.env.DATABASE_SSL) === 'true';
    const caPath = envFile.DATABASE_SSL_CA || process.env.DATABASE_SSL_CA;
    let ssl;
    if (sslEnabled) {
      const caExists = caPath ? fs.existsSync(caPath) : false;
      if (caPath && !caExists) {
        add('warn', 'PostgreSQL (TLS)', `DATABASE_SSL_CA не найден: ${caPath}`,
          'Укажите действительный путь к корневому CA; проверка сертификата не отключается.');
      }
      ssl = {
        rejectUnauthorized: true,
        ...(caExists ? { ca: fs.readFileSync(caPath, 'utf8') } : {}),
      };
    }
    const client = new pg.Client({
      connectionString: envFile.DATABASE_URL,
      ...(ssl ? { ssl } : {}),
      connectionTimeoutMillis: 5000,
    });
    try {
      await client.connect();
      const { rows } = await client.query(
        'SELECT current_database() AS database, version() AS version'
      );
      add(
        'ok',
        'PostgreSQL',
        `${rows[0]?.database || '?'} · ${String(rows[0]?.version || '').split(' ').slice(0, 2).join(' ')}`
      );

      const files = fs.existsSync(MIGRATIONS_DIR)
        ? fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()
        : [];
      let applied = new Set();
      let hasTable = false;
      try {
        const { rows: appliedRows } = await client.query('SELECT filename FROM schema_migrations');
        applied = new Set(appliedRows.map((r) => r.filename));
        hasTable = true;
      } catch (err) {
        if (err.code !== '42P01') throw err;
      }
      const pending = files.filter((f) => !applied.has(f));
      add(
        hasTable ? 'ok' : 'warn',
        'Миграции в базе',
        hasTable
          ? `применено ${applied.size} из ${files.length}${pending.length ? `, ожидают: ${pending.length}` : ''}`
          : 'таблица schema_migrations ещё не создана',
        pending.length
          ? `Примените миграции: npm run migrate${pending.length <= 3 ? ` (${pending.join(', ')})` : ''}`
          : ''
      );
    } catch (err) {
      add(
        'fail',
        'PostgreSQL',
        err.code === 'ECONNREFUSED'
          ? 'сервер базы не отвечает'
          : err.code === '28P01'
            ? 'неверный пароль пользователя базы'
            : err.message,
        'Проверьте, что PostgreSQL запущен, и параметры DATABASE_URL в server/.env.'
      );
    } finally {
      await client.end().catch(() => {});
    }
  }

  // Вывод
  const icons = { ok: '✓', warn: '!', fail: '×' };
  for (const item of results) {
    console.log(`${icons[item.level]} ${item.title}: ${item.detail}`);
    if (item.hint) console.log(`   → ${item.hint}`);
  }

  const failed = results.filter((r) => r.level === 'fail').length;
  const warned = results.filter((r) => r.level === 'warn').length;
  console.log(
    `\nИтог: ${results.length - failed - warned} ок, ${warned} предупреждений, ${failed} ошибок.`
  );
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('Диагностика упала:', err);
  process.exit(1);
});
