import express from 'express';
import pool from '../db.js';
import { auth, asyncHandler } from '../auth.js';

const router = express.Router();

// GET /api/profiles/:id — public profile.
// email/phone are intentionally NOT exposed here: this endpoint is
// unauthenticated, and returning contact details lets anyone harvest
// user databases. Staff see contacts via /api/operator/users/:id instead.
router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, name, role, avatar, business_name, business_logo,
              business_description, created_at
       FROM profiles WHERE id = $1`,
      [req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Профиль не найден' });
    res.json({ profile: rows[0] });
  })
);

// PATCH /api/profiles/me (auth) — update own profile
router.patch(
  '/me',
  auth,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const current = await pool.query('SELECT * FROM profiles WHERE id = $1', [req.user.id]);
    const row = current.rows[0];
    if (!row) return res.status(404).json({ error: 'Профиль не найден' });

    const newBirthday = b.birthday !== undefined ? (b.birthday || null) : row.birthday;
    const newAvatar = b.avatar !== undefined ? (b.avatar || null) : row.avatar;

    const { rows: updated } = await pool.query(
      `UPDATE profiles SET
         name = $1, phone = $2, business_name = $3,
         business_logo = $4, business_description = $5,
         birthday = $6, avatar = $7
       WHERE id = $8
       RETURNING id, email, name, phone, role, avatar, business_name, business_logo,
                 business_description, is_blocked, email_verified, birthday, created_at`,
      [
        b.name ?? row.name,
        b.phone ?? row.phone,
        b.business_name ?? row.business_name,
        b.business_logo ?? row.business_logo,
        b.business_description ?? row.business_description,
        newBirthday,
        newAvatar,
        req.user.id,
      ]
    );

    res.json({ user: updated[0] });
  })
);

export default router;
