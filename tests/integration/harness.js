// Общая обвязка интеграционных тестов API: поднимает реальный server/index.js
// на случайном порту с тестовой БД и даёт cookie-aware HTTP-клиент.
// Тесты пропускаются, если INTEGRATION_DATABASE_URL не задан.

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const integrationDatabaseUrl = process.env.INTEGRATION_DATABASE_URL || '';

/** Подключение к тестовой БД для подготовки данных (только в тестах). */
export async function withDb(fn) {
  const db = new pg.Client({ connectionString: integrationDatabaseUrl });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

/** Опции пропуска для test(name, opts, fn). */
export const integrationOpts = integrationDatabaseUrl
  ? { timeout: 60000 }
  : { skip: 'INTEGRATION_DATABASE_URL не задан' };

let child = null;
let baseUrl = '';

export async function startServer() {
  if (child) return baseUrl;
  const port = 3900 + Math.floor(Math.random() * 100);
  baseUrl = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      DATABASE_URL: integrationDatabaseUrl,
      JWT_SECRET: process.env.JWT_SECRET || 'integration-test-secret-0123456789abcdef',
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });

  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Сервер завершился при старте (код ${child.exitCode}):\n${output.slice(-3000)}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return baseUrl;
    } catch {
      // сервер ещё не поднялся
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Сервер не поднялся за 30 с:\n${output.slice(-3000)}`);
}

export function stopServer() {
  if (!child) return;
  child.kill('SIGTERM');
  child = null;
}

/** HTTP-клиент с cookie-jar (как браузер: сохраняет Set-Cookie между запросами). */
export function client() {
  let cookie = '';
  async function request(method, apiPath, body) {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}/api${apiPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    let data = null;
    try { data = await res.json(); } catch { /* пустой ответ */ }
    return { status: res.status, data };
  }
  return {
    get: (p) => request('GET', p),
    post: (p, b) => request('POST', p, b ?? {}),
    patch: (p, b) => request('PATCH', p, b ?? {}),
    del: (p) => request('DELETE', p),
    get cookie() { return cookie; },
  };
}

export function uniqueEmail(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.example`;
}
