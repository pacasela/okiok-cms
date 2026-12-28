import express from 'express';
import pool from '../db.js';
import { auth, optionalAuth, asyncHandler } from '../auth.js';
import { isUuid } from '../errors.js';
import { cancelProfileDeletion, requestProfileDeletion } from '../profileDeletion.js';

const router = express.Router();

// GET /api/profiles/:id — public profile.
// email/phone are intentionally NOT exposed here: this endpoint is
// unauthenticated, and returning contact details lets anyone harvest
// user databases. Staff see contacts via /api/operator/users/:id instead.
// subscribers_count/subscribed добавлены для кнопки «Подписаться» в вебе;
// для гостя subscribed всегда false (подписчик = NULL).
router.get(
  '/:id',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const viewerId = req.user?.id ?? null;
    const { rows } = await pool.query(
      `SELECT p.id, p.name, p.role, p.avatar, p.business_name, p.business_logo,
              p.business_description, p.created_at,
              (SELECT count(*)::int FROM user_subscribers us
                WHERE us.creator_id = p.id) AS subscribers_count,
              EXISTS (SELECT 1 FROM user_subscribers us
                       WHERE us.creator_id = p.id AND us.subscriber_id = $2) AS subscribed
       FROM profiles p WHERE p.id = $1`,
      [req.params.id, viewerId]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Профиль не найден' });
    res.json({ profile: rows[0] });
  })
);

// POST/DELETE /api/profiles/:id/subscribe (auth) — подписка на пользователя.
// Симметрично подписке на компанию: POST добавляет, DELETE убирает (идемпотентно).
router.post(
  '/:id/subscribe',
  auth,
  asyncHandler(async (req, res) => {
    const targetId = req.params.id;
    if (!isUuid(targetId)) return res.status(400).json({ error: 'Некорректный id' });
    if (targetId === req.user.id) {
      return res.status(400).json({ error: 'Нельзя подписаться на себя' });
    }
    const target = await pool.query('SELECT 1 FROM profiles WHERE id = $1', [targetId]);
    if (!target.rows.length) return res.status(404).json({ error: 'Профиль не найден' });
    await pool.query(
      `INSERT INTO user_subscribers (subscriber_id, creator_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [req.user.id, targetId]
    );
    const { rows } = await pool.query(
      'SELECT count(*)::int AS cnt FROM user_subscribers WHERE creator_id = $1',
      [targetId]
    );
    res.json({ subscribed: true, subscribers_count: rows[0].cnt });
  })
);

router.delete(
  '/:id/subscribe',
  auth,
  asyncHandler(async (req, res) => {
    const targetId = req.params.id;
    if (!isUuid(targetId)) return res.status(400).json({ error: 'Некорректный id' });
    await pool.query(
      'DELETE FROM user_subscribers WHERE subscriber_id = $1 AND creator_id = $2',
      [req.user.id, targetId]
    );
    const { rows } = await pool.query(
      'SELECT count(*)::int AS cnt FROM user_subscribers WHERE creator_id = $1',
      [targetId]
    );
    res.json({ subscribed: false, subscribers_count: rows[0].cnt });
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

// POST /api/profiles/me/delete-request (auth) — запросить удаление аккаунта.
// Профиль удалится через 30 дней; до этого можно отменить.
router.post(
  '/me/delete-request',
  auth,
  asyncHandler(async (req, res) => {
    const requestedAt = await requestProfileDeletion(req.user.id);
    res.json({ deletion_requested_at: requestedAt });
  })
);

// POST /api/profiles/me/delete-cancel (auth) — отменить запланированное удаление.
router.post(
  '/me/delete-cancel',
  auth,
  asyncHandler(async (req, res) => {
    await cancelProfileDeletion(req.user.id);
    res.json({ deletion_requested_at: null });
  })
);

export default router;
