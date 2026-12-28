/**
 * Routes: /api/reviews — Этап 2.
 *
 * Отзывы на профиль / компанию / объявление.
 *
 *  POST /reviews                    (auth) — создать отзыв.
 *  GET  /reviews/:targetType/:targetId — публичный список (visible).
 *  POST /reviews/:id/respond        (owner/moderator компании) — ответ компании.
 *  POST /reviews/:id/complain       (auth) — пожаловаться на отзыв.
 *  GET  /reviews/:targetType/:targetId/aggregate — агрегированный рейтинг.
 */

import express from 'express';
import pool from '../db.js';
import { auth, asyncHandler } from '../auth.js';
import { isUuid } from '../errors.js';
import { createNotification } from '../notifications.js';


const router = express.Router();

const TARGET_TYPES = new Set(['user', 'company', 'listing']);

/**
 * Пересчитать агрегат рейтинга по целевому объекту (только visible).
 * Вставляет/обновляет запись в rating_aggregates и синхронизирует
 * profiles.rating / companies.rating+reviews_count.
 * Используется на лету, если записи нет или она устарела.
 */
async function recalcAggregate(targetType, targetId) {
  const { rows } = await pool.query(
    `SELECT
       COALESCE(AVG(r.rating), 0)::numeric(3,2) AS average,
       COUNT(*)::int AS count,
       COUNT(*) FILTER (WHERE r.rating = 1)::int AS dist_1,
       COUNT(*) FILTER (WHERE r.rating = 2)::int AS dist_2,
       COUNT(*) FILTER (WHERE r.rating = 3)::int AS dist_3,
       COUNT(*) FILTER (WHERE r.rating = 4)::int AS dist_4,
       COUNT(*) FILTER (WHERE r.rating = 5)::int AS dist_5
     FROM reviews r
     WHERE r.status = 'visible'
       AND (
         ($1 = 'company' AND r.company_id = $2)
         OR ($1 = 'listing' AND r.listing_id = $2)
         OR ($1 = 'user' AND r.target_user_id = $2)
       )`,
    [targetType, targetId]
  );
  const a = rows[0] || { average: 0, count: 0, dist_1: 0, dist_2: 0, dist_3: 0, dist_4: 0, dist_5: 0 };

  await pool.query(
    `INSERT INTO rating_aggregates (target_type, target_id, average, count, dist_1, dist_2, dist_3, dist_4, dist_5, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
     ON CONFLICT (target_type, target_id) DO UPDATE SET
       average = EXCLUDED.average,
       count = EXCLUDED.count,
       dist_1 = EXCLUDED.dist_1,
       dist_2 = EXCLUDED.dist_2,
       dist_3 = EXCLUDED.dist_3,
       dist_4 = EXCLUDED.dist_4,
       dist_5 = EXCLUDED.dist_5,
       updated_at = now()`,
    [targetType, targetId, a.average, a.count, a.dist_1, a.dist_2, a.dist_3, a.dist_4, a.dist_5]
  );

  // Синхронизация денормализованных полей.
  if (targetType === 'user') {
    await pool.query(`UPDATE profiles SET rating = $1 WHERE id = $2`, [a.average, targetId]);
  } else if (targetType === 'company') {
    await pool.query(
      `UPDATE companies SET rating = $1, reviews_count = $2 WHERE id = $3`,
      [a.average, a.count, targetId]
    );
  }

  return {
    target_type: targetType,
    target_id: targetId,
    average: Number(a.average),
    count: a.count,
    dist_1: a.dist_1,
    dist_2: a.dist_2,
    dist_3: a.dist_3,
    dist_4: a.dist_4,
    dist_5: a.dist_5,
  };
}

/**
 * Проверка взаимодействия пользователя с целью отзыва.
 * «Диалог» считается только при наличии реальных сообщений и с привязкой к
 * конкретному объявлению: голая строка conversations между двумя users
 * (_написать продавцу_ без переписки) правом на отзыв НЕ даёт.
 * Для company заказ/диалог дополнительно должен относиться к объявлению
 * этой компании и к её представителю (owner/модератор).
 */
