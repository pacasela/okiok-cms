#!/usr/bin/env node
/**
 * Подготовка OkiOk CMS к первому запуску:
 *   1. создаёт server/.env (если нет) и генерирует JWT_SECRET;
 *   2. проверяет DATABASE_URL;
 *   3. применяет миграции и начальные данные (seed);
 *   4. собирает фронтенд в dist/ (если сборки ещё нет).
 *
 * Запуск: npm run setup (или start.cmd / ./start.sh)
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_DIR = path.join(ROOT, 'server');
const ENV_PATH = path.join(SERVER_DIR, '.env');
const EXAMPLE_PATH = path.join(SERVER_DIR, '.env.example');
const SEEDED_MARKER = path.join(SERVER_DIR, '.seeded');
const DIST_INDEX = path.join(ROOT, 'dist', 'index.html');

function log(message) {
  console.log(`[setup] ${message}`);
}

function fail(message) {
  console.error(`[setup] ОШИБКА: ${message}`);
  process.exit(1);
}

function generateSecret() {
  return crypto.randomBytes(48).toString('hex');
}

function parseEnv(raw) {
  const values = {};
  for (const line of String(raw ?? '').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match) values[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
  return values;
}

function readEnvFile() {
  return fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
}

/** Создаёт server/.env и гарантирует валидный JWT_SECRET. */
function ensureEnv() {
  if (!fs.existsSync(ENV_PATH)) {
    if (!fs.existsSync(EXAMPLE_PATH)) fail('нет server/.env.example');
    const content = fs
      .readFileSync(EXAMPLE_PATH, 'utf8')
      .replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${generateSecret()}`);
    fs.writeFileSync(ENV_PATH, content);
    log('создан server/.env, JWT_SECRET сгенерирован');
    return;
  }

  let raw = readEnvFile();
  const secret = (parseEnv(raw).JWT_SECRET || '').trim();
  const placeholder = /^(your-secret-change-me|change-me|changeme|secret|example)$/i.test(secret);
  if (!secret || placeholder) {
    const line = `JWT_SECRET=${generateSecret()}`;
    raw = /^JWT_SECRET=.*$/m.test(raw)
      ? raw.replace(/^JWT_SECRET=.*$/m, line)
      : `${raw.trimEnd()}\n${line}\n`;
    fs.writeFileSync(ENV_PATH, raw);
    log('JWT_SECRET сгенерирован и записан в server/.env');
  }
}

function runNode(script, args = []) {
  const result = spawnSync(process.execPath, [path.join(ROOT, script), ...args], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    fail(`команда "${script}" завершилась с ошибкой (код ${result.status})`);
  }
}

function main() {
  ensureEnv();
  const env = { ...parseEnv(readEnvFile()), ...process.env };
  const databaseUrl = String(env.DATABASE_URL || '').trim();
  const isPlaceholder = !databaseUrl || /user:pass@|change-me|example/i.test(databaseUrl);

  if (isPlaceholder) {
    console.log(`
[setup] DATABASE_URL не настроен.

1. Установите и запустите PostgreSQL 14+ (рекомендуется 16).
2. Создайте базу и пользователя:
     CREATE USER board_user WITH PASSWORD 'ваш_пароль';
     CREATE DATABASE board_main OWNER board_user;
3. Откройте server/.env и укажите:
     DATABASE_URL=postgres://board_user:ваш_пароль@localhost:5432/board_main
4. Запустите start.cmd / ./start.sh снова.
`);
    process.exit(1);
  }

  log('применяю миграции...');
  runNode(path.join('server', 'migrate.js'));

  if (!fs.existsSync(SEEDED_MARKER)) {
    log('загружаю начальные данные (seed)...');
    runNode(path.join('server', 'seed.js'));
    fs.writeFileSync(SEEDED_MARKER, `${new Date().toISOString()}\n`);
  } else {
    log('начальные данные уже загружены (server/.seeded)');
  }

  if (!fs.existsSync(DIST_INDEX)) {
    log('собираю фронтенд...');
    const vite = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
    if (!fs.existsSync(vite)) fail('зависимости не установлены: выполните npm install');
    const result = spawnSync(process.execPath, [vite, 'build'], { cwd: ROOT, stdio: 'inherit' });
    if (result.status !== 0) fail('сборка фронтенда завершилась с ошибкой');
  } else {
    log('сборка фронтенда уже есть (dist/index.html)');
  }

  log('готово. Запуск: npm start');
}

main();
