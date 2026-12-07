import '../env.js';
import express from 'express';
import pool from '../db.js';
// В auth.js экспортируется adminOnly, а не admin: в routes/telegram.js была
// локальная обёртка admin = auth + проверка роли. Здесь используем оба
// middleware по отдельности, чтобы не тащить старую конструкцию.
import { auth, adminOnly, asyncHandler } from '../auth.js';
import {
  sendBroadcast,
  estimateRecipients,
  sendTestToProfile,
} from '../broadcastService.js';

/**
 * Рассылки из админки.
 *
 * Раньше жили в routes/telegram.js и ходили только в Telegram. После
 * отключения Telegram маршруты переехали сюда, а адреса изменились:
 *   /api/telegram/broadcasts  ->  /api/broadcasts
 *
 * Смена префикса ломает только закладки в админке, данные целы — миграцией
 * 062 таблицы переименованы, а не пересозданы.
 */
const router = express.Router();

router.get(
  '/',
  auth, adminOnly,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT b.*, p.name AS created_by_name
         FROM broadcasts b
         LEFT JOIN profiles p ON p.id = b.created_by
        ORDER BY b.created_at DESC
        LIMIT 100`
    );
    res.json({ broadcasts: rows });
  })
);

router.post(
  '/',
  auth, adminOnly,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    if (!b.title || !b.message) {
      return res.status(400).json({ error: 'title и message обязательны' });
    }
    const { rows } = await pool.query(
      `INSERT INTO broadcasts (title, audience, category, message, status, created_by, channels)
       VALUES ($1, $2::jsonb, $3, $4, 'draft', $5, $6::jsonb)
       RETURNING *`,
      [
        b.title,
        JSON.stringify(b.audience || {}),
        b.category || 'marketing',
        b.message,
        req.user.id,
        JSON.stringify(b.channels?.length ? b.channels : ['push']),
      ]
    );
    res.status(201).json({ broadcast: rows[0] });
  })
);

router.post(
  '/:id/preview',
  auth, adminOnly,
  asyncHandler(async (req, res) => {
    const { count, missing } = await estimateRecipients(req.params.id);
    if (missing) return res.status(404).json({ error: 'Рассылка не найдена' });
    res.json({ estimated_recipients: count });
  })
);

/**
 * Тестовая отправка. Раньше она слала в Telegram-чат админа и требовала
 * привязанный chat_id; теперь push уходит на устройство самого админа,
 * что и нужно для проверки доставки — именно так проверяется, работает ли
 * канал отправки в реальности, а не только «сохранилось в базе».
 */
router.post(
  '/:id/test',
  auth, adminOnly,
  asyncHandler(async (req, res) => {
    const result = await sendTestToProfile(req.params.id, req.user.id);
    if (result.status === 'not_found') {
      return res.status(404).json({ error: 'Рассылка не найдена' });
    }
    if (result.status === 'no_tokens') {
      return res.status(400).json({
        error: 'У вас нет зарегистрированных устройств — установите приложение и войдите',
      });
    }
    res.json({ ok: true, tokens: result.tokens });
  })
);

router.post(
  '/:id/send',
  auth, adminOnly,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(`SELECT status FROM broadcasts WHERE id = $1`, [
      req.params.id,
    ]);
    if (rows.length === 0) return res.status(404).json({ error: 'Рассылка не найдена' });

    // Отвечаем сразу, отправка идёт в фоне: рассылка может занять минуты,
    // и держать HTTP-запрос открытым нельзя — прокси отвалится по таймауту.
    sendBroadcast(req.params.id).catch((err) =>
      console.error('[broadcast] фоновая отправка упала:', err.message)
    );

    res.json({ status: rows[0].status, message: 'Рассылка запущена' });
  })
);

router.post(
  '/:id/cancel',
  auth, adminOnly,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `UPDATE broadcasts
          SET status = 'cancelled', finished_at = now()
        WHERE id = $1 AND status IN ('draft','sending')
        RETURNING *`,
      [req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Рассылка не найдена или уже завершена' });
    }
    res.json({ broadcast: rows[0] });
  })
);

router.get(
  '/:id/recipients',
  auth, adminOnly,
  asyncHandler(async (req, res) => {
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const { rows } = await pool.query(
      `SELECT r.*, p.name, p.email
         FROM broadcast_recipients r
         LEFT JOIN profiles p ON p.id = r.profile_id
        WHERE r.broadcast_id = $1
        ORDER BY r.created_at
        LIMIT $2 OFFSET $3`,
      [req.params.id, limit, offset]
    );
    res.json({ recipients: rows });
  })
);

export default router;