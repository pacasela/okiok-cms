import express from 'express';
import pool from '../db.js';
import { auth, optionalAuth, asyncHandler } from '../auth.js';
import { isUuid } from '../errors.js';

const router = express.Router();

// GET /api/favorites — пользовательские избранные объявления.
// Для анонима возвращаем пустой список с 200: этот роут вызывается при
// каждом открытии страницы, и 401 создавал лишние ошибки в консоли браузера.
router.get(
  '/',
  optionalAuth,
  asyncHandler(async (req, res) => {
    if (!req.user) return res.json({ favorites: [], total: 0, has_more: false });
    // Пагинация: раньше список молча обрезался на 200 записях. Теперь клиенты
    // могут догрузить все страницы, а старые вызовы без параметров получают
    // прежний первый лимит.
    const limitRaw = Number.parseInt(req.query.limit, 10);
    const offsetRaw = Number.parseInt(req.query.offset, 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 500) : 200;
    const offset = Number.isFinite(offsetRaw) ? Math.max(offsetRaw, 0) : 0;
    const [{ rows }, countResult] = await Promise.all([
      pool.query(
        `SELECT f.id AS favorite_id, f.created_at AS favorited_at, l.*
         FROM favorites f
         JOIN listings l ON l.id = f.listing_id
         WHERE f.user_id = $1
         ORDER BY f.created_at DESC, f.id DESC
         LIMIT $2 OFFSET $3`,
        [req.user.id, limit + 1, offset]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS total
         FROM favorites f
         JOIN listings l ON l.id = f.listing_id
         WHERE f.user_id = $1`,
        [req.user.id]
      ),
    ]);
    const hasMore = rows.length > limit;
    res.json({
      favorites: hasMore ? rows.slice(0, limit) : rows,
      total: countResult.rows[0]?.total ?? 0,
      limit,
      offset,
      has_more: hasMore,
    });
  })
);

// GET /api/favorites/check/:listingId (auth) — является ли объявление в избранном
// у текущего пользователя. Использует мобильное приложение.
router.get(
  '/check/:listingId',
  auth,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.listingId)) return res.status(400).json({ error: 'Некорректный id объявления' });
    const { rows } = await pool.query(
      `SELECT 1 FROM favorites WHERE user_id = $1 AND listing_id = $2`,
      [req.user.id, req.params.listingId]
    );
    res.json({ is_favorite: rows.length > 0, saved: rows.length > 0 });
  })
);

// POST /api/favorites/:listingId (auth)
router.post(
  '/:listingId',
  auth,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.listingId)) return res.status(400).json({ error: 'Некорректный id объявления' });
    const listing = await pool.query('SELECT id FROM listings WHERE id = $1', [
      req.params.listingId,
    ]);
    if (listing.rowCount === 0) return res.status(404).json({ error: 'Объявление не найдено' });

    await pool.query(
      `INSERT INTO favorites (user_id, listing_id) VALUES ($1, $2)
       ON CONFLICT (user_id, listing_id) DO NOTHING`,
      [req.user.id, req.params.listingId]
    );
    res.status(201).json({ message: 'Добавлено в избранное' });
  })
);

// DELETE /api/favorites/:listingId (auth)
router.delete(
  '/:listingId',
  auth,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.listingId)) return res.status(400).json({ error: 'Некорректный id объявления' });
    await pool.query(
      `DELETE FROM favorites WHERE user_id = $1 AND listing_id = $2`,
      [req.user.id, req.params.listingId]
    );
    res.json({ message: 'Удалено из избранного' });
  })
);

export default router;