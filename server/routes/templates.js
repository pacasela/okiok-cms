/**
 * Шаблоны и модули OkiOk (schemaVersion 2).
 *
 * Возможности:
 *  - встроенные шаблоны движка (светлая/графит/сланец) можно включать и выключать;
 *  - загруженные ZIP-пакеты (шаблоны и модули) с CSS/токенами/JS/ассетами;
 *  - ровно один активный шаблон сайта + произвольное число включённых модулей;
 *  - глобальный предохранитель `templates_allow_scripts` для исполнения JS;
 *  - безопасная раздача файлов пакета по пути /api/templates/:id/assets/*.
 *
 * Важно: пакеты загружает только администратор, поэтому они считаются
 * доверенным кодом. Но JS не выполняется, пока глобальный переключатель
 * `templates_allow_scripts` выключен (по умолчанию — выключен).
 */
import express from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import multer from 'multer';
import pool from '../db.js';
import { auth, adminOnly, asyncHandler } from '../auth.js';
import cache from '../cache.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();

const ENGINE_VERSION = '2.0.0';
const TEMPLATES_ROOT = path.join(__dirname, '..', 'uploads', 'templates');
const TMP_ROOT = path.join(__dirname, '..', 'uploads', 'templates_tmp');
fs.mkdirSync(TEMPLATES_ROOT, { recursive: true });
fs.mkdirSync(TMP_ROOT, { recursive: true });

const ACTIVE_CACHE_KEY = 'templates:active:v2';
const ACTIVE_TTL = 15 * 1000;

const MAX_ARCHIVE_BYTES = 20 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 80 * 1024 * 1024;
const MAX_ARCHIVE_FILES = 400;

const ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;

/** Разрешённые расширения внутри пакета. */
const ALLOWED_EXT = new Set([
  '.css', '.json', '.js', '.mjs',
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif', '.ico',
  '.woff', '.woff2', '.ttf', '.otf',
  '.webmanifest', '.txt', '.md',
]);

// H-09: SVG — активный контент (встроенный <script>, on*-атрибуты, внешние
// ссылки). Приравниваем его к скриптам: без templates_allow_scripts не
// раздаётся вообще, а при включённом флаге отдаётся в песочнице CSP.
const SCRIPT_EXT = new Set(['.js', '.mjs', '.svg']);

const MIME = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

/**
 * Встроенные шаблоны движка. Они живут в той же таблице, что и загруженные,
 * поэтому админ может их выключать/включать как обычные шаблоны.
 */
const BUILTIN_TEMPLATES = [
  {
    id: 'builtin-light',
    name: 'Светлая',
    version: ENGINE_VERSION,
    type: 'template',
    description: 'Базовая светлая палитра OkiOk. Дневной режим для всего сайта.',
    author: 'OkiOk Engine',
    sort_order: 10,
    manifest: {
      schemaVersion: 2,
      builtin: true,
      theme: 'light',
      capabilities: ['theme'],
      slots: [],
      settings: [],
    },
  },
  {
    id: 'builtin-graphite',
    name: 'Графит',
    version: ENGINE_VERSION,
    type: 'template',
    description: 'Тёмная нейтральная палитра OkiOk.',
    author: 'OkiOk Engine',
    sort_order: 20,
    manifest: {
      schemaVersion: 2,
      builtin: true,
      theme: 'graphite',
      capabilities: ['theme'],
      slots: [],
      settings: [],
    },
  },
  {
    id: 'builtin-slate',
    name: 'Сланец',
    version: ENGINE_VERSION,
    type: 'template',
    description: 'Тёмная синевато-серая палитра OkiOk.',
    author: 'OkiOk Engine',
    sort_order: 30,
    manifest: {
      schemaVersion: 2,
      builtin: true,
      theme: 'slate',
      capabilities: ['theme'],
      slots: [],
      settings: [],
    },
  },
];

const BUILTIN_IDS = new Set(BUILTIN_TEMPLATES.map((t) => t.id));
const VALID_THEMES = new Set(['light', 'graphite', 'slate']);

/* ------------------------------------------------------------------ */
/*  Схема БД                                                           */
/* ------------------------------------------------------------------ */

