import express from 'express';
import pool from '../db.js';
import { auth, asyncHandler } from '../auth.js';
import { isUuid } from '../errors.js';

const router = express.Router();

const MAX_PER_USER = 25;

/** Оставляет только те критерии, которые умеет проверять notifier. */
function sanitizeParams(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const params = {};
  if (typeof src.q === 'string' && src.q.trim()) params.q = src.q.trim().slice(0, 200);
  if (typeof src.categoryId === 'string' && isUuid(src.categoryId)) params.categoryId = src.categoryId;
  if (typeof src.city === 'string' && src.city.trim()) params.city = src.city.trim().slice(0, 120);
  for (const key of ['priceMin', 'priceMax']) {
    const value = Number(src[key]);
    if (src[key] !== '' && src[key] != null && Number.isFinite(value) && value >= 0) {
      params[key] = value;
    }
  }
  return params;
}

function sanitizeTitle(raw) {
  return String(raw || '').trim().slice(0, 120);
}

// GET /api/saved-searches (auth) — мои подписки
router.get(
  '/',
  auth,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, title, params, notify, created_at, last_notified_at
         FROM saved_searches
        WHERE user_id = $1
        ORDER BY created_at DESC`,
      [req.user.id]
    );
    res.json({ searches: rows });
  })
);

// POST /api/saved-searches (auth) { title?, params, notify? }
router.post(
  '/',
  auth,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const params = sanitizeParams(b.params);
    if (!Object.keys(params).length) {
      return res.status(400).json({ error: 'Задайте хотя бы одно условие поиска' });
    }
    const { rows: countRows } = await pool.query(
      'SELECT count(*)::int AS n FROM saved_searches WHERE user_id = $1',
      [req.user.id]
    );
    if (countRows[0].n >= MAX_PER_USER) {
      return res.status(400).json({ error: `Можно сохранить не больше ${MAX_PER_USER} поисков` });
    }
    const { rows } = await pool.query(
      `INSERT INTO saved_searches (user_id, title, params, notify)
       VALUES ($1, $2, $3, $4)
       RETURNING id, title, params, notify, created_at, last_notified_at`,
      [req.user.id, sanitizeTitle(b.title), params, b.notify !== false]
    );
    res.status(201).json({ search: rows[0] });
  })
);

// PATCH /api/saved-searches/:id (auth) { notify?, title? }
router.patch(
  '/:id',
  auth,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const b = req.body || {};
    const sets = [];
    const values = [];
    if (typeof b.notify === 'boolean') {
      values.push(b.notify);
      sets.push(`notify = $${values.length}`);
    }
    if (b.title !== undefined) {
      values.push(sanitizeTitle(b.title));
      sets.push(`title = $${values.length}`);
    }
    if (!sets.length) return res.status(400).json({ error: 'Нечего обновлять' });
    values.push(req.params.id, req.user.id);
    const { rows } = await pool.query(
      `UPDATE saved_searches SET ${sets.join(', ')}
        WHERE id = $${values.length - 1} AND user_id = $${values.length}
        RETURNING id, title, params, notify, created_at, last_notified_at`,
      values
    );
    if (!rows.length) return res.status(404).json({ error: 'Подписка не найдена' });
    res.json({ search: rows[0] });
  })
);

// DELETE /api/saved-searches/:id (auth)
router.delete(
  '/:id',
  auth,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const { rowCount } = await pool.query(
      'DELETE FROM saved_searches WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    if (!rowCount) return res.status(404).json({ error: 'Подписка не найдена' });
    res.json({ message: 'Подписка удалена' });
  })
);

export default router;
