import express from 'express';
import multer from 'multer';

const ZIP_MIME = new Set([
  'application/zip',
  'application/x-zip-compressed',
  'multipart/x-zip',
  'application/octet-stream',
]);

export function createModulesRouter({
  pool,
  getState,
  buildFrontendManifest,
  auth,
  adminOnly,
  asyncHandler,
  installModuleArchive,
  setModuleEnabled,
  retryModuleBackend,
  getModuleStatus,
  zipLimits,
}) {
  const router = express.Router();

  const archiveUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: zipLimits?.archiveBytes ?? 20 * 1024 * 1024,
      files: 1,
      fields: 2,
      parts: 4,
    },
    fileFilter(req, file, cb) {
      const name = String(file.originalname ?? '');
      if (file.fieldname !== 'file' || !/\.zip$/i.test(name)) {
        const err = new Error('Нужен ZIP-архив модуля в поле «file»');
        err.status = 400;
        err.publicMessage = err.message;
        return cb(err);
      }
      const mime = String(file.mimetype ?? '').toLowerCase();
      if (mime && !ZIP_MIME.has(mime)) {
        const err = new Error('Недопустимый MIME-тип архива');
        err.status = 400;
        err.publicMessage = err.message;
        return cb(err);
      }
      cb(null, true);
    },
  });

  const receiveArchive = (req, res, next) => {
    archiveUpload.single('file')(req, res, (err) => {
      if (!err) return next();
      if (!err.status) err.status = 400;
      err.publicMessage = err.message || 'Не удалось загрузить архив';
      next(err);
    });
  };

  function normalizeFrontend(m) {
    const base = buildFrontendManifest(m);
    return {
      ...base,
      // Версия нужна фронту для cache-busting query (?v=...).
      version: m.version,
    };
  }

  // Публичный список активных модулей для фронтенда.
  // Ассеты уже раздаются ядром по /modules/<id>/, здесь только манифест.
  router.get(
    '/active',
    asyncHandler(async (_req, res) => {
      const state = getState();
      const manifests = state.manifests ?? [];

      let enabledIds = new Set(manifests.map((m) => m.id));
      try {
        const { rows } = await pool.query('SELECT id FROM runtime_modules WHERE enabled = true');
        enabledIds = new Set(rows.map((r) => r.id));
      } catch {
        // Если БД недоступна, отдаём манифесты пакетов, чтобы UI не зависал.
      }

      const modules = manifests
        .filter((m) => enabledIds.has(m.id))
        .map(normalizeFrontend);

      res.json({ modules });
    })
  );

  // Админ: полный список с состоянием, ошибками загрузки и метаданными.
  router.get(
    '/admin',
    auth,
    adminOnly,
    asyncHandler(async (_req, res) => {
      const state = getState();
      const manifests = state.manifests ?? [];

      let db = new Map();
      try {
        const { rows } = await pool.query(
          'SELECT id, name, version, description, enabled, frontend_entry, backend_entry, installed_at, updated_at FROM runtime_modules ORDER BY id'
        );
        db = new Map(rows.map((r) => [r.id, r]));
      } catch {
        /* пусто */
      }

      const modules = manifests.map((m) => {
        const row = db.get(m.id);
        const status = typeof getModuleStatus === 'function'
          ? getModuleStatus(m)
          : {
              present: Boolean(row?.backend_entry ?? m.backend?.entry),
              loaded: (state.backendLoaded ?? []).includes(m.id),
              error: (state.moduleErrors ?? {})[m.id] ?? null,
            };
        return {
          id: m.id,
          name: row?.name ?? m.name,
          version: row?.version ?? m.version,
          description: row?.description ?? m.description ?? '',
          enabled: row ? Boolean(row.enabled) : true,
          frontend: buildFrontendManifest(m),
          backend: {
            entry: row?.backend_entry ?? m.backend?.entry ?? null,
            present: status.present,
            loaded: status.loaded,
          },
          error: status.error,
          installed_at: row?.installed_at ?? null,
          updated_at: row?.updated_at ?? null,
        };
      });

      res.json({
        modules,
        errors: state.errors ?? [],
        backendLoaded: state.backendLoaded ?? [],
      });
    })
  );

  // Админ: установить пакет из ZIP. module.json должен лежать в корне архива.
  // Backend и миграции применяются сразу, перезапуск сервера не нужен.
  router.post(
    '/admin/install',
    auth,
    adminOnly,
    receiveArchive,
    asyncHandler(async (req, res) => {
      if (!req.file?.buffer) {
        return res.status(400).json({ error: 'Файл архива не передан' });
      }
      try {
        const result = await installModuleArchive({
          buffer: req.file.buffer,
          originalName: req.file.originalname,
          mimetype: req.file.mimetype,
        });
        return res.status(201).json({
          ok: true,
          restartRequired: false,
          ...result,
        });
      } catch (err) {
        // Админская установка — привилегированная операция: показываем
        // administrators реальную причину вместо общего «Некорректный запрос».
        console.error('[modules] install failed:', err);
        const status = err.status && err.status >= 400 && err.status < 500 ? err.status : 500;
        return res.status(status).json({
          error: err.publicMessage || err.message || 'Не удалось установить модуль',
        });
      }
    })
  );

  // Админ: включить/выключить модуль. backend-роуты и frontend реагируют сразу.
  router.patch(
    '/admin/:id',
    auth,
    adminOnly,
    asyncHandler(async (req, res) => {
      const id = String(req.params.id ?? '');
      const enabled = req.body?.enabled;
      if (typeof enabled !== 'boolean') {
        return res.status(400).json({ error: 'Поле enabled должно быть boolean' });
      }

      try {
        const module = await setModuleEnabled(id, enabled);
        const manifest = (getState().manifests ?? []).find((m) => m.id === id);
        const status = manifest && typeof getModuleStatus === 'function'
          ? getModuleStatus(manifest)
          : null;
        res.json({
          ok: true,
          module,
          status,
          restartRequired: false,
        });
      } catch (err) {
        // Привилегированная операция: admin видит настоящую причину, а не
        // «Внутренняя ошибка сервера» из глобального обработчика.
        console.error('[modules] toggle failed:', err);
        const status = err.status && err.status >= 400 && err.status < 500 ? err.status : 500;
        res.status(status).json({
          error: err.publicMessage || err.message || 'Не удалось изменить состояние модуля',
        });
      }
    })
  );

  // Админ: повторить загрузку backend после исправления пакета/окружения.
  router.post(
    '/admin/:id/retry',
    auth,
    adminOnly,
    asyncHandler(async (req, res) => {
      try {
        const status = await retryModuleBackend(String(req.params.id ?? ''));
        res.json({ ok: true, ...status });
      } catch (err) {
        console.error('[modules] retry failed:', err);
        const status = err.status && err.status >= 400 && err.status < 500 ? err.status : 500;
        res.status(status).json({
          error: err.publicMessage || err.message || 'Не удалось повторить загрузку модуля',
        });
      }
    })
  );

  return router;
}

export default createModulesRouter;