async function hasInteraction(targetType, targetOwnerId, targetId, userId, isAdmin) {
  if (isAdmin) return true;

  if (targetType === 'company') {
    const { rows } = await pool.query(
      `SELECT 1
       FROM orders o
       WHERE o.status = 'completed'
         AND o.buyer_id = $1
         AND o.listing_id IN (SELECT id FROM listings WHERE company_id = $2)
         AND o.seller_id IN (
           SELECT cm.user_id FROM company_members cm WHERE cm.company_id = $2
           UNION
           SELECT user_id FROM companies WHERE id = $2
         )
       UNION
       SELECT 1
       FROM conversations cv
       WHERE cv.buyer_id = $1
         AND cv.listing_id IN (SELECT id FROM listings WHERE company_id = $2)
         AND cv.seller_id IN (
           SELECT cm.user_id FROM company_members cm WHERE cm.company_id = $2
           UNION
           SELECT user_id FROM companies WHERE id = $2
         )
         AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = cv.id)
       LIMIT 1`,
      [userId, targetId]
    );
    return rows.length > 0;
  }

  if (targetType === 'listing') {
    const { rows } = await pool.query(
      `SELECT 1 FROM orders o
        WHERE o.status = 'completed' AND o.listing_id = $2
          AND ((o.buyer_id = $1 AND o.seller_id = $3) OR (o.buyer_id = $3 AND o.seller_id = $1))
       UNION
       SELECT 1 FROM conversations cv
        WHERE cv.listing_id = $2
          AND ((cv.buyer_id = $1 AND cv.seller_id = $3) OR (cv.buyer_id = $3 AND cv.seller_id = $1))
          AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = cv.id)
       LIMIT 1`,
      [userId, targetId, targetOwnerId]
    );
    return rows.length > 0;
  }

  // user — завершённый заказ по объявлению или диалог с сообщениями,
  // привязанный к объявлению (не просто пара пользователей в conversations).
  const { rows } = await pool.query(
    `SELECT 1 FROM orders o
      WHERE o.status = 'completed' AND o.listing_id IS NOT NULL
        AND ((o.buyer_id = $1 AND o.seller_id = $2) OR (o.buyer_id = $2 AND o.seller_id = $1))
      UNION
      SELECT 1 FROM conversations cv
      WHERE cv.listing_id IS NOT NULL
        AND ((cv.buyer_id = $1 AND cv.seller_id = $2) OR (cv.buyer_id = $2 AND cv.seller_id = $1))
        AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = cv.id)
      LIMIT 1`,
    [userId, targetOwnerId]
  );
  return rows.length > 0;
}

/** Является ли пользователь owner/moderator компании с правом отвечать. */
async function canRespondCompany(companyId, userId, isAdmin) {
  if (isAdmin) return true;
  const { rows } = await pool.query(
    // Владелец компании (companies.user_id) тоже может отвечать — раньше
    // искали только company_members и владелец без записи в members не мог.
    `SELECT 1 FROM companies c
      WHERE c.id = $1
        AND (c.user_id = $2 OR EXISTS (
          SELECT 1 FROM company_members cm
           WHERE cm.company_id = c.id AND cm.user_id = $2
             AND (cm.role = 'owner' OR (cm.role = 'moderator' AND cm.can_respond_reviews = true))
        ))`,
    [companyId, userId]
  );
  return rows.length > 0;
}

