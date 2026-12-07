import express from 'express';
import pool from '../db.js';
import { auth, adminOnly, asyncHandler } from '../auth.js';

const router = express.Router();

// GET /api/promotions — active tariffs, sorted.
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, name, slug, description, price, duration_days, color, sort_order, is_active
       FROM promotions
       WHERE is_active = true
       ORDER BY sort_order`
    );
    res.json({ promotions: rows });
  })
);

// Admin CRUD for promotions
router.post(
  '/',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    const { name, slug, description = '', price = 0, duration_days = 7, color = '', sort_order = 0, is_active = true } =
      req.body || {};
    if (!name || !slug) return res.status(400).json({ error: 'name и slug обязательны' });
    const { rows } = await pool.query(
      `INSERT INTO promotions (name, slug, description, price, duration_days, color, sort_order, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [name, slug, description, price, duration_days, color, sort_order, is_active]
    );
    res.status(201).json({ promotion: rows[0] });
  })
);

router.patch(
  '/:id',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    const current = await pool.query('SELECT * FROM promotions WHERE id = $1', [req.params.id]);
    if (current.rowCount === 0) return res.status(404).json({ error: 'Тариф не найден' });
    const row = current.rows[0];
    const b = req.body || {};
    const { rows } = await pool.query(
      `UPDATE promotions
       SET name=$1, slug=$2, description=$3, price=$4, duration_days=$5, color=$6, sort_order=$7, is_active=$8
       WHERE id=$9 RETURNING *`,
      [
        b.name ?? row.name,
        b.slug ?? row.slug,
        b.description ?? row.description,
        b.price ?? row.price,
        b.duration_days ?? row.duration_days,
        b.color ?? row.color,
        b.sort_order ?? row.sort_order,
        b.is_active ?? row.is_active,
        req.params.id,
      ]
    );
    res.json({ promotion: rows[0] });
  })
);

router.delete(
  '/:id',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    await pool.query('DELETE FROM promotions WHERE id = $1', [req.params.id]);
    res.json({ message: 'Тариф удалён' });
  })
);

export default router;