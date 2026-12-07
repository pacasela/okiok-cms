/**
 * Универсальный загрузчик Expansion-модулей OkiOk.
 *
 * Модуль — это НЕ кусок кода в ядре, а отдельный пакет:
 *
 *   modules/<id>/module.json
 *   modules/<id>/backend/index.js      — optional, register(ctx)
 *   modules/<id>/migrations/*.sql      — optional, own DB schema
 *   modules/<id>/public/*              — optional, frontend assets
 *
 * Ядро делает только 5 вещей:
 *   1. находит module.json;
 *   2. сохраняет/обновляет метаданные в runtime_modules;
 *   3. применяет миграции модуля (журнал module_migrations);
 *   4. вызывает backend register(ctx) и монтирует его роутеры под
 *      /api/<sub> и /api/v1/<sub> с общим apiLimiter;
 *   5. раздаёт ТОЛЬКО папку public/ по /modules/<id>/.
 *
 * Никаких `if (moduleId === 'ads')` в ядре нет.
 *
 * Роутеры /api и /modules монтируются в app.js как mutable-объекты до 404/SPA,
 * поэтому ARCHIVE-установка через админку подключает backend и ассеты без
 * перезапуска процесса.
 */

import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createModulesRouter } from '../routes/modules.js';
import { MODULE_ZIP_LIMITS, readModuleZip } from './zip.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..', '..');
const modulesDir = path.join(projectRoot, 'modules');

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** Живое состояние загрузчика (для /api/modules/* и админки). */
const state = {
  manifests: [],
  apiMounts: [],
  backendLoaded: [],
  errors: [],
  moduleErrors: {},
  enabled: {},
};

export function getRuntimeModuleState() {
  return state;
}

function httpError(status, message, publicMessage = message) {
  const err = new Error(message);
  err.status = status;
  err.publicMessage = publicMessage;
  return err;
}

function normalizeManifest(raw, moduleDir, dirName) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw httpError(400, 'module.json должен быть объектом');
  }
  const id = String(raw.id ?? dirName);
  if (!ID_RE.test(id)) {
    throw httpError(400, `Некорректный id модуля: ${id}`);
  }

  const backend = raw.backend && typeof raw.backend === 'object' ? raw.backend : {};
  const frontend = raw.frontend && typeof raw.frontend === 'object' ? raw.frontend : {};

  const manifest = {
    id,
    name: String(raw.name ?? id),
    version: String(raw.version ?? '1.0.0'),
    description: String(raw.description ?? ''),
    backend: {
      entry: String(backend.entry ?? 'backend/index.js'),
      migrations: String(backend.migrations ?? 'migrations'),
    },
    frontend: {
      publicDir: String(frontend.publicDir ?? 'public'),
      entry: String(frontend.entry ?? 'frontend.js'),
      css: Array.isArray(frontend.css) ? frontend.css.map(String) : [],
    },
    raw,
  };

  return { ...manifest, moduleDir, manifestPath: path.join(moduleDir, 'module.json') };
}

function resolveInside(baseDir, relativePath, label) {
  const resolved = path.resolve(baseDir, String(relativePath ?? ''));
  if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
    throw httpError(400, `${label} модуля выходит за пределы пакета`);
  }
  return resolved;
}