let schemaPromise = null;

async function doEnsureSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS site_templates (
      id text PRIMARY KEY,
      name text NOT NULL,
      version text NOT NULL DEFAULT '1.0.0',
      type text NOT NULL DEFAULT 'template',
      description text DEFAULT '',
      author text DEFAULT '',
      manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
      path text,
      is_active boolean NOT NULL DEFAULT false,
      installed_at timestamptz NOT NULL DEFAULT now(),
      installed_by uuid
    )
  `);

  // Колонки, добавленные в schemaVersion 2. IF NOT EXISTS делает миграцию
  // идемпотентной и безопасной для уже существующей таблицы.
  const alters = [
    `ALTER TABLE site_templates ADD COLUMN IF NOT EXISTS is_enabled boolean NOT NULL DEFAULT true`,
    `ALTER TABLE site_templates ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'upload'`,
    `ALTER TABLE site_templates ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 100`,
    // Встроенные шаблоны не имеют папки с файлами, поэтому path должен быть nullable.
    // Старая (schemaVersion 1) схема объявляла его NOT NULL — снимаем ограничение.
    `ALTER TABLE site_templates ALTER COLUMN path DROP NOT NULL`,
    `ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS templates_allow_scripts boolean NOT NULL DEFAULT false`,
  ];
  for (const sql of alters) {
    await pool.query(sql);
  }

  // Заполняем/обновляем встроенные шаблоны. При конфликте обновляем только
  // метаданные и НЕ трогаем is_active / is_enabled — выбор админа сохраняется.
  const { rows: countRows } = await pool.query('SELECT count(*)::int AS n FROM site_templates');
  const empty = (countRows[0]?.n ?? 0) === 0;

  for (const t of BUILTIN_TEMPLATES) {
    const manifest = JSON.stringify(t.manifest);
    await pool.query(
      `INSERT INTO site_templates
         (id, name, version, type, description, author, manifest, path,
          is_active, is_enabled, source, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,NULL,$8,true,'builtin',$9)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         version = EXCLUDED.version,
         type = EXCLUDED.type,
         description = EXCLUDED.description,
         author = EXCLUDED.author,
         manifest = EXCLUDED.manifest,
         source = 'builtin',
         sort_order = EXCLUDED.sort_order,
         path = NULL`,
      [
        t.id, t.name, t.version, t.type, t.description, t.author,
        manifest, empty && t.id === 'builtin-light', t.sort_order,
      ]
    );
  }

  // На всякий случай: активным может быть только один шаблон.
  await pool.query(`
    UPDATE site_templates SET is_active = false
     WHERE is_active = true
       AND id NOT IN (
         SELECT id FROM site_templates WHERE is_active = true
          ORDER BY installed_at ASC LIMIT 1
       )
  `);
}

function ensureSchema() {
  if (!schemaPromise) {
    schemaPromise = doEnsureSchema().catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}

/* ------------------------------------------------------------------ */
/*  Утилиты                                                            */
/* ------------------------------------------------------------------ */

function invalidate() {
  cache.del(ACTIVE_CACHE_KEY);
}

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  // Глобальный обработчик отдаёт publicMessage дословно для 4xx — пользователь
  // видит конкретную причину («В архиве нет manifest.json»), а не общий 400.
  err.publicMessage = message;
  return err;
}

function notFound(message = 'Шаблон не найден') {
  const err = new Error(message);
  err.status = 404;
  err.publicMessage = message;
  return err;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Безопасный относительный путь внутри пакета. */
function safeRelPath(input) {
  if (typeof input !== 'string' || !input.trim()) return null;
  const raw = input.replace(/\\/g, '/').replace(/^\.?\//, '');
  if (!raw || raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) return null;
  const parts = raw.split('/');
  if (parts.some((p) => p === '..' || p === '' || p === '.')) return null;
  if (raw.includes('\0')) return null;
  return parts.join('/');
}

function assetUrl(id, rel) {
  return `/api/templates/${encodeURIComponent(id)}/assets/${rel
    .split('/')
    .map((p) => encodeURIComponent(p))
    .join('/')}`;
}

function normalizeEntry(raw) {
  if (!isPlainObject(raw)) return {};
  const entry = {};
  for (const key of ['css', 'tokens', 'script', 'home', 'preview']) {
    const rel = safeRelPath(raw[key]);
    if (rel) entry[key] = rel;
  }
  return entry;
}

function normalizeManifest(raw) {
  const m = isPlainObject(raw) ? raw : {};
  const entry = normalizeEntry(m.entry);
  // Совместимость с schemaVersion 1: старые пакеты описывали файлы в provides.
  const provides = isPlainObject(m.provides) ? m.provides : {};
  if (!entry.css && provides.themeCss) entry.css = safeRelPath(provides.themeCss) || undefined;
  if (!entry.tokens && provides.tokens) entry.tokens = safeRelPath(provides.tokens) || undefined;
  if (!entry.home && provides.homeConfig) entry.home = safeRelPath(provides.homeConfig) || undefined;
  if (!entry.preview && provides.preview) entry.preview = safeRelPath(provides.preview) || undefined;
  const capabilities = Array.isArray(m.capabilities)
    ? m.capabilities.filter((c) => typeof c === 'string').slice(0, 24)
    : [];
  if (entry.script && !capabilities.includes('scripts')) capabilities.push('scripts');
  if (entry.css && !capabilities.includes('css')) capabilities.push('css');
  if (entry.tokens && !capabilities.includes('tokens')) capabilities.push('tokens');
  if (entry.home && !capabilities.includes('home')) capabilities.push('home');

  const theme = VALID_THEMES.has(m.theme) ? m.theme : null;

  const settings = Array.isArray(m.settings)
    ? m.settings
        .filter((s) => isPlainObject(s) && typeof s.key === 'string')
        .slice(0, 40)
        .map((s) => ({
          key: s.key,
          label: typeof s.label === 'string' ? s.label : s.key,
          type: ['text', 'textarea', 'boolean', 'number', 'select', 'color'].includes(s.type)
            ? s.type
            : 'text',
          default: s.default ?? null,
          options: Array.isArray(s.options) ? s.options.slice(0, 50) : undefined,
          description: typeof s.description === 'string' ? s.description : undefined,
        }))
    : [];

  return {
    schemaVersion: Number(m.schemaVersion) || 2,
    builtin: Boolean(m.builtin),
    theme,
    lockTheme: Boolean(m.lockTheme),
    capabilities,
    slots: Array.isArray(m.slots) ? m.slots.filter((s) => typeof s === 'string').slice(0, 60) : [],
    settings,
    entry,
    preview: typeof m.preview === 'string' ? safeRelPath(m.preview) : entry.preview ?? null,
    homepage: typeof m.homepage === 'string' ? m.homepage : undefined,
    docs: typeof m.docs === 'string' ? m.docs.slice(0, 200) : undefined,
  };
}

function publicRow(row) {
  const manifest = isPlainObject(row.manifest) ? row.manifest : {};
  const entry = normalizeEntry(manifest.entry);
  const isUpload = row.source !== 'builtin' && row.path;
  const urls = {};
  if (isUpload) {
    if (entry.css) urls.css = assetUrl(row.id, entry.css);
    if (entry.tokens) urls.tokens = assetUrl(row.id, entry.tokens);
    if (entry.script) urls.script = assetUrl(row.id, entry.script);
    if (entry.home) urls.home = assetUrl(row.id, entry.home);
    if (manifest.preview) urls.preview = assetUrl(row.id, manifest.preview);
  }
  return {
    id: row.id,
    name: row.name,
    version: row.version,
    type: row.type,
    description: row.description ?? '',
    author: row.author ?? '',
    manifest,
    is_active: Boolean(row.is_active),
    is_enabled: Boolean(row.is_enabled),
    source: row.source ?? (manifest.builtin ? 'builtin' : 'upload'),
    sort_order: row.sort_order ?? 100,
    installed_at: row.installed_at,
    urls,
  };
}

async function readAllowScripts() {
  const { rows } = await pool.query(
    'SELECT templates_allow_scripts FROM site_settings WHERE id = 1'
  );
  return Boolean(rows[0]?.templates_allow_scripts);
}

async function writeAllowScripts(value) {
  await pool.query(
    `INSERT INTO site_settings (id, templates_allow_scripts, updated_at)
     VALUES (1, $1, now())
     ON CONFLICT (id) DO UPDATE
       SET templates_allow_scripts = EXCLUDED.templates_allow_scripts,
           updated_at = now()`,
    [Boolean(value)]
  );
}

/* ------------------------------------------------------------------ */
/*  Публичные маршруты                                                 */
/* ------------------------------------------------------------------ */

/** Публичная конфигурация для фронтенда: активный шаблон + включённые модули. */
router.get(
  '/active',
  asyncHandler(async (_req, res) => {
    await ensureSchema();
    const cached = cache.get(ACTIVE_CACHE_KEY);
    if (cached) return res.json(cached);

    const { rows } = await pool.query(
      `SELECT * FROM site_templates
        WHERE is_enabled = true
        ORDER BY sort_order ASC, installed_at ASC`
    );

    const enabled = rows.map(publicRow);
    const active = enabled.find((t) => t.is_active && t.type === 'template') ?? null;
    const modules = enabled.filter((t) => t.type === 'module');
    const scripts = enabled.filter((t) => t.type === 'script');
    const themes = enabled
      .filter((t) => t.source === 'builtin' && t.manifest?.theme)
      .map((t) => t.manifest.theme)
      .filter((theme, i, arr) => VALID_THEMES.has(theme) && arr.indexOf(theme) === i);

    const defaultTheme =
      (active?.manifest?.theme && VALID_THEMES.has(active.manifest.theme)
        ? active.manifest.theme
        : null) ||
      themes[0] ||
      'light';

    const allowScripts = await readAllowScripts();

    const payload = {
      engineVersion: ENGINE_VERSION,
      allowScripts,
      defaultTheme,
      themes: themes.length ? themes : ['light'],
      template: active,
      modules,
      scripts,
      enabled,
    };

    cache.set(ACTIVE_CACHE_KEY, payload, ACTIVE_TTL);
    res.json(payload);
  })
);

/** Публичный список включённых шаблонов (для витрины/диалога тем). */
router.get(
  '/public',
  asyncHandler(async (_req, res) => {
    await ensureSchema();
    const { rows } = await pool.query(
      `SELECT * FROM site_templates
        WHERE is_enabled = true
        ORDER BY sort_order ASC, installed_at ASC`
    );
    res.json({ engineVersion: ENGINE_VERSION, templates: rows.map(publicRow) });
  })
);

/**
 * Раздача файлов пакета: /api/templates/:id/assets/<path>.
 * Путь намеренно «чистый» (без query), чтобы относительные import/url()
 * внутри CSS и ES-модулей работали корректно.
 */
router.get(
  '/:id/assets/*',
  asyncHandler(async (req, res) => {
    await ensureSchema();
    const id = req.params.id;
    if (!ID_RE.test(id)) return res.status(400).json({ error: 'Некорректный id' });

    const rel = safeRelPath(req.params[0]);
    if (!rel) return res.status(400).json({ error: 'Некорректный путь' });

    const { rows } = await pool.query(
      'SELECT id, path, is_enabled, is_active FROM site_templates WHERE id = $1',
      [id]
    );
    const row = rows[0];
    if (!row || !row.path || (!row.is_enabled && !row.is_active)) {
      return res.status(404).json({ error: 'Файл не найден' });
    }

    const root = path.isAbsolute(row.path)
      ? path.resolve(row.path)
      : path.resolve(TEMPLATES_ROOT, row.path);
    const target = path.resolve(root, rel);
    if (target !== root && !target.startsWith(root + path.sep)) {
      return res.status(400).json({ error: 'Некорректный путь' });
    }

    const ext = path.extname(target).toLowerCase();
    if (!ALLOWED_EXT.has(ext)) {
      return res.status(403).json({ error: 'Тип файла запрещён' });
    }
    if (SCRIPT_EXT.has(ext)) {
      const allow = await readAllowScripts();
      if (!allow) {
        return res.status(403).json({ error: 'Исполнение скриптов шаблонов отключено' });
      }
    }

    let stat;
    try {
      stat = await fsp.stat(target);
    } catch {
      return res.status(404).json({ error: 'Файл не найден' });
    }
    if (!stat.isFile()) return res.status(404).json({ error: 'Файл не найден' });

    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=300');
    if (ext === '.svg') {
      // H-09: даже при включённом templates_allow_scripts SVG не должен
      // исполняться в origin сайта. 'sandbox' даёт ему изолированный opaque
      // origin, attachment страхует от открытия как документа.
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
      res.setHeader('Content-Disposition', 'attachment; filename="preview.svg"');
    }
    return res.sendFile(target);
  })
);

/** Обратная совместимость со старым API: /file?path=... */
router.get(
  '/:id/file',
  asyncHandler(async (req, res) => {
    const rel = safeRelPath(req.query.path);
    if (!rel) return res.status(400).json({ error: 'Некорректный путь' });
    return res.redirect(302, assetUrl(req.params.id, rel));
  })
);

/* ------------------------------------------------------------------ */
/*  Админские маршруты                                                 */
/* ------------------------------------------------------------------ */

router.use(auth, adminOnly);

/** Полный список (включая выключенные). */
router.get(
  '/',
  asyncHandler(async (_req, res) => {
    await ensureSchema();
    const { rows } = await pool.query(
      `SELECT * FROM site_templates
        ORDER BY (source = 'builtin') DESC, sort_order ASC, installed_at ASC`
    );
    res.json({
      engineVersion: ENGINE_VERSION,
      allowScripts: await readAllowScripts(),
      templates: rows.map(publicRow),
    });
  })
);

/** Настройки исполнения скриптов. */
router.get(
  '/settings',
  asyncHandler(async (_req, res) => {
    await ensureSchema();
    res.json({ allowScripts: await readAllowScripts() });
  })
);

router.patch(
  '/settings',
  asyncHandler(async (req, res) => {
    await ensureSchema();
    if (typeof req.body?.allowScripts !== 'boolean') {
      return res.status(400).json({ error: 'allowScripts должен быть boolean' });
    }
    await writeAllowScripts(req.body.allowScripts);
    invalidate();
    res.json({ allowScripts: req.body.allowScripts });
  })
);

/** Включить/выключить шаблон или модуль для всего сайта. */
router.patch(
  '/:id/enabled',
  asyncHandler(async (req, res) => {
    await ensureSchema();
    if (typeof req.body?.enabled !== 'boolean') {
      return res.status(400).json({ error: 'enabled должен быть boolean' });
    }
    const id = req.params.id;

    const { rows: currentRows } = await pool.query(
      'SELECT * FROM site_templates WHERE id = $1',
      [id]
    );
    const current = currentRows[0];
    if (!current) throw notFound();

    if (!req.body.enabled) {
      // Выключаем: если шаблон был активным — снимаем активность,
      // чтобы сайт не остался на выключенном шаблоне.
      await pool.query(
        `UPDATE site_templates
            SET is_enabled = false,
                is_active = CASE WHEN is_active THEN false ELSE is_active END
          WHERE id = $1`,
        [id]
      );
    } else {
      await pool.query('UPDATE site_templates SET is_enabled = true WHERE id = $1', [id]);
    }

    invalidate();
    const { rows } = await pool.query('SELECT * FROM site_templates WHERE id = $1', [id]);
    res.json({ template: publicRow(rows[0]) });
  })
);

/** Активировать шаблон (только один активный шаблон на сайт). */
router.post(
  '/:id/activate',
  asyncHandler(async (req, res) => {
    await ensureSchema();
    const id = req.params.id;
    const { rows } = await pool.query('SELECT * FROM site_templates WHERE id = $1', [id]);
    const row = rows[0];
    if (!row) throw notFound();
    if (row.type !== 'template') {
      throw badRequest('Только шаблон можно сделать активным — модули и скрипты включаются переключателем');
    }
    if (!row.is_enabled) {
      throw badRequest('Сначала включите шаблон, затем активируйте');
    }

    const applyHome = Boolean(req.body?.applyHome);
    const manifest = isPlainObject(row.manifest) ? row.manifest : {};
    const entry = normalizeEntry(manifest.entry);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('UPDATE site_templates SET is_active = false WHERE is_active = true');
      await client.query('UPDATE site_templates SET is_active = true WHERE id = $1', [id]);

      if (applyHome && entry.home && row.path) {
        const root = path.isAbsolute(row.path)
          ? path.resolve(row.path)
          : path.resolve(TEMPLATES_ROOT, row.path);
        const homePath = path.resolve(root, entry.home);
        if (!homePath.startsWith(root + path.sep)) throw badRequest('Некорректный home.json');
        const raw = await fsp.readFile(homePath, 'utf8');
        const config = JSON.parse(raw);
        if (!isPlainObject(config)) throw badRequest('home.json должен быть объектом');
        await client.query(
          `INSERT INTO home_page_config (id, config, updated_at, updated_by)
           VALUES (1, $1::jsonb, now(), $2)
           ON CONFLICT (id) DO UPDATE
             SET config = EXCLUDED.config, updated_at = now(), updated_by = EXCLUDED.updated_by`,
          [JSON.stringify(config), req.user?.id ?? null]
        );
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    invalidate();
    const { rows: after } = await pool.query('SELECT * FROM site_templates WHERE id = $1', [id]);
    res.json({ template: publicRow(after[0]) });
  })
);

/** Снять активность с шаблона. */
router.post(
  '/:id/deactivate',
  asyncHandler(async (req, res) => {
    await ensureSchema();
    const { rows } = await pool.query(
      'UPDATE site_templates SET is_active = false WHERE id = $1 RETURNING *',
      [req.params.id]
    );
    if (!rows[0]) throw notFound();
    invalidate();
    res.json({ template: publicRow(rows[0]) });
  })
);

/** Загрузка ZIP-пакета шаблона/модуля. */
const upload = multer({
  dest: TMP_ROOT,
  limits: { fileSize: MAX_ARCHIVE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!/\.zip$/i.test(file.originalname || '')) {
      const err = new Error('Можно загружать только .zip архивы');
      err.status = 400;
      err.publicMessage = err.message;
      return cb(err);
    }
    cb(null, true);
  },
});

// multer отдаёт ошибки без status/publicMessage, поэтому глобальный
// обработчик превращал «файл больше 20 МБ» в безликий 500. Переводим их в
// понятные 400 с конкретным текстом.
function receiveArchive(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    const messages = {
      LIMIT_FILE_SIZE: `Архив слишком большой (максимум ${Math.round(MAX_ARCHIVE_BYTES / 1024 / 1024)} МБ)`,
      LIMIT_UNEXPECTED_FILE: 'Нужен один файл в поле «file»',
      LIMIT_FILE_COUNT: 'Можно загрузить только один архив',
    };
    if (!err.status || err.status >= 500) err.status = 400;
    err.publicMessage = messages[err.code] || err.message || 'Не удалось загрузить архив';
    next(err);
  });
}

router.post(
  '/upload',
  receiveArchive,
  asyncHandler(async (req, res) => {
    await ensureSchema();
    if (!req.file) return res.status(400).json({ error: 'Файл не получен (поле "file")' });

    const zipPath = req.file.path;
    let extractDir = null;
    try {
      const entries = await listZipEntries(zipPath);
      validateZipEntries(entries);

      extractDir = await fsp.mkdtemp(path.join(TMP_ROOT, 'pkg-'));
      await execFileAsync('unzip', ['-o', '-q', zipPath, '-d', extractDir], {
        timeout: 60 * 1000,
        maxBuffer: 4 * 1024 * 1024,
      });

      const { rootDir } = await locateManifest(extractDir);
      const manifestRaw = JSON.parse(
        await fsp.readFile(path.join(rootDir, 'manifest.json'), 'utf8')
      );
      if (!isPlainObject(manifestRaw)) throw badRequest('manifest.json должен быть объектом');

      const id = String(manifestRaw.id || '').trim();
      if (!ID_RE.test(id)) {
        throw badRequest(
          'manifest.id обязателен и должен соответствовать ^[a-z0-9][a-z0-9._-]{1,63}$'
        );
      }
      if (BUILTIN_IDS.has(id)) throw badRequest('Этот id зарезервирован встроенным шаблоном');

      const expectedType = typeof req.body?.expectedType === 'string'
        ? req.body.expectedType.trim()
        : '';
      if (expectedType && !['template', 'module', 'script'].includes(expectedType)) {
        throw badRequest('Некорректный ожидаемый тип пакета');
      }

      const rawType = typeof manifestRaw.type === 'string'
        ? manifestRaw.type.trim().toLowerCase()
        : '';
      // Старые модули иногда не указывают type в manifest.json — в объединённом
      // загрузчике тип приходит из раздела админки. Не считаем отсутствие type
      // ошибкой, иначе корректный legacy-пакет получал 400.
      const type = !rawType && expectedType
        ? expectedType
        : (['module', 'script'].includes(rawType) ? rawType : 'template');

      // Раздел админки задаёт ожидаемый тип: не даём загрузить пакет другого
      // типа, чтобы шаблон не попал в список модулей и наоборот.
      if (expectedType && expectedType !== type) {
        const labels = { template: 'шаблон', module: 'старый модуль', script: 'скрипт' };
        throw badRequest(
          `В этом разделе можно загружать только: ${labels[expectedType]}. ` +
          `В архиве указан тип: ${labels[type] ?? type}.`
        );
      }

      const name = String(manifestRaw.name || id).slice(0, 120);
      const version = String(manifestRaw.version || '1.0.0').slice(0, 40);
      const description = String(manifestRaw.description || '').slice(0, 2000);
      const author = String(manifestRaw.author || '').slice(0, 160);
      const manifest = normalizeManifest(manifestRaw);

      // Проверяем, что объявленные entry-файлы реально существуют.
      for (const [key, rel] of Object.entries(manifest.entry)) {
        const abs = path.resolve(rootDir, rel);
        if (!abs.startsWith(path.resolve(rootDir) + path.sep)) {
          throw badRequest(`Некорректный путь entry.${key}`);
        }
        if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
          throw badRequest(`Файл entry.${key} не найден: ${rel}`);
        }
      }
      if (manifest.preview) {
        const abs = path.resolve(rootDir, manifest.preview);
        if (!abs.startsWith(path.resolve(rootDir) + path.sep) || !fs.existsSync(abs)) {
          throw badRequest('Файл preview не найден');
        }
      }

      const unpacked = await dirSize(rootDir);
      if (unpacked > MAX_UNPACKED_BYTES) {
        throw badRequest('Распакованный пакет слишком большой (лимит 80 МБ)');
      }

      // Устанавливаем в uploads/templates/<id>. Старую версию удаляем.
      const targetDir = path.join(TEMPLATES_ROOT, id);
      const backupDir = `${targetDir}.old-${Date.now()}`;
      if (fs.existsSync(targetDir)) {
        await fsp.rename(targetDir, backupDir);
      }
      try {
        await fsp.cp(rootDir, targetDir, { recursive: true });
      } catch (err) {
        if (fs.existsSync(backupDir)) await fsp.rename(backupDir, targetDir);
        throw err;
      }
      if (fs.existsSync(backupDir)) await fsp.rm(backupDir, { recursive: true, force: true });

      // Сохраняем запись. Новые пакеты по умолчанию выключены — админ
      // включает их осознанно. При переустановке сохраняем is_enabled/is_active.
      const { rows } = await pool.query(
        `INSERT INTO site_templates
           (id, name, version, type, description, author, manifest, path,
            is_active, is_enabled, source, sort_order, installed_at, installed_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,false,false,'upload',100,now(),$9)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           version = EXCLUDED.version,
           type = EXCLUDED.type,
           description = EXCLUDED.description,
           author = EXCLUDED.author,
           manifest = EXCLUDED.manifest,
           path = EXCLUDED.path,
           source = 'upload',
           installed_at = now(),
           installed_by = EXCLUDED.installed_by
         RETURNING *`,
        [
          id, name, version, type, description, author,
          JSON.stringify(manifest), id, req.user?.id ?? null,
        ]
      );

      invalidate();
      res.status(201).json({
        template: publicRow(rows[0]),
        message: 'Пакет установлен. Включите его переключателем в списке.',
      });
    } finally {
      await fsp.rm(zipPath, { force: true }).catch(() => {});
      if (extractDir) await fsp.rm(extractDir, { recursive: true, force: true }).catch(() => {});
    }
  })
);

/** Удаление загруженного пакета. Встроенные шаблоны удалить нельзя. */
router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    await ensureSchema();
    const id = req.params.id;
    if (BUILTIN_IDS.has(id)) throw badRequest('Встроенный шаблон нельзя удалить — его можно выключить');

    const { rows } = await pool.query(
      'DELETE FROM site_templates WHERE id = $1 RETURNING *',
      [id]
    );
    const row = rows[0];
    if (!row) throw notFound();

    if (row.path) {
      const rootDir = path.resolve(TEMPLATES_ROOT);
      const target = path.isAbsolute(row.path)
        ? path.resolve(row.path)
        : path.resolve(rootDir, row.path);
      // Удаляем только внутри uploads/templates — защита от произвольного path.
      if (target === rootDir || target.startsWith(rootDir + path.sep)) {
        await fsp.rm(target, { recursive: true, force: true }).catch(() => {});
      }
    }
    invalidate();
    res.json({ ok: true });
  })
);

/* ------------------------------------------------------------------ */
/*  ZIP-хелперы                                                        */
/* ------------------------------------------------------------------ */

async function listZipEntries(zipPath) {
  const { stdout } = await execFileAsync('unzip', ['-Z1', zipPath], {
    timeout: 30 * 1000,
    maxBuffer: 8 * 1024 * 1024,
  });
  return stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function validateZipEntries(entries) {
  if (!entries.length) throw badRequest('Архив пуст');
  if (entries.length > MAX_ARCHIVE_FILES) {
    throw badRequest(`Слишком много файлов в архиве (лимит ${MAX_ARCHIVE_FILES})`);
  }
  // Runtime-модули используют module.json и не подходят сюда по формату.
  // Сообщаем об этом явно, вместо «Недопустимый тип файла: migrations/...».
  if (entries.some((e) => /(^|\/)module\.json$/i.test(e.replace(/\\/g, '/')))) {
    throw badRequest(
      'Это архив runtime-модуля (module.json), а не legacy-пакет шаблонов. ' +
        'Откройте раздел «Менеджер модулей» и загрузите его там.'
    );
  }
  for (const entry of entries) {
    const normalized = entry.replace(/\\/g, '/');
    if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
      throw badRequest(`Абсолютный путь в архиве запрещён: ${entry}`);
    }
    const parts = normalized.split('/');
    if (parts.some((p) => p === '..')) {
      throw badRequest(`Выход за пределы папки запрещён: ${entry}`);
    }
    if (normalized.startsWith('__MACOSX/') || normalized.endsWith('.DS_Store')) continue;
    if (normalized.endsWith('/')) continue; // каталог
    const ext = path.extname(normalized).toLowerCase();
    if (!ALLOWED_EXT.has(ext)) {
      throw badRequest(`Недопустимый тип файла в архиве: ${entry}`);
    }
  }
  if (!entries.some((e) => /(^|\/)manifest\.json$/i.test(e))) {
    throw badRequest('В архиве нет manifest.json');
  }
}

async function locateManifest(extractDir) {
  const rootManifest = path.join(extractDir, 'manifest.json');
  if (fs.existsSync(rootManifest)) {
    return { rootDir: extractDir, manifest: rootManifest };
  }
  const dirs = (await fsp.readdir(extractDir, { withFileTypes: true })).filter(
    (d) => d.isDirectory() && d.name !== '__MACOSX'
  );
  if (dirs.length === 1) {
    const nested = path.join(extractDir, dirs[0].name);
    if (fs.existsSync(path.join(nested, 'manifest.json'))) {
      return { rootDir: nested, manifest: path.join(nested, 'manifest.json') };
    }
  }
  throw badRequest('manifest.json должен лежать в корне архива или в единственной вложенной папке');
}

async function dirSize(dir) {
  let total = 0;
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await dirSize(full);
    else if (entry.isFile()) total += (await fsp.stat(full)).size;
    if (total > MAX_UNPACKED_BYTES) return total;
  }
  return total;
}

export default router;
