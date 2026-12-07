import { Router } from 'express';
import { auth } from '../auth.js';
import pool from '../db.js';

const router = Router();

// GET /api/auto-replies — my auto-reply templates
router.get('/', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT * FROM auto_replies WHERE user_id = $1 ORDER BY created_at`,
      [req.user.id]
    );
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/auto-replies — create template
router.post('/', auth, async (req, res) => {
  try {
    const { trigger, response, is_active } = req.body;
    if (!trigger?.trim() || !response?.trim()) {
      return res.status(400).json({ error: 'Триггер и ответ обязательны' });
    }
    const { rows } = await pool.query(
      `INSERT INTO auto_replies (user_id, trigger, response, is_active)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.user.id, trigger.trim(), response.trim(), is_active !== false]
    );
    res.json(rows[0]);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// PATCH /api/auto-replies/:id — update
router.patch('/:id', auth, async (req, res) => {
  try {
    const { trigger, response, is_active } = req.body;
    const { rows } = await pool.query(
      `UPDATE auto_replies SET trigger = COALESCE($1, trigger), response = COALESCE($2, response),
       is_active = COALESCE($3, is_active) WHERE id = $4 AND user_id = $5 RETURNING *`,
      [trigger, response, is_active, req.params.id, req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
    res.json(rows[0]);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// DELETE /api/auto-replies/:id
router.delete('/:id', auth, async (req, res) => {
  try {
    await pool.query(`DELETE FROM auto_replies WHERE id = $1 AND user_id = $2`, [req.params.id, req.user.id]);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/auto-replies/check — check if message matches any auto-reply.
// Ограничено владельцем шаблонов/админом, чтобы авторизованный пользователь
// не мог перебирать sellerId и зондировать чужие автоответы.
router.post('/check', auth, async (req, res) => {
  try {
    const { sellerId, message } = req.body;
    if (!sellerId || !message) return res.json(null);
    if (req.user.role !== 'admin' && String(sellerId) !== String(req.user.id)) {
      return res.status(403).json({ error: 'Нет доступа' });
    }

    const { rows } = await pool.query(
      `SELECT response FROM auto_replies
       WHERE user_id = $1 AND is_active = true
       AND LOWER($2) LIKE '%' || LOWER(trigger) || '%'
       LIMIT 1`,
      [sellerId, message]
    );
    res.json(rows[0]?.response || null);
  } catch (e) {
    res.json(null);
  }
});

export default router;
