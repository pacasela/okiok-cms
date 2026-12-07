import express from 'express';
import pool from '../db.js';
import { auth, asyncHandler } from '../auth.js';

const router = express.Router();

/** Текущий черновик пользователя (новое объявление или редактируемое). */
router.get('/current', auth, asyncHandler(async (req, res) => {
  const listingId = req.query.listing_id || null;
  const { rows } = await pool.query(
    listingId
      ? 'SELECT * FROM listing_drafts WHERE user_id = $1 AND listing_id = $2'
      : 'SELECT * FROM listing_drafts WHERE user_id = $1 AND listing_id IS NULL',
    listingId ? [req.user.id, listingId] : [req.user.id]
  );
  res.json({ draft: rows[0] ?? null });
}));

/**
 * Автосохранение черновика. payload — произвольный JSON мастера.
 * Уникальные индексы гарантируют один черновик на объявление/пользователя.
 */
router.put('/current', auth, asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!b.payload || typeof b.payload !== 'object') {
    return res.status(400).json({ error: 'Пустой черновик' });
  }
  const listingId = b.listing_id || null;
  if (listingId) {
    const owned = await pool.query(
      'SELECT 1 FROM listings WHERE id = $1 AND user_id = $2', [listingId, req.user.id]
    );
    if (!owned.rowCount) return res.status(403).json({ error: 'Черновик другого пользователя' });
  }
  // Два частичных уникальных индекса — два отдельных upsert-пути.
  const { rows } = listingId
    ? await pool.query(
        `INSERT INTO listing_drafts (user_id, company_id, listing_id, payload, step)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (user_id, listing_id) WHERE listing_id IS NOT NULL DO UPDATE SET
           payload = EXCLUDED.payload, step = EXCLUDED.step, company_id = EXCLUDED.company_id,
           updated_at = NOW()
         RETURNING *`,
        [req.user.id, b.company_id || null, listingId, JSON.stringify(b.payload), b.step || 'category']
      )
    : await pool.query(
        `INSERT INTO listing_drafts (user_id, company_id, listing_id, payload, step)
         VALUES ($1,$2,NULL,$3,$4)
         ON CONFLICT (user_id) WHERE listing_id IS NULL DO UPDATE SET
           payload = EXCLUDED.payload, step = EXCLUDED.step, company_id = EXCLUDED.company_id,
           updated_at = NOW()
         RETURNING *`,
        [req.user.id, b.company_id || null, JSON.stringify(b.payload), b.step || 'category']
      );
  res.json({ draft: rows[0] ?? null });
}));

/** Явное удаление черновика после успешной публикации. */
router.delete('/current', auth, asyncHandler(async (req, res) => {
  const listingId = req.query.listing_id || null;
  await pool.query(
    listingId
      ? 'DELETE FROM listing_drafts WHERE user_id = $1 AND listing_id = $2'
      : 'DELETE FROM listing_drafts WHERE user_id = $1 AND listing_id IS NULL',
    listingId ? [req.user.id, listingId] : [req.user.id]
  );
  res.json({ ok: true });
}));

export default router;
