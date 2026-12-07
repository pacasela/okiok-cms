import express from 'express';
import pool from '../db.js';
import { auth, adminOnly, asyncHandler } from '../auth.js';

const router = express.Router();
router.use(auth, adminOnly);

// =========================================================
// Admin web-UI backend for the listing parser.
// All endpoints are admin-only (router.use above).
// =========================================================

// GET /api/parser/settings — current settings + status
router.get(
  '/settings',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM parser_settings WHERE id = 1');
    if (rows.length === 0) {
      // Ensure singleton exists.
      const ins = await pool.query(
        `INSERT INTO parser_settings (id) VALUES (1)
         ON CONFLICT (id) DO NOTHING RETURNING *`
      );
      return res.json({ settings: ins.rows[0] || rows[0] });
    }
    res.json({ settings: rows[0] });
  })
);

// PUT /api/parser/settings — save settings (admin form)
// Only operator-editable fields are accepted; runtime state is protected.
router.put(
  '/settings',
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const { rows } = await pool.query(
      `UPDATE parser_settings SET
         source_url = $1,
         source_categories = $2,
         source_cities = $3,
         category_mapping = $4,
         listings_per_hour = $5,
         max_per_day = $6,
         time_start = $7,
         time_end = $8,
         delay_min_sec = $9,
         delay_max_sec = $10,
         proxies = $11,
         captcha_service = $12,
         captcha_api_key = $13,
         new_listing_status = $14,
         is_enabled = $15,
         city_publish_filter = $16,
         updated_at = now()
       WHERE id = 1
       RETURNING *`,
      [
        String(b.source_url ?? 'https://dnr.red').trim(),
        JSON.stringify(b.source_categories ?? []),
        JSON.stringify(b.source_cities ?? []),
        JSON.stringify(b.category_mapping ?? {}),
        clampInt(b.listings_per_hour, 1, 100, 5),
        clampInt(b.max_per_day, 1, 5000, 50),
        String(b.time_start ?? '09:00'),
        String(b.time_end ?? '21:00'),
        clampInt(b.delay_min_sec, 1, 3600, 5),
        clampInt(b.delay_max_sec, 1, 3600, 15),
        JSON.stringify(b.proxies ?? []),
        b.captcha_service ?? 'none',
        String(b.captcha_api_key ?? ''),
        b.new_listing_status ?? 'active',
        !!b.is_enabled,
        JSON.stringify(b.city_publish_filter ?? {}),
      ]
    );
    res.json({ settings: rows[0] });
  })
);

// PATCH /api/parser/enabled — quick toggle (button "Вкл/Выкл")
router.patch(
  '/enabled',
  asyncHandler(async (req, res) => {
    const { is_enabled } = req.body || {};
    const { rows } = await pool.query(
      `UPDATE parser_settings SET is_enabled = $1, updated_at = now()
       WHERE id = 1 RETURNING *`,
      [!!is_enabled]
    );
    res.json({ settings: rows[0] });
  })
);

// GET /api/parser/status — current status + today's processed count
router.get(
  '/status',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT status, is_enabled, processed_today, max_per_day,
              last_run_at, last_error, last_error_at, updated_at
       FROM parser_settings WHERE id = 1`
    );
    res.json({ status: rows[0] || null });
  })
);

// POST /api/parser/run — manual one-shot run ("Запустить сейчас")
// Delegates to the worker via a queued command table so the API doesn't
// spawn its own browser directly. The worker checks this table each tick.
router.post(
  '/run',
  asyncHandler(async (req, res) => {
    await pool.query(
      `INSERT INTO parser_commands (action, requested_by, requested_at)
       VALUES ('run_once', $1, now())`,
      [req.user?.id || null]
    );
    res.json({ message: 'Команда запуска поставлена в очередь' });
  })
);

// POST /api/parser/stop — stop the parser ("Остановить")
router.post(
  '/stop',
  asyncHandler(async (req, res) => {
    await pool.query(
      `INSERT INTO parser_commands (action, requested_by, requested_at)
       VALUES ('stop', $1, now())`,
      [req.user?.id || null]
    );
    res.json({ message: 'Команда остановки поставлена в очередь' });
  })
);

// GET /api/parser/logs — recent logs with level filter
router.get(
  '/logs',
  asyncHandler(async (req, res) => {
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const level = req.query.level;
    let sql = `SELECT id, level, message, meta, created_at
               FROM parser_logs`;
    const params = [];
    if (level && ['info', 'warn', 'error', 'debug'].includes(level)) {
      params.push(level);
      sql += ` WHERE level = $1`;
    }
    // LIMIT — тоже параметр запроса: подставлять сюда число через шаблонную
    // строку нельзя, иначе число плейсхолдеров не совпадает с числом аргументов
    // (500 "bind message supplies N parameters ... requires M").
    const limitParam = params.length + 1;
    sql += ` ORDER BY created_at DESC LIMIT $${limitParam}`;
    params.push(limit);
    const { rows } = await pool.query(sql, params);
    res.json({ logs: rows });
  })
);

// GET /api/parser/stats — imported count per day for last N days (graph)
router.get(
  '/stats',
  asyncHandler(async (req, res) => {
    const days = Math.min(30, Math.max(1, parseInt(req.query.days, 10) || 7));
    const { rows } = await pool.query(
      `WITH series AS (
         SELECT generate_series(
           (current_date - ($1::int - 1)::int),
           current_date,
           '1 day'::interval
         )::date AS day
       )
       SELECT s.day,
              COUNT(il.id)::int AS imported,
              COUNT(il.id) FILTER (WHERE il.status = 'skipped')::int AS skipped,
              COUNT(il.id) FILTER (WHERE il.status = 'failed')::int AS failed
       FROM series s
       LEFT JOIN imported_listings il
         ON il.imported_at::date = s.day
       GROUP BY s.day
       ORDER BY s.day ASC`,
      [days]
    );
    res.json({ stats: rows });
  })
);

// GET /api/parser/imported — recent imported records
router.get(
  '/imported',
  asyncHandler(async (req, res) => {
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 30));
    const { rows } = await pool.query(
      `SELECT id, source_url, source_title, source_phone,
              status, error, imported_at
       FROM imported_listings
       ORDER BY imported_at DESC
       LIMIT $1`,
      [limit]
    );
    res.json({ imported: rows });
  })
);

// GET /api/parser/accounts — technical accounts created by the parser
router.get(
  '/accounts',
  asyncHandler(async (req, res) => {
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 30));
    const { rows } = await pool.query(
      `SELECT il.generated_email, (il.generated_password <> '') AS has_password,
              il.imported_at, il.source_title, il.listing_id, p.name AS seller_name
       FROM imported_listings il
       LEFT JOIN profiles p ON p.id = il.profile_id
       WHERE il.generated_email <> ''
       ORDER BY il.imported_at DESC
       LIMIT $1`,
      [limit]
    );
    res.json({ accounts: rows });
  })
);

// Helper
function clampInt(v, min, max, def) {
  const n = parseInt(v, 10);
  if (Number.isNaN(n)) return def;
  return Math.min(max, Math.max(min, n));
}

export default router;