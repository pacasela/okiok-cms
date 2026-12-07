import express from 'express';
import pool from '../db.js';
import { auth, asyncHandler } from '../auth.js';

/**
 * Быстрые сообщения — заготовки ответов, которые сотрудник поддержки
 * вставляет одним нажатием. CRUD для админа/оператора живёт в
 * routes/admin.js и routes/operator.js; здесь — чтение для обычных
 * пользователей чата.
 */
const router = express.Router();

// GET /api/quick-messages (auth) — активные шаблоны, по возрастанию sort_order.
router.get(
  '/',
  auth,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, title, text
       FROM quick_messages
       WHERE is_active = true
       ORDER BY sort_order ASC, title ASC
       LIMIT 50`
    );
    res.json({ quickMessages: rows });
  })
);

export default router;
