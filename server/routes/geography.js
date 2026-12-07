import express from 'express';
import pool from '../db.js';
import { asyncHandler } from '../auth.js';

const router = express.Router();

// GET /api/geography — public: active regions with their active cities
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT r.id, r.name, r.slug, r.sort_order,
              COALESCE(
                json_agg(json_build_object(
                  'id', c.id,
                  'name', c.name,
                  'slug', c.slug
                ) ORDER BY c.name) FILTER (WHERE c.id IS NOT NULL),
                '[]'::json
              ) AS cities
       FROM regions r
       LEFT JOIN cities c ON c.region_id = r.id AND c.is_active = true
       WHERE r.is_active = true
       GROUP BY r.id
       ORDER BY r.sort_order, r.name`
    );
    res.json({ regions: rows });
  })
);

export default router;