import express from 'express';
import pool from '../db.js';
import { auth, asyncHandler } from '../auth.js';
import { isUuid } from '../errors.js';
import { createNotification, sendAdminNotifications } from '../notifications.js';


const router = express.Router();

// POST /api/complaints — an authed user reports a user, listing, message,
// review, story, store or conversation.
// target_type ↔ колонка цели и таблица, в которой её проверяем. Whitelist
// используется и в SQL (имена колонок/таблиц), поэтому пользовательский ввод
// в SQL не попадает — только значения идут параметрами.
const TARGET_FIELDS = {
  user: 'target_user_id',
  listing: 'listing_id',
  message: 'message_id',
  store: 'store_id',
  auction: 'auction_id',
  conversation: 'conversation_id',
  story: 'story_id',
  review: 'review_id',
  story_reply: 'story_reply_id',
};
const TARGET_TABLES = {
  user: 'profiles',
  listing: 'listings',
  message: 'messages',
  store: 'companies',
  auction: 'auctions',
  conversation: 'conversations',
  review: 'reviews',
  story_reply: 'story_replies',
  // Сторис живут в двух таблицах — проверяем обе вручную (см. ниже).
  story: null,
};
const ALL_TARGET_FIELDS = [...Object.values(TARGET_FIELDS), 'product_id'];

router.post(
  '/',
  auth,
  asyncHandler(async (req, res) => {
    const b = { ...(req.body || {}) };

    // `product` — только другая метка товара магазина в UI. Храним как
    // обычное объявление (target_type='listing', listing_id), но принимаем
    // и product_id, и target_type='product' для совместимости с клиентами.
    if (b.target_type === 'product' || (b.product_id && !b.target_type)) {
      if (b.product_id) {
        if (b.listing_id && String(b.listing_id) !== String(b.product_id)) {
          return res.status(400).json({ error: 'Укажите одну цель жалобы' });
        }
        b.listing_id = b.product_id;
      }
      b.target_type = 'listing';
    }
    delete b.product_id;

    const { reason, target_type, message_id, store_id, auction_id, conversation_id } = b;
    const listing_id = b.listing_id;
    if (!reason || !String(reason).trim()) {
      return res.status(400).json({ error: 'Укажите причину жалобы' });
    }

    // Все target_* обязаны быть валидными UUID.
    for (const field of ALL_TARGET_FIELDS) {
      const value = b[field];
      if (value !== undefined && value !== null && value !== '' && !isUuid(String(value))) {
        return res.status(400).json({ error: `Некорректный идентификатор: ${field}` });
      }
    }

    const resolvedType =
      target_type ||
      (conversation_id ? 'conversation' : auction_id ? 'auction' : store_id ? 'store'
        : message_id ? 'message' : b.review_id ? 'review' : b.story_reply_id ? 'story_reply'
          : b.story_id ? 'story' : listing_id ? 'listing' : 'user');
    if (!Object.prototype.hasOwnProperty.call(TARGET_FIELDS, resolvedType)) {
      return res.status(400).json({ error: 'Некорректный target_type' });
    }

    // Соответствие target_type и заполненной колонки: ровно одна цель.
    const targetField = TARGET_FIELDS[resolvedType];
    const targetValue = b[targetField];
    if (!targetValue) {
      return res.status(400).json({ error: `Для target_type="${resolvedType}" укажите ${targetField}` });
    }
    const extra = ALL_TARGET_FIELDS.filter(
      (f) => f !== targetField && b[f] !== undefined && b[f] !== null && b[f] !== ''
    );
    if (extra.length) {
      return res.status(400).json({ error: 'Для этого target_type можно указать только одну цель жалобы' });
    }
    if (resolvedType === 'user' && b.target_user_id === req.user.id) {
      return res.status(400).json({ error: 'Нельзя пожаловаться на себя' });
    }

    // Цель должна существовать.
    if (resolvedType === 'story') {
      const { rows: found } = await pool.query(
        `SELECT id FROM company_stories WHERE id = $1
         UNION ALL
         SELECT id FROM user_stories WHERE id = $1`,
        [targetValue]
      );
      if (found.length === 0) {
        return res.status(404).json({ error: 'Сторис не найдена' });
      }
    } else if (resolvedType === 'story_reply') {
      const { rows: found } = await pool.query(
        `SELECT id, user_id FROM story_replies WHERE id = $1`,
        [targetValue]
      );
      if (found.length === 0) {
        return res.status(404).json({ error: 'Комментарий не найден' });
      }
      if (found[0].user_id === req.user.id) {
        return res.status(400).json({ error: 'Нельзя пожаловаться на свой комментарий' });
      }
    } else {
      const { rows: found } = await pool.query(
        `SELECT id FROM ${TARGET_TABLES[resolvedType]} WHERE id = $1`,
        [targetValue]
      );
      if (found.length === 0) {
        const labels = {
          user: 'Пользователь', listing: 'Объявление', message: 'Сообщение',
          store: 'Магазин', auction: 'Аукцион', conversation: 'Диалог',
          review: 'Отзыв', story: 'Сторис', story_reply: 'Комментарий',
        };
        return res.status(404).json({ error: `${labels[resolvedType]} не найден` });
      }
    }

    // Дедупликация: один репортер на одну цель. Блокируем строку репортера,
    // чтобы параллельные жалобы одного пользователя проходили проверку
    // по очереди; уникальный partial index — в отчёте по миграциям.
    const client = await pool.connect();
    let complaint;
    let needsModeratorReview = false;
    let distinctReporters = 0;
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM profiles WHERE id = $1 FOR UPDATE', [req.user.id]);

      const dup = await client.query(
        `SELECT id FROM complaints
          WHERE reporter_id = $1 AND target_type = $2 AND ${targetField} = $3
          LIMIT 1`,
        [req.user.id, resolvedType, targetValue]
      );
      if (dup.rowCount > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Вы уже жаловались на эту цель' });
      }

      const inserted = await client.query(
        `INSERT INTO complaints (reporter_id, ${targetField}, reason, target_type)
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [req.user.id, targetValue, String(reason).trim(), resolvedType]
      );
      complaint = inserted.rows[0];

      if (resolvedType === 'user') {
        const openCount = await client.query(
          `SELECT COUNT(DISTINCT reporter_id)::int AS count
             FROM complaints WHERE target_user_id = $1 AND status = 'open'`,
          [targetValue]
        );
        distinctReporters = openCount.rows[0]?.count ?? 0;
        // Раньше 5 жалоб автоматически блокировали профиль — флаг для
        // модератора, решение принимает человек.
        needsModeratorReview = distinctReporters >= 5;
      }

      await client.query('COMMIT');
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* ignore */
      }
      if (err && err.code === '23505') {
        return res.status(409).json({ error: 'Вы уже жаловались на эту цель' });
      }
      throw err;
    } finally {
      client.release();
    }

    // Уведомление админам о жалобе уходит ниже через sendAdminNotifications.
    const typeLabels = {
      user: 'пользователя', listing: 'объявление', message: 'сообщение',
      store: 'магазин', auction: 'аукцион', conversation: 'диалог',
      story: 'сторию', review: 'отзыв', story_reply: 'комментарий',
    };
    sendAdminNotifications({
      type: 'new_complaint',
      title: 'Новая жалоба',
      message: `Жалоба на ${typeLabels[resolvedType] || resolvedType}: ${String(reason).trim()}`,
      link: '/admin/complaints',
    }).catch((e) => console.error('[complaints] admin notification:', e.message));

    // Порог жалоб — только сигнал модератору, НЕ автоблокировка.
    if (needsModeratorReview) {
      sendAdminNotifications({
        type: 'complaint_threshold',
        title: 'Жалобы требуют проверки модератора',
        message: `На профиль поступило ${distinctReporters} открытых жалоб от разных пользователей. Решение о блокировке — за модератором.`,
        link: '/admin/complaints',
      }).catch((e) => console.error('[complaints] moderator notification:', e.message));
    }

    if (resolvedType === 'user' && b.target_user_id !== req.user.id) {
      createNotification({
        userId: b.target_user_id, type: 'complaint',
        title: 'На вас поступила жалоба',
        message: 'Администрация рассмотрит жалобу в ближайшее время',
        link: '/profile',
      }).catch((e) => console.error('[complaints] target notification:', e.message));
    }

    res.status(201).json({ complaint });
  })
);

// GET /api/complaints/my — list complaints the current user filed.
// target_name расширяется для всех типов цели (не только для пользователя).
router.get(
  '/my',
  auth,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT c.*,
              CASE c.target_type
                WHEN 'user' THEN p.name
                WHEN 'listing' THEN l.title
                WHEN 'store' THEN comp.name
                WHEN 'message' THEN LEFT(m.body, 120)
                WHEN 'story' THEN COALESCE(NULLIF(cs.caption, ''), NULLIF(us.caption, ''), 'Сторис')
                WHEN 'review' THEN COALESCE(NULLIF(r.title, ''), NULLIF(LEFT(r.comment, 120), ''), 'Отзыв')
                WHEN 'story_reply' THEN COALESCE(NULLIF(LEFT(sr.message, 120), ''), 'Комментарий')
                WHEN 'auction' THEN al.title
                WHEN 'conversation' THEN conv.subject
                ELSE p.name
              END AS target_name
       FROM complaints c
       LEFT JOIN profiles p ON p.id = c.target_user_id
       LEFT JOIN listings l ON l.id = COALESCE(c.target_listing_id, c.listing_id)
       LEFT JOIN companies comp ON comp.id = c.store_id
       LEFT JOIN messages m ON m.id = c.message_id
       LEFT JOIN company_stories cs ON cs.id = c.story_id
       LEFT JOIN user_stories us ON us.id = c.story_id
       LEFT JOIN reviews r ON r.id = c.review_id
       LEFT JOIN story_replies sr ON sr.id = c.story_reply_id
       LEFT JOIN auctions a ON a.id = c.auction_id
       LEFT JOIN listings al ON al.id = a.ad_id
       LEFT JOIN conversations conv ON conv.id = c.conversation_id
       WHERE c.reporter_id = $1
       ORDER BY c.created_at DESC`,
      [req.user.id]
    );
    res.json({ complaints: rows });
  })
);

// POST /api/reviews — устаревший endpoint.
//
// Создание отзывов переведено на единый модуль server/routes/reviews.js
// (POST /api/reviews), который работает через триггер recalc_review_rating()
// и заполняет rating_aggregates. Данный хендлер писал в reviews вручную и
// пересчитывал profiles.rating в обход триггера, что конфликтовало с новой
// системой. Обработчик деактивирован: возвращаем 410 GONE.
router.post(
  '/reviews',
  auth,
  asyncHandler(async (req, res) => {
    return res.status(410).json({
      error: 'Этот endpoint устарел. Используйте /api/reviews для создания отзывов.',
    });
  })
);

export default router;