// POST /api/reviews — создать отзыв.
router.post(
  '/',
  auth,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const { target_type, target_id, rating, comment, title } = b;
    if (!TARGET_TYPES.has(target_type)) {
      return res.status(400).json({ error: 'Некорректный target_type' });
    }
    if (!target_id) return res.status(400).json({ error: 'target_id обязателен' });
    const r = parseInt(rating, 10);
    if (!Number.isFinite(r) || r < 1 || r > 5) {
      return res.status(400).json({ error: 'Оценка должна быть от 1 до 5' });
    }

    // Проверка существования цели.
    let targetExists = false;
    let targetOwnerId = null;
    if (target_type === 'user') {
      if (target_id === req.user.id) {
        return res.status(400).json({ error: 'Нельзя оставить отзыв о себе' });
      }
      const u = await pool.query('SELECT id, name FROM profiles WHERE id = $1', [target_id]);
      targetExists = u.rowCount > 0;
      targetOwnerId = target_id;
    } else if (target_type === 'company') {
      const c = await pool.query('SELECT id, name, user_id FROM companies WHERE id = $1', [target_id]);
      targetExists = c.rowCount > 0;
      targetOwnerId = c.rows[0]?.user_id;
    } else {
      const l = await pool.query('SELECT id, title, user_id FROM listings WHERE id = $1', [target_id]);
      targetExists = l.rowCount > 0;
      targetOwnerId = l.rows[0]?.user_id;
    }
    if (!targetExists) return res.status(404).json({ error: 'Объект отзыва не найден' });

    // Право на отзыв требует факта взаимодействия с целью.
    // Для user/listing — завершённый заказ или диалог между сторонами;
    // для company — заказ/диалог с представителем (owner/модератор) компании.
    const hasInter = await hasInteraction(
      target_type,
      targetOwnerId,
      target_id,
      req.user.id,
      req.user.role === 'admin'
    );
    if (!hasInter) {
      return res.status(403).json({ error: 'Нужно взаимодействие (покупка или диалог) для отзыва' });
    }

    // Предотвращение массовых отзывов: один автор на один объект.
    // Проверка и INSERT — в одной транзакции: блокируем строку цели
    // (таблица выбирается из whitelist), поэтому два параллельных запроса
    // от одного автора не могут оба пройти проверку и вставить дубль.
    // Дополнительно см. уникальный индекс в отчёте по миграциям.
    const LOCK_TABLE = { user: 'profiles', company: 'companies', listing: 'listings' };
    const targetTable = LOCK_TABLE[target_type];
    const client = await pool.connect();
    let review;
    try {
      await client.query('BEGIN');
      await client.query(`SELECT id FROM ${targetTable} WHERE id = $1 FOR UPDATE`, [target_id]);

      const dup = await client.query(
        `SELECT id FROM reviews
          WHERE reviewer_id = $1
            AND (($2 = 'user' AND target_user_id = $3)
                 OR ($2 = 'company' AND company_id = $3)
                 OR ($2 = 'listing' AND listing_id = $3))`,
        [req.user.id, target_type, target_id]
      );
      if (dup.rowCount > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Вы уже оставили отзыв по этому объекту' });
      }

      const inserted = await client.query(
        `INSERT INTO reviews (reviewer_id, target_user_id, company_id, listing_id, title, rating, comment)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [
          req.user.id,
          target_type === 'user' ? target_id : null,
          target_type === 'company' ? target_id : null,
          target_type === 'listing' ? target_id : null,
          title || '',
          r,
          String(comment || '').trim(),
        ]
      );
      review = inserted.rows[0];
      await client.query('COMMIT');
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* ignore */
      }
      // Уникальный индекс из миграции — последняя линия обороны.
      if (err && err.code === '23505') {
        return res.status(409).json({ error: 'Вы уже оставили отзыв по этому объекту' });
      }
      throw err;
    } finally {
      client.release();
    }

    // Уведомление владельцу объекта.
    if (targetOwnerId && targetOwnerId !== req.user.id) {
      createNotification({
        userId: targetOwnerId,
        type: 'review',
        title: 'Получен отзыв',
        message: `Новый отзыв (${r}/5): ${title || 'без заголовка'}`,
        link: `/reviews/${target_type}/${target_id}`,
      }).catch(() => {});
    }

    // Уведомление владельцу цели о новом отзыве уходит через sendNotification
    // блоком выше — отдельный Telegram-триггер снят вместе с ботом.

    // Пересчитываем рейтинг на лету и возвращаем актуальный агрегат в ответе,
    // чтобы фронтенд сразу показал новый рейтинг (триггер в БД может
    // не успеть/не сработать — это дублирует его логику).
    let aggregate = null;
    try {
      aggregate = await recalcAggregate(target_type, target_id);
    } catch (err) {
      console.error('[reviews] Ошибка пересчёта агрегата:', err.message);
    }

    res.status(201).json({ review, aggregate });
  })
);

// GET /api/reviews/:targetType/:targetId — публичный список (visible).
router.get(
  '/:targetType/:targetId',
  asyncHandler(async (req, res) => {
    const { targetType, targetId } = req.params;
    if (!TARGET_TYPES.has(targetType)) return res.status(400).json({ error: 'Некорректный target_type' });

    const where =
      targetType === 'user'
        ? 'r.target_user_id = $1'
        : targetType === 'company'
          ? 'r.company_id = $1'
          : 'r.listing_id = $1';

    const { rows } = await pool.query(
      `SELECT r.*, p.name AS reviewer_name,
              (SELECT COUNT(*)::int FROM review_complaints rc WHERE rc.review_id = r.id) AS complaints_count
       FROM reviews r
       LEFT JOIN profiles p ON p.id = r.reviewer_id
       WHERE ${where} AND r.status = 'visible'
       ORDER BY r.created_at DESC`,
      [targetId]
    );
    res.json({ reviews: rows });
  })
);

// POST /api/reviews/:id/respond — ответ компании (owner/moderator).
router.post(
  '/:id/respond',
  auth,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const b = req.body || {};
    if (!b.response || !String(b.response).trim()) {
      return res.status(400).json({ error: 'response обязателен' });
    }
    const { rows } = await pool.query(`SELECT * FROM reviews WHERE id = $1`, [id]);
    const review = rows[0];
    if (!review) return res.status(404).json({ error: 'Отзыв не найден' });
    if (!review.company_id) {
      return res.status(400).json({ error: 'Отзыв не привязан к компании' });
    }
    if (!(await canRespondCompany(review.company_id, req.user.id, req.user.role === 'admin'))) {
      return res.status(403).json({ error: 'Нет прав отвечать на отзывы этой компании' });
    }

    const upd = await pool.query(
      `UPDATE reviews SET response = $2, responded_at = now(), responded_by = $3 WHERE id = $1 RETURNING *`,
      [id, String(b.response).trim(), req.user.id]
    );

    // Уведомление автору отзыва об ответе компании отправляет
    // sendNotification выше — Telegram-триггер снят вместе с ботом.

    res.json({ review: upd.rows[0] });
  })
);

// DELETE /api/reviews/:id/respond — удалить ответ компании (owner/moderator).
router.delete(
  '/:id/respond',
  auth,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!isUuid(id)) return res.status(404).json({ error: 'Отзыв не найден' });
    const { rows } = await pool.query(`SELECT * FROM reviews WHERE id = $1`, [id]);
    const review = rows[0];
    if (!review) return res.status(404).json({ error: 'Отзыв не найден' });
    if (!review.company_id) {
      return res.status(400).json({ error: 'Отзыв не привязан к компании' });
    }
    if (!(await canRespondCompany(review.company_id, req.user.id, req.user.role === 'admin'))) {
      return res.status(403).json({ error: 'Нет прав удалять ответ этой компании' });
    }

    const upd = await pool.query(
      `UPDATE reviews
          SET response = NULL, responded_at = NULL, responded_by = NULL, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [id]
    );
    res.json({ review: upd.rows[0] });
  })
);