function discoverManifests() {
  if (!fs.existsSync(modulesDir)) return [];

  const found = [];
  for (const entry of fs.readdirSync(modulesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (!ID_RE.test(entry.name)) {
      // Временные каталоги установки начинаются с ".install-".
      if (!entry.name.startsWith('.install-')) {
        state.errors.push(`Пропущена папка модуля с недопустимым именем: ${entry.name}`);
      }
      continue;
    }

    const moduleDir = path.join(modulesDir, entry.name);
    const manifestPath = path.join(moduleDir, 'module.json');
    if (!fs.existsSync(manifestPath)) continue;

    try {
      const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      found.push(normalizeManifest(raw, moduleDir, entry.name));
    } catch (err) {
      state.errors.push(`${entry.name}: ${err.message}`);
    }
  }
  return found;
}

async function ensureRegistryTables(pool) {
  // migration 069 делает то же самое, но страховка нужна, чтобы загрузчик не
  // ронял сервер, если migrate ещё не применялся на конкретном деплое.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS runtime_modules (
      id text PRIMARY KEY,
      name text NOT NULL,
      version text NOT NULL DEFAULT '1.0.0',
      description text,
      enabled boolean NOT NULL DEFAULT true,
      manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
      frontend_entry text,
      backend_entry text,
      installed_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS module_migrations (
      module_id text NOT NULL,
      filename text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (module_id, filename)
    )
  `);
}

async function upsertModule(pool, manifest) {
  await pool.query(
    `INSERT INTO runtime_modules
       (id, name, version, description, manifest, frontend_entry, backend_entry)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       version = EXCLUDED.version,
       description = EXCLUDED.description,
       manifest = EXCLUDED.manifest,
       frontend_entry = EXCLUDED.frontend_entry,
       backend_entry = EXCLUDED.backend_entry,
       updated_at = now()`,
    [
      manifest.id,
      manifest.name,
      manifest.version,
      manifest.description || null,
      JSON.stringify(manifest.raw ?? {}),
      manifest.frontend.entry || null,
      manifest.backend.entry || null,
    ]
  );
}

async function applyModuleMigrations(pool, manifest) {
  const migrationsDir = resolveInside(
    manifest.moduleDir,
    manifest.backend.migrations,
    'Каталог миграций'
  );
  if (!fs.existsSync(migrationsDir)) return;

  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql') && !file.startsWith('.'))
    .sort();
  if (!files.length) return;

  const { rows } = await pool.query(
    'SELECT filename FROM module_migrations WHERE module_id = $1',
    [manifest.id]
  );
  const applied = new Set(rows.map((row) => row.filename));
  const pending = files.filter((file) => !applied.has(file));
  if (!pending.length) return;

  // Все SQL одного модуля идут в одной транзакции: при ошибке не остаётся
  // наполовину применённой схемы.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const file of pending) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      await client.query(sql);
      await client.query(
        'INSERT INTO module_migrations (module_id, filename) VALUES ($1, $2)',
        [manifest.id, file]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw httpError(500, `миграция модуля ${manifest.id}: ${err.message}`, 'Не удалось применить миграции модуля');
  } finally {
    client.release();
  }
}

/** Меняющийся роутер API. Монтируется в app.js до notFoundApi. */
export function createRuntimeApiRouter(apiLimiter) {
  const router = express.Router();
  if (typeof apiLimiter === 'function') router.use(apiLimiter);
  return router;
}

/** Меняющийся роутер статики. Монтируется в app.js до SPA-fallback. */
export function createRuntimeAssetsRouter() {
  return express.Router();
}

function mountPublicAssets(assetsRouter, manifest) {
  const publicDir = resolveInside(
    manifest.moduleDir,
    manifest.frontend.publicDir,
    'Каталог публичных файлов'
  );
  if (!fs.existsSync(publicDir)) return;

  assetsRouter.use(
    `/${manifest.id}`,
    express.static(publicDir, {
      fallthrough: true,
      index: false,
      dotfiles: 'deny',
      setHeaders(res, filePath) {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        // Ассеты модуля не имеют content-hash: всегда проверяем свежесть.
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        if (!/\.(m?js|css|json|map|png|jpe?g|gif|webp|svg|ico|woff2?|ttf)$/i.test(filePath)) {
          res.setHeader('Content-Disposition', 'attachment');
        }
      },
    })
  );
}

function buildFrontendManifest(manifest) {
  const base = `/modules/${manifest.id}`;
  return {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    entry: `${base}/${manifest.frontend.entry.replace(/^\/+/, '')}`,
    css: manifest.frontend.css.map((file) => `${base}/${file.replace(/^\/+/, '')}`),
  };
}

function validateApiMounts(rawMounts) {
  if (!Array.isArray(rawMounts)) return [];
  const mounts = [];
  for (const mount of rawMounts) {
    if (!Array.isArray(mount) || typeof mount[0] !== 'string') {
      throw httpError(500, 'apiMounts должен содержать массивы [path, ...handlers]', 'Ошибка модуля');
    }
    const sub = mount[0];
    if (!sub.startsWith('/') || sub.includes('..') || sub.includes('//')) {
      throw httpError(500, `Недопустимый API path модуля: ${sub}`, 'Ошибка модуля');
    }
    mounts.push([sub, ...mount.slice(1)]);
  }
  return mounts;
}

/** Только готовит роуты, не меняя состояние ядра (откат при ошибке). */
async function prepareBackend(manifest, ctx) {
  if (!manifest.backend.entry) return [];
  const entryPath = resolveInside(
    manifest.moduleDir,
    manifest.backend.entry,
    'Backend entry'
  );
  if (!fs.existsSync(entryPath)) {
    throw httpError(
      500,
      `Backend entry не найден: ${manifest.backend.entry}`,
      'Файл backend модуля не найден'
    );
  }

  const imported = await import(pathToFileURL(entryPath).href);
  const register = imported.default ?? imported.register;
  if (typeof register !== 'function') {
    throw httpError(500, 'backend модуля не экспортирует register/default function', 'Ошибка модуля');
  }

  const result = await register({
    pool: ctx.pool,
    auth: ctx.auth,
    adminOnly: ctx.adminOnly,
    asyncHandler: ctx.asyncHandler,
    manifest: manifest.raw ?? manifest,
    moduleDir: manifest.moduleDir,
    projectRoot,
  });

  return validateApiMounts(result?.apiMounts);
}

function isModuleEnabled(id) {
  return state.enabled[id] !== false;
}

/**
 * Backend «присутствует», когда в module.json объявлен entry. Frontend-only
 * модули имеют пустой entry — это корректная конфигурация, а не ошибка.
 * Отсутствие самого файла — уже ошибка загрузки: её покажет prepareBackend
 * и она попадёт в карточку модуля.
 */
function backendPresent(manifest) {
  return Boolean(manifest?.backend?.entry);
}

function setModuleError(id, err) {
  state.moduleErrors[id] = err?.publicMessage || err?.message || String(err);
}

function clearModuleError(id) {
  delete state.moduleErrors[id];
}

function getModuleStatus(manifest) {
  return {
    present: backendPresent(manifest),
    loaded: state.backendLoaded.includes(manifest.id),
    error: state.moduleErrors[manifest.id] ?? null,
  };
}

/** Финальная активация: статика + живые API-роуты + учёт в состоянии. */
function activateModule(manifest, mounts, { apiRouter, assetsRouter }, { withBackend = false } = {}) {
  mountPublicAssets(assetsRouter, manifest);

  for (const [sub, ...handlers] of mounts) {
    apiRouter.use(
      sub,
      (_req, res, next) => {
        if (!isModuleEnabled(manifest.id)) {
          return res.status(404).json({ error: 'Модуль отключён' });
        }
        next();
      },
      ...handlers
    );
    state.apiMounts.push([sub, ...handlers]);
  }

  // backendLoaded означает «register() реально выполнен», а не «activateModule
  // вызван». У frontend-only пакетов с пустым mounts список остаётся пустым.
  if (withBackend && !state.backendLoaded.includes(manifest.id)) {
    state.backendLoaded.push(manifest.id);
  }
}

function removeDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
}

/**
 * Вызывается один раз при старте сервера.
 * app.js монтирует возвращённые/переданные роутеры до 404 и SPA-fallback,
 * поэтому installModuleArchive может добавлять маршруты позже.
 */
export async function initRuntimeModules({ pool, apiRouter, assetsRouter, auth, adminOnly, asyncHandler }) {
  state.manifests = discoverManifests();
  state.enabled = {};
  state.moduleErrors = {};

  const ctx = { pool, auth, adminOnly, asyncHandler };

  try {
    await ensureRegistryTables(pool);
    for (const manifest of state.manifests) {
      await upsertModule(pool, manifest);
      await applyModuleMigrations(pool, manifest);
    }
  } catch (err) {
    // Модули не должны валить весь борд, если БД временно недоступна.
    state.errors.push(`Реестр модулей: ${err.message}`);
    console.warn('[modules] registry/migrations skipped:', err.message);
  }

  try {
    const { rows } = await pool.query('SELECT id, enabled FROM runtime_modules');
    for (const row of rows) state.enabled[row.id] = Boolean(row.enabled);
  } catch {
    /* реестр уже создан выше; оставляем все модули включёнными по умолчанию */
  }
  for (const manifest of state.manifests) {
    if (state.enabled[manifest.id] === undefined) state.enabled[manifest.id] = true;
  }

  for (const manifest of state.manifests) {
    // Ассеты раздаём всегда: активный список решает, грузить их или нет.
    mountPublicAssets(assetsRouter, manifest);

    if (!isModuleEnabled(manifest.id)) {
      clearModuleError(manifest.id);
      continue;
    }
    try {
      const mounts = await prepareBackend(manifest, ctx);
      activateModule(manifest, mounts, { apiRouter, assetsRouter }, {
        withBackend: backendPresent(manifest),
      });
      clearModuleError(manifest.id);
    } catch (err) {
      // Причина видна в карточке конкретного модуля и повторяется кнопкой
      // «Повторить» без перезапуска сервера.
      setModuleError(manifest.id, err);
      console.warn(`[modules] ${manifest.id} backend failed:`, err.message);
    }
  }

  const installLocks = new Set();

  async function installModuleArchive({ buffer, originalName = '' }) {
    const { manifest: rawManifest, files } = readModuleZip(buffer);
    const requestedId = String(rawManifest.id ?? '').trim();
    if (!ID_RE.test(requestedId)) {
      throw httpError(400, `Некорректный id модуля в module.json: ${requestedId || 'не указан'}`);
    }

    const finalDir = path.join(modulesDir, requestedId);
    if (
      installLocks.has(requestedId) ||
      fs.existsSync(finalDir) ||
      state.manifests.some((m) => m.id === requestedId)
    ) {
      throw httpError(409, `Модуль «${requestedId}» уже установлен`, 'Модуль с таким id уже установлен');
    }

    installLocks.add(requestedId);
    let stagingDir = null;
    let finalCreated = false;
    let registryTouched = false;
    let manifestAdded = false;

    try {
      stagingDir = fs.mkdtempSync(path.join(modulesDir, '.install-'));

      for (const file of files) {
        const destination = resolveInside(stagingDir, file.path, 'Файл архива');
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.writeFileSync(destination, file.data, { mode: 0o644, flag: 'wx' });
      }

      fs.renameSync(stagingDir, finalDir);
      stagingDir = null;
      finalCreated = true;

      const installedRaw = JSON.parse(
        fs.readFileSync(path.join(finalDir, 'module.json'), 'utf8').replace(/^\uFEFF/, '')
      );
      const manifest = normalizeManifest(installedRaw, finalDir, requestedId);
      if (manifest.id !== requestedId) {
        throw httpError(400, 'id в module.json изменился во время установки');
      }

      // Сначала проверяем код, затем трогаем БД и только после этого открываем
      // маршруты. Если register() упадёт, на диске не останется мусора.
      const mounts = await prepareBackend(manifest, ctx);

      await ensureRegistryTables(pool);
      await upsertModule(pool, manifest);
      registryTouched = true;
      await applyModuleMigrations(pool, manifest);

      state.enabled[manifest.id] = true;
      clearModuleError(manifest.id);
      activateModule(manifest, mounts, { apiRouter, assetsRouter }, {
        withBackend: backendPresent(manifest),
      });
      state.manifests.push(manifest);
      manifestAdded = true;

      console.log(
        `[modules] installed ${manifest.id}@${manifest.version} from ${path.basename(String(originalName || 'module.zip'))}`
      );
      return {
        module: {
          id: manifest.id,
          name: manifest.name,
          version: manifest.version,
          description: manifest.description,
          frontend: buildFrontendManifest(manifest),
          backend: {
            entry: manifest.backend.entry || null,
            present: backendPresent(manifest),
            loaded: backendPresent(manifest) && state.backendLoaded.includes(manifest.id),
          },
          enabled: true,
        },
      };
    } catch (err) {
      if (manifestAdded) {
        state.manifests = state.manifests.filter((m) => m.id !== requestedId);
      }
      if (registryTouched) {
        try {
          await pool.query('DELETE FROM module_migrations WHERE module_id = $1', [requestedId]);
          await pool.query('DELETE FROM runtime_modules WHERE id = $1', [requestedId]);
        } catch {
          /* best effort */
        }
      }
      if (finalCreated) removeDir(finalDir);
      if (stagingDir) removeDir(stagingDir);
      throw err;
    } finally {
      installLocks.delete(requestedId);
    }
  }

  async function setModuleEnabled(id, enabled) {
    const manifest = state.manifests.find((m) => m.id === id);
    if (!manifest) throw httpError(404, 'Модуль не найден');

    const previous = isModuleEnabled(id);
    // UPSERT вместо UPDATE: строка реестра могла исчезнуть (ручная чистка БД,
    // сбой при установке), но сам пакет на диске есть — управлять им надо.
    const { rows } = await pool.query(
      `INSERT INTO runtime_modules
         (id, name, version, description, enabled, manifest, frontend_entry, backend_entry)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
       ON CONFLICT (id) DO UPDATE SET
         enabled = EXCLUDED.enabled,
         updated_at = now()
       RETURNING id, enabled, updated_at`,
      [
        manifest.id,
        manifest.name,
        manifest.version,
        manifest.description || null,
        enabled,
        JSON.stringify(manifest.raw ?? {}),
        manifest.frontend.entry || null,
        manifest.backend.entry || null,
      ]
    );

    state.enabled[id] = enabled;
    if (!enabled) clearModuleError(id);

    // Frontend-only модуль не имеет register() — активировать нечего.
    if (enabled && !state.backendLoaded.includes(id) && backendPresent(manifest)) {
      try {
        const mounts = await prepareBackend(manifest, ctx);
        activateModule(manifest, mounts, { apiRouter, assetsRouter }, { withBackend: true });
        clearModuleError(id);
      } catch (err) {
        state.enabled[id] = previous;
        setModuleError(id, err);
        try {
          await pool.query('UPDATE runtime_modules SET enabled = $2, updated_at = now() WHERE id = $1', [id, previous]);
        } catch {
          /* best effort */
        }
        throw httpError(500, err.message, 'Не удалось включить backend модуля');
      }
    }

    return rows[0];
  }

  async function retryModuleBackend(id) {
    const manifest = state.manifests.find((m) => m.id === id);
    if (!manifest) throw httpError(404, 'Модуль не найден');
    if (!isModuleEnabled(id)) throw httpError(400, 'Сначала включите модуль');

    if (!backendPresent(manifest)) {
      clearModuleError(id);
      return { present: false, loaded: false, error: null };
    }
    if (state.backendLoaded.includes(id)) {
      clearModuleError(id);
      return { present: true, loaded: true, error: null };
    }

    try {
      const mounts = await prepareBackend(manifest, ctx);
      activateModule(manifest, mounts, { apiRouter, assetsRouter }, { withBackend: true });
      clearModuleError(id);
      return { present: true, loaded: true, error: null };
    } catch (err) {
      setModuleError(id, err);
      throw httpError(500, err.message, 'Не удалось загрузить backend модуля');
    }
  }

  const router = createModulesRouter({
    pool,
    getState: () => state,
    buildFrontendManifest,
    auth,
    adminOnly,
    asyncHandler,
    installModuleArchive,
    setModuleEnabled,
    retryModuleBackend,
    getModuleStatus,
    zipLimits: MODULE_ZIP_LIMITS,
  });

  if (state.errors.length) {
    console.warn('[modules] issues:', state.errors.join(' | '));
  }
  console.log(
    `[modules] discovered=${state.manifests.length} backendLoaded=${state.backendLoaded.length} apiMounts=${state.apiMounts.length}`
  );

  return { router, apiMounts: state.apiMounts, manifests: state.manifests };
}

export default initRuntimeModules;