// POST /api/reviews/:id/complain — пожаловаться на отзыв.
router.post(
  '/:id/complain',
  auth,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const b = req.body || {};
    const reason = String(b.reason || '').trim();
    if (!reason) return res.status(400).json({ error: 'Укажите причину жалобы' });

    const rv = await pool.query(`SELECT * FROM reviews WHERE id = $1`, [id]);
    if (rv.rowCount === 0) return res.status(404).json({ error: 'Отзыв не найден' });
    if (rv.rows[0].reviewer_id === req.user.id) {
      return res.status(400).json({ error: 'Нельзя пожаловаться на свой отзыв' });
    }

    const { rows } = await pool.query(
      `INSERT INTO review_complaints (review_id, reporter_id, reason, comment)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [id, req.user.id, reason, String(b.comment || '').trim()]
    );
    res.status(201).json({ complaint: rows[0] });
  })
);

// GET /api/reviews/:targetType/:targetId/aggregate — агрегированный рейтинг.
// Если записи в rating_aggregates нет (триггер не сработал) — пересчитываем
// на лету, чтобы всегда возвращать свежие данные.
router.get(
  '/:targetType/:targetId/aggregate',
  asyncHandler(async (req, res) => {
    const { targetType, targetId } = req.params;
    if (!TARGET_TYPES.has(targetType)) return res.status(400).json({ error: 'Некорректный target_type' });
    const { rows } = await pool.query(
      `SELECT * FROM rating_aggregates WHERE target_type = $1 AND target_id = $2`,
      [targetType, targetId]
    );
    let aggregate = rows[0];
    if (!aggregate) {
      // Нет записи — пересчитываем на лету.
      aggregate = await recalcAggregate(targetType, targetId);
    } else {
      aggregate = {
        ...aggregate,
        average: Number(aggregate.average),
        count: Number(aggregate.count),
      };
    }
    res.json({ aggregate });
  })
);

/** Тип и id цели отзыва (для пересчёта агрегата). */
function reviewTarget(review) {
  if (review.company_id) return ['company', review.company_id];
  if (review.listing_id) return ['listing', review.listing_id];
  return ['user', review.target_user_id];
}

// PATCH /api/reviews/:id — редактирование своего отзыва.
router.patch(
  '/:id',
  auth,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!isUuid(id)) return res.status(404).json({ error: 'Отзыв не найден' });
    const b = req.body || {};

    const { rows } = await pool.query('SELECT * FROM reviews WHERE id = $1', [id]);
    const review = rows[0];
    if (!review) return res.status(404).json({ error: 'Отзыв не найден' });
    if (review.reviewer_id !== req.user.id) {
      return res.status(403).json({ error: 'Можно редактировать только свой отзыв' });
    }
    if (review.status !== 'visible') {
      return res.status(400).json({ error: 'Отзыв недоступен для редактирования' });
    }

    const rating = b.rating === undefined ? review.rating : parseInt(b.rating, 10);
    if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'Оценка должна быть от 1 до 5' });
    }
    const title = b.title === undefined ? review.title : String(b.title).slice(0, 200);
    const comment = b.comment === undefined
      ? review.comment
      : String(b.comment).trim().slice(0, 5000);

    const upd = await pool.query(
      `UPDATE reviews
          SET rating = $2, title = $3, comment = $4, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [id, rating, title, comment]
    );

    const [targetType, targetId] = reviewTarget(review);
    let aggregate = null;
    try {
      aggregate = await recalcAggregate(targetType, targetId);
    } catch (err) {
      console.error('[reviews] Ошибка пересчёта агрегата:', err.message);
    }
    res.json({ review: upd.rows[0], aggregate });
  })
);

// DELETE /api/reviews/:id — автор или администратор (мягкое удаление).
router.delete(
  '/:id',
  auth,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!isUuid(id)) return res.status(404).json({ error: 'Отзыв не найден' });

    const { rows } = await pool.query('SELECT * FROM reviews WHERE id = $1', [id]);
    const review = rows[0];
    if (!review) return res.status(404).json({ error: 'Отзыв не найден' });
    const isAuthor = review.reviewer_id === req.user.id;
    if (!isAuthor && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Нет прав на удаление отзыва' });
    }

    // Мягкое удаление: сохраняем историю для модерации и жалоб.
    await pool.query(
      `UPDATE reviews SET status = 'deleted', updated_at = now() WHERE id = $1`,
      [id]
    );

    const [targetType, targetId] = reviewTarget(review);
    let aggregate = null;
    try {
      aggregate = await recalcAggregate(targetType, targetId);
    } catch (err) {
      console.error('[reviews] Ошибка пересчёта агрегата:', err.message);
    }
    res.json({ ok: true, aggregate });
  })
);

export default router;