import express from 'express';
import pool from '../db.js';
import { auth, supportAgent, asyncHandler } from '../auth.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import { createNotification, sendStaffNotifications } from '../notifications.js';
import { disconnectUser } from '../ws.js';
import { clientIp, logStaffAction } from '../audit.js';
import { requirePermission } from '../permissions.js';
import { applyStrike } from '../strikes.js';
import { isSafeDealsEnabled } from '../safeDealsEnabled.js';

const router = express.Router();

// Helper: can the operator access a support ticket?
async function canAccessSupport(conversationId) {
  const { rows } = await pool.query(
    `SELECT * FROM conversations WHERE id = $1 AND is_support = true`,
    [conversationId]
  );
  return { conv: rows[0] ?? null };
}

// Operators may only manage tickets assigned to them. Senior operators and
// admins may manage any.
function canManageTicket(conv, user) {
  return ['admin', 'senior_operator'].includes(user.role) || conv.assigned_operator_id === user.id;
}

// All operator routes require supportAgent (admin or operator)
router.use(auth, supportAgent);

// ---------------------------------------------------------------------------
// GET /api/operator/users — search users by name/email/phone
// ---------------------------------------------------------------------------
router.get(
  '/users',
  asyncHandler(async (req, res) => {
    const q = (req.query.q || '').trim();
    const params = [];
    let where = '';
    if (q) {
      params.push(`%${q}%`);
      params.push(`%${q}%`);
      params.push(`%${q}%`);
      where = `WHERE name ILIKE $1 OR email ILIKE $2 OR phone ILIKE $3`;
    }
    const { rows } = await pool.query(
      `SELECT id, name, email, phone, role, balance, held_amount, is_blocked, created_at
       FROM profiles ${where}
       ORDER BY created_at DESC LIMIT 50`,
      params
    );
    res.json({ users: rows });
  })
);

// ---------------------------------------------------------------------------
// GET /api/operator/users/:id — user detail with balance + recent transactions
// ---------------------------------------------------------------------------
router.get(
  '/users/:id',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, name, email, phone, role, balance, held_amount, is_blocked, created_at
       FROM profiles WHERE id = $1`,
      [req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Пользователь не найден' });
    const user = rows[0];

    // Recent transactions
    const tx = await pool.query(
      `SELECT * FROM payment_transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [req.params.id]
    );

    // Historical safe-deal orders. Hidden entirely while safe deals are off
    // (site_settings.safe_deals_enabled = false): the subsystem is disabled,
    // so the panel must not offer its history.
    const safeDealsEnabled = await isSafeDealsEnabled();
    const orders = safeDealsEnabled
      ? await pool.query(
          `SELECT o.*, l.title AS listing_title, l.slug AS listing_slug
           FROM orders o
           LEFT JOIN listings l ON l.id = o.listing_id
           WHERE o.buyer_id = $1 OR o.seller_id = $1
           ORDER BY o.created_at DESC LIMIT 20`,
          [req.params.id]
        )
      : { rows: [] };

    // Recent sessions / login history.
    // The raw session token is deliberately NOT selected — operator panel must
    // not receive usable credentials (leak → full account takeover).
    const sessions = await pool.query(
      `SELECT id, created_at, last_seen, expires_at, revoked_at
       FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10`,
      [req.params.id]
    );

    // Recent notifications
    const notifications = await pool.query(
      `SELECT type, title, message, link, read, created_at
       FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [req.params.id]
    );

    // User's listings count
    const listingsCount = await pool.query(
      `SELECT COUNT(*)::int AS count FROM listings WHERE user_id = $1`,
      [req.params.id]
    );

    // User's reviews count
    const reviewsCount = await pool.query(
      `SELECT COUNT(*)::int AS count FROM reviews WHERE reviewer_id = $1 OR target_user_id = $1`,
      [req.params.id]
    );

    // Open complaints against this user
    const complaintsCount = await pool.query(
      `SELECT COUNT(*)::int AS count FROM complaints WHERE target_user_id = $1 AND status = 'open'`,
      [req.params.id]
    );

    res.json({
      user,
      transactions: tx.rows,
      orders: orders.rows,
      sessions: sessions.rows,
      notifications: notifications.rows,
      _counts: {
        listings: listingsCount.rows[0].count,
        reviews: reviewsCount.rows[0].count,
        complaints: complaintsCount.rows[0].count,
      },
    });
  })
);

// ---------------------------------------------------------------------------
// GET /api/operator/disputes — list orders with disputes / awaiting resolution
// ---------------------------------------------------------------------------
router.get(
  '/disputes',
  asyncHandler(async (req, res) => {
    if (!(await isSafeDealsEnabled())) {
      return res.json({ disputes: [], safe_deals_enabled: false });
    }
    const { rows } = await pool.query(
      `SELECT o.*, l.title AS listing_title, l.slug AS listing_slug,
              b.name AS buyer_name, b.email AS buyer_email,
              s.name AS seller_name, s.email AS seller_email
       FROM orders o
       LEFT JOIN listings l ON l.id = o.listing_id
       LEFT JOIN profiles b ON b.id = o.buyer_id
       LEFT JOIN profiles s ON s.id = o.seller_id
        WHERE o.status IN ('disputed', 'refunded')
       ORDER BY o.created_at DESC`
    );
    res.json({ disputes: rows });
  })
);

// ---------------------------------------------------------------------------
// POST /api/operator/disputes/:id/resolve — resolve a dispute
// ---------------------------------------------------------------------------
router.post(
  '/disputes/:id/resolve',
  // Выплата/возврат денег — только с явным правом и записью в аудит.
  requirePermission('payments.manual'),
  asyncHandler(async (req, res) => {
    // Пока безопасные сделки выключены, никаких выплат/возвратов по ним:
    // деньги не должны уходить с платформы даже при старом открытом споре.
    if (!(await isSafeDealsEnabled())) {
      return res.status(403).json({
        error: 'Безопасные сделки отключены: выплаты и возвраты по заказам недоступны',
        safe_deals_enabled: false,
      });
    }
    const body = req.body || {};
    // Мобильная панель оператора шлёт поле `action`, веб — `direction`.
    // Поддерживаем оба.
    const direction = body.direction || body.action;
    const { note, amount } = body;
    if (!['to_seller', 'to_buyer', 'partial'].includes(direction)) {
      return res.status(400).json({ error: 'Направление: to_seller / to_buyer / partial' });
    }

    // All reads/writes below happen inside one transaction with the order row
    // locked, so two parallel resolutions cannot both pass the status check
    // (double payout) and the status transition itself is the idempotency guard.
    const client = await pool.connect();
    let order, newStatus, newPaymentStatus, buyerNote, sellerNote;
    try {
      await client.query('BEGIN');
      const { rows: orderRows } = await client.query(
        `SELECT * FROM orders WHERE id = $1 FOR UPDATE`, [req.params.id]
      );
      if (orderRows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Заказ не найден' });
      }
      order = orderRows[0];

      // Only an open dispute can be resolved. 'refunded' means the money was
      // already returned to the buyer — resolving again would pay twice.
      if (order.status !== 'disputed') {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: order.status === 'refunded'
            ? 'Спор уже решён: средства возвращены покупателю'
            : 'Заказ не в статусе спора',
        });
      }

      const basePrice = Number(order.price) || 0;
      if (direction === 'to_seller') {
        newStatus = 'completed';
        newPaymentStatus = 'released';
        buyerNote = 'Спор решён в пользу продавца';
        sellerNote = 'Спор решён в вашу пользу. Средства зачислены.';
        // The escrowed funds are held on the BUYER's held_amount (set at
        // checkout) — release them there and credit the seller's balance.
        await client.query(
          `UPDATE profiles SET held_amount = GREATEST(held_amount - $1, 0) WHERE id = $2`,
          [basePrice, order.buyer_id]
        );
        await client.query(
          `UPDATE profiles SET balance = balance + $1 WHERE id = $2`,
          [basePrice, order.seller_id]
        );
        await client.query(
          `INSERT INTO payment_transactions (user_id, type, amount, description, status, paid_at)
           VALUES ($1, 'earning', $2, $3, 'paid', now())`,
          [order.seller_id, basePrice, `Спор #${order.id.slice(0,8)} — в пользу продавца`]
        );
      } else if (direction === 'to_buyer') {
        newStatus = 'refunded';
        newPaymentStatus = 'refunded';
        buyerNote = 'Спор решён в вашу пользу. Средства возвращены.';
        sellerNote = 'Спор решён в пользу покупателя. Средства возвращены.';
        // Refund to buyer
        await client.query(
          `UPDATE profiles SET balance = balance + $1, held_amount = GREATEST(held_amount - $1, 0) WHERE id = $2`,
          [basePrice, order.buyer_id]
        );
        await client.query(
          `INSERT INTO payment_transactions (user_id, type, amount, description, status, paid_at)
           VALUES ($1, 'refund', $2, $3, 'paid', now())`,
          [order.buyer_id, basePrice, `Спор #${order.id.slice(0,8)} — возврат покупателю`]
        );
      } else {
        // partial — split by amount; the amount must be a valid portion of the price.
        const buyerAmount = amount != null ? Number(amount) : Math.round(basePrice / 2);
        if (!Number.isFinite(buyerAmount) || buyerAmount < 0 || buyerAmount > basePrice) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: `Сумма возврата должна быть от 0 до ${basePrice}` });
        }
        const sellerAmount = basePrice - buyerAmount;
        newStatus = 'completed';
        // Escrow left the buyer's hold regardless of the split, so the order is
        // settled either way. Without this the admin arbitration endpoint would
        // still see payment_status='held' and pay the escrow a second time.
        newPaymentStatus = 'released';
        buyerNote = `Спор решён частично. ${buyerAmount} возвращено.`;
        sellerNote = `Спор решён частично. ${sellerAmount} зачислено.`;
        // Release the full escrowed amount from the buyer; split it.
        await client.query(
          `UPDATE profiles SET held_amount = GREATEST(held_amount - $1, 0) WHERE id = $2`,
          [basePrice, order.buyer_id]
        );
        if (sellerAmount > 0) {
          await client.query(
            `UPDATE profiles SET balance = balance + $1 WHERE id = $2`,
            [sellerAmount, order.seller_id]
          );
        }
        if (buyerAmount > 0) {
          await client.query(
            `UPDATE profiles SET balance = balance + $1 WHERE id = $2`,
            [buyerAmount, order.buyer_id]
          );
        }
        await client.query(
          `INSERT INTO payment_transactions (user_id, type, amount, description, status, paid_at)
           VALUES ($1, 'earning', $2, $3, 'paid', now()), ($4, 'refund', $5, $6, 'paid', now())`,
          [order.seller_id, sellerAmount, `Спор #${order.id.slice(0,8)} — частичный`, order.buyer_id, buyerAmount, `Спор #${order.id.slice(0,8)} — частичный возврат`]
        );
      }

      // The status update also acts as the row-level "claim": the FOR UPDATE
      // lock above serialises concurrent calls, and both see status='disputed'
      // only if the first one has not committed yet.
      // `payment_status` MUST move together with `status` — it is the
      // idempotency guard used by resolveDispute()/resolveAuctionDispute();
      // leaving it 'held' after paying out allows a second payout.
      await client.query(
        `UPDATE orders SET
           status = $1,
           payment_status = $2,
           operator_note = $3,
           completed_at = CASE WHEN $1 = 'completed' THEN COALESCE(completed_at, now()) ELSE completed_at END,
           cancelled_at = CASE WHEN $1 = 'refunded'  THEN COALESCE(cancelled_at, now()) ELSE cancelled_at  END,
           updated_at = now()
         WHERE id = $4`,
        [newStatus, newPaymentStatus || 'released', note || null, order.id]
      );
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    // Денежное решение обязательно фиксируем в журнале действий staff.
    await logStaffAction({
      actor: req.user,
      action: 'dispute.resolve',
      entityType: 'order',
      entityId: order.id,
      details: {
        direction,
        amount: direction === 'partial' ? Number(amount) : null,
        new_status: newStatus,
        note: note || null,
      },
      ip: clientIp(req),
    });

    // Notify both parties
    const { createNotification } = await import('../notifications.js');
    if (order.buyer_id) {
      await createNotification({
        userId: order.buyer_id, type: 'order',
        title: 'Урегулирование спора', message: buyerNote,
        link: `/orders/${order.id}`,
      });
    }
    if (order.seller_id) {
      await createNotification({
        userId: order.seller_id, type: 'order',
        title: 'Урегулирование спора', message: sellerNote,
        link: `/orders/${order.id}`,
      });
    }

    res.json({ order: { ...order, status: newStatus }, message: 'Спор урегулирован' });
  })
);

// ---------------------------------------------------------------------------
// СПОРЫ ПО АУКЦИОНАМ — удалены вместе с подсистемой аукционов.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// POST /api/operator/support/:id/transfer — transfer a support ticket to admin
// ---------------------------------------------------------------------------
router.post(
  '/support/:id/transfer',
  asyncHandler(async (req, res) => {
    const { conv } = await canAccessSupport(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Тикет не найден' });
    if (!canManageTicket(conv, req.user)) {
      return res.status(403).json({ error: 'Тикет закреплён за другим оператором' });
    }

     // Mark as needing admin attention and clear operator assignment
     const { rows } = await pool.query(
       `UPDATE conversations
        SET assigned_operator_id = NULL,
            ticket_status = 'answered'
        WHERE id = $1
        RETURNING *`,
       [req.params.id]
     );

    // Notify the user and all admins
    await createNotification({
      userId: conv.buyer_id,
      type: 'support',
      title: 'Тикет передан администратору',
      message: 'Ваш тикет передан администратору для разбора.',
      link: `/messages/${conv.id}`,
    });

    await sendStaffNotifications({
      type: 'support',
      title: `Тикет передан администратору: ${conv.subject || ''}`,
      message: `Оператор ${req.user.name || req.user.email} передал тикет вам на разбор.`,
      link: '/admin/support',
    });

    res.json({ conversation: rows[0], message: 'Тикет передан администратору' });
  })
);

// ---------------------------------------------------------------------------
// GET /api/operator/stats — dashboard stats
// ---------------------------------------------------------------------------
router.get(
  '/stats',
  asyncHandler(async (req, res) => {
    const openTickets = await pool.query(
      `SELECT COUNT(*)::int AS count FROM conversations
       WHERE is_support = true AND ticket_status = 'open'`
    );
    const myTickets = await pool.query(
      `SELECT COUNT(*)::int AS count FROM conversations
       WHERE is_support = true AND assigned_operator_id = $1 AND ticket_status IN ('open','answered')`,
      [req.user.id]
    );
    // Пока безопасные сделки выключены, их счётчики не показываем:
    // подсистемы в продукте нет, а «Споры N» звали бы оператора в тупик.
    const safeDealsEnabled = await isSafeDealsEnabled();
    const zero = { rows: [{ count: 0, total: 0 }] };
    const disputes = safeDealsEnabled
      ? await pool.query(
          `SELECT COUNT(*)::int AS count FROM orders
           WHERE status IN ('disputed', 'refunded')`
        )
      : zero;
    const totalUsers = await pool.query(
      `SELECT COUNT(*)::int AS count FROM profiles WHERE role = 'user'`
    );
    const totalOrders = safeDealsEnabled
      ? await pool.query(`SELECT COUNT(*)::int AS count FROM orders`)
      : zero;
    const revenue = safeDealsEnabled
      ? await pool.query(
          `SELECT COALESCE(SUM(price), 0)::numeric AS total FROM orders WHERE status = 'completed'`
        )
      : zero;

     // Recent tickets (last 30 days)
    const recentTickets = await pool.query(
      `SELECT COUNT(*)::int AS count FROM conversations
       WHERE is_support = true AND created_at > now() - interval '30 days'`
    );
    const totalTickets = await pool.query(
      `SELECT COUNT(*)::int AS count FROM conversations WHERE is_support = true`
    );
    const todayTickets = await pool.query(
      `SELECT COUNT(*)::int AS count FROM conversations
       WHERE is_support = true AND created_at::date = now()::date`
    );

    // Revenue this month
    const monthRevenue = safeDealsEnabled
      ? await pool.query(
          `SELECT COALESCE(SUM(price), 0)::numeric AS total FROM orders
           WHERE status = 'completed' AND created_at > date_trunc('month', now())`
        )
      : zero;

    res.json({
      openTickets: openTickets.rows[0].count,
      myTickets: myTickets.rows[0].count,
      disputes: disputes.rows[0].count,
      totalUsers: totalUsers.rows[0].count,
      totalOrders: totalOrders.rows[0].count,
      totalRevenue: Number(revenue.rows[0].total),
      monthRevenue: Number(monthRevenue.rows[0].total),
      recentTickets: recentTickets.rows[0].count,
      totalTickets: totalTickets.rows[0].count,
      todayTickets: todayTickets.rows[0].count,
    });
  })
);

// ---------------------------------------------------------------------------
// GET /api/operator/operators — list all operators (for assignment dropdown)
// ---------------------------------------------------------------------------
router.get(
  '/operators',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, name, email FROM profiles WHERE role IN ('admin', 'operator', 'senior_operator') ORDER BY name`
    );
    res.json({ operators: rows });
  })
);

// ---------------------------------------------------------------------------
// Quick messages (canned responses)
// ---------------------------------------------------------------------------

// GET /api/operator/quick-messages
router.get(
  '/quick-messages',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, title, text, sort_order, is_active FROM quick_messages ORDER BY sort_order, title`
    );
    res.json({ quickMessages: rows });
  })
);

// POST /api/operator/quick-messages
router.post(
  '/quick-messages',
  asyncHandler(async (req, res) => {
    const { title, text, sort_order } = req.body || {};
    if (!title || !text) return res.status(400).json({ error: 'title и text обязательны' });
    const { rows } = await pool.query(
      `INSERT INTO quick_messages (title, text, sort_order) VALUES ($1, $2, $3) RETURNING *`,
      [title, text, sort_order || 0]
    );
    res.json({ quickMessage: rows[0] });
  })
);

// PATCH /api/operator/quick-messages/:id
router.patch(
  '/quick-messages/:id',
  asyncHandler(async (req, res) => {
    const { title, text, sort_order, is_active } = req.body || {};
    const sets = [];
    const vals = [];
    let idx = 1;
    if (title !== undefined) { sets.push(`title = $${idx++}`); vals.push(title); }
    if (text !== undefined) { sets.push(`text = $${idx++}`); vals.push(text); }
    if (sort_order !== undefined) { sets.push(`sort_order = $${idx++}`); vals.push(sort_order); }
    if (is_active !== undefined) { sets.push(`is_active = $${idx++}`); vals.push(is_active); }
    if (sets.length === 0) return res.status(400).json({ error: 'Нет данных для обновления' });
    vals.push(req.params.id);
    const { rows } = await pool.query(
      `UPDATE quick_messages SET ${sets.join(', ')} WHERE id = $${idx} RETURNING *`, vals
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Не найдено' });
    res.json({ quickMessage: rows[0] });
  })
);

// DELETE /api/operator/quick-messages/:id
router.delete(
  '/quick-messages/:id',
  asyncHandler(async (req, res) => {
    await pool.query(`DELETE FROM quick_messages WHERE id = $1`, [req.params.id]);
    res.json({ ok: true });
  })
);

// ---------------------------------------------------------------------------
// POST /api/operator/users/:id/ban — ban / unban a user
// ---------------------------------------------------------------------------
router.post(
  '/users/:id/ban',
  asyncHandler(async (req, res) => {
    const { blocked, reason } = req.body || {};
    if (typeof blocked !== 'boolean') {
      return res.status(400).json({ error: 'blocked (boolean) обязателен' });
    }
    if (req.params.id === req.user.id) {
      return res.status(400).json({ error: 'Нельзя заблокировать самого себя' });
    }
    // Staff accounts (admin/operator) can only be blocked by an admin —
    // otherwise an operator could ban other admins (privilege escalation).
    const target = await pool.query(
      `SELECT role FROM profiles WHERE id = $1`,
      [req.params.id]
    );
    if (target.rows.length === 0) {
      return res.status(404).json({ error: 'Пользователь не найден' });
    }
    if (['admin', 'operator', 'senior_operator'].includes(target.rows[0].role) && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Блокировать сотрудников может только администратор' });
    }
    const { rows } = await pool.query(
      `UPDATE profiles
       SET is_blocked = $1,
           blocked_at = CASE WHEN $1 THEN now() ELSE NULL END,
           blocked_by = CASE WHEN $1 THEN $2::uuid ELSE NULL END,
           blocked_reason = CASE WHEN $1 THEN COALESCE($3, '') ELSE '' END
       WHERE id = $4
       RETURNING id, name, email, is_blocked, blocked_at, blocked_by, blocked_reason`,
      [blocked, req.user.id, reason || '', req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Пользователь не найден' });

    const user = rows[0];

    // Revoke all sessions if banning
    if (blocked) {
      await pool.query(
        `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
        [req.params.id]
      );
      // Notify the user
      await createNotification({
        userId: req.params.id,
        type: 'system',
        title: 'Аккаунт заблокирован',
        message: `Причина: ${reason || 'не указана'}. Обратитесь в поддержку.`,
        link: '/',
      });
    } else {
      await createNotification({
        userId: req.params.id,
        type: 'system',
        title: 'Аккаунт разблокирован',
        message: 'Ваш аккаунт был разблокирован.',
        link: '/',
      });
    }

    // Revoked sessions are only checked on a new handshake: close live sockets
    // too, otherwise the user keeps receiving private data over the old one.
    disconnectUser(req.params.id);

    await logStaffAction({
      actor: req.user,
      action: blocked ? 'user.block' : 'user.unblock',
      entityType: 'user',
      entityId: req.params.id,
      details: { reason: reason || '', target_role: target.rows[0].role },
      ip: clientIp(req),
    });

    res.json({ user, message: blocked ? 'Пользователь заблокирован' : 'Пользователь разблокирован' });
  })
);

// ---------------------------------------------------------------------------
// GET /api/operator/users/:id/listings — user's listings
// ---------------------------------------------------------------------------
router.get(
  '/users/:id/listings',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, title, slug, price, status, type, city, views_count, created_at, updated_at
       FROM listings WHERE user_id = $1
       ORDER BY created_at DESC LIMIT 50`,
      [req.params.id]
    );
    res.json({ listings: rows });
  })
);

// ---------------------------------------------------------------------------
// GET /api/operator/users/:id/reviews — user's reviews (as reviewer or target)
// ---------------------------------------------------------------------------
router.get(
  '/users/:id/reviews',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT r.*, p.name AS reviewer_name
       FROM reviews r
       LEFT JOIN profiles p ON p.id = r.reviewer_id
       WHERE r.reviewer_id = $1 OR r.target_user_id = $1
       ORDER BY r.created_at DESC LIMIT 50`,
      [req.params.id]
    );
    res.json({ reviews: rows });
  })
);

// ---------------------------------------------------------------------------
// DELETE /api/operator/listings/:id — soft-block a listing
// ---------------------------------------------------------------------------
router.delete(
  '/listings/:id',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `UPDATE listings SET status = 'blocked' WHERE id = $1 RETURNING id, title, status, user_id`,
      [req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Объявление не найдено' });
    // Notify listing owner
    if (rows[0].user_id) {
      await createNotification({
        userId: rows[0].user_id, type: 'system',
        title: 'Объявление заблокировано',
        message: `Объявление "${rows[0].title}" заблокировано модератором.`,
        link: '/',
      });
    }
    res.json({ listing: rows[0], message: 'Объявление заблокировано' });
  })
);

// ---------------------------------------------------------------------------
// DELETE /api/operator/reviews/:id — hide a review
// ---------------------------------------------------------------------------
router.delete(
  '/reviews/:id',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `UPDATE reviews SET status = 'hidden' WHERE id = $1 RETURNING id, title, status`,
      [req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Отзыв не найден' });
    res.json({ review: rows[0], message: 'Отзыв скрыт' });
  })
);

// ---------------------------------------------------------------------------
// GET /api/operator/complaints — list all complaints
// ---------------------------------------------------------------------------
router.get(
  '/complaints',
  asyncHandler(async (req, res) => {
    const status = req.query.status || '';
    const params = [];
    let where = '';
    if (status && status !== 'all') {
      params.push(status);
      where = `WHERE c.status = $1`;
    }
    const { rows } = await pool.query(
      `SELECT c.*,
              p.name AS reporter_name, p.email AS reporter_email,
              t.email AS target_email,
              CASE c.target_type
                WHEN 'user' THEN t.name
                WHEN 'listing' THEN l.title
                WHEN 'store' THEN comp.name
                WHEN 'message' THEN LEFT(m.body, 120)
                WHEN 'story' THEN COALESCE(NULLIF(cs.caption, ''), NULLIF(us.caption, ''), 'Сторис')
                WHEN 'review' THEN COALESCE(NULLIF(r.title, ''), NULLIF(LEFT(r.comment, 120), ''), 'Отзыв')
                WHEN 'story_reply' THEN COALESCE(NULLIF(LEFT(sr.message, 120), ''), 'Комментарий')
                WHEN 'auction' THEN al.title
                WHEN 'conversation' THEN conv.subject
                ELSE t.name
              END AS target_name,
              l.title AS target_listing_title,
              LEFT(r.comment, 200) AS target_review_text,
              LEFT(sr.message, 200) AS target_reply_text,
              sra.name AS target_reply_author
       FROM complaints c
       LEFT JOIN profiles p ON p.id = c.reporter_id
       LEFT JOIN profiles t ON t.id = c.target_user_id
       LEFT JOIN listings l ON l.id = COALESCE(c.target_listing_id, c.listing_id)
       LEFT JOIN companies comp ON comp.id = c.store_id
       LEFT JOIN messages m ON m.id = c.message_id
       LEFT JOIN company_stories cs ON cs.id = c.story_id
       LEFT JOIN user_stories us ON us.id = c.story_id
       LEFT JOIN reviews r ON r.id = c.review_id
       LEFT JOIN story_replies sr ON sr.id = c.story_reply_id
       LEFT JOIN profiles sra ON sra.id = sr.user_id
       LEFT JOIN auctions a ON a.id = c.auction_id
       LEFT JOIN listings al ON al.id = a.ad_id
       LEFT JOIN conversations conv ON conv.id = c.conversation_id
       ${where}
       ORDER BY c.created_at DESC LIMIT 100`,
      params
    );
    res.json({ complaints: rows });
  })
);

// ---------------------------------------------------------------------------
// Модерация по жалобе: общая логика для оператора (/operator) и админа
// (/admin). Старые действия НЕ удаляем — UI оператора шлёт action из списка.
// ---------------------------------------------------------------------------
export const COMPLAINT_ACTIONS = [
  'dismiss', 'warn', 'ban', 'block_listing', 'block_review',
  'delete_listing', 'block_store', 'delete_message', 'hide_story', 'hide_review',
  'delete_reply',
];

function complaintTarget(complaint) {
  switch (complaint.target_type) {
    case 'user': return { type: 'user', id: complaint.target_user_id };
    case 'listing':
    case 'product': return { type: 'listing', id: complaint.listing_id || complaint.target_listing_id };
    case 'store': return { type: 'store', id: complaint.store_id };
    case 'message': return { type: 'message', id: complaint.message_id };
    case 'story': return { type: 'story', id: complaint.story_id };
    case 'review': return { type: 'review', id: complaint.review_id };
    case 'auction': return { type: 'auction', id: complaint.auction_id };
    case 'conversation': return { type: 'conversation', id: complaint.conversation_id };
    case 'story_reply': return { type: 'story_reply', id: complaint.story_reply_id || complaint.target_id };
    default: return { type: complaint.target_type, id: null };
  }
}

/**
 * Применяет действие модерации к цели жалобы и помечает жалобу resolved.
 * Возвращает action/target в ответе и пишет их в лог. Уведомления автору цели
 * отправляются после коммита (fail-soft: сбой пуша не откатывает модерацию).
 */
export async function resolveComplaintAction({ complaintId, action, moderatorComment = '', user }) {
  const rawAction = String(action || '');
  // Веб-панель оператора шлёт 'block' для бана — это алиас старого 'ban'.
  const normalizedAction = rawAction === 'block' ? 'ban' : rawAction;
  if (!COMPLAINT_ACTIONS.includes(normalizedAction)) {
    throw badRequest(`action: ${COMPLAINT_ACTIONS.join(' / ')}`);
  }
  const comment = moderatorComment ? String(moderatorComment).trim() : '';

  const client = await pool.connect();
  let complaint, target;
  let effect = null;
  let autoBlockedUserId = null;
  const notifications = [];
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT * FROM complaints WHERE id = $1 FOR UPDATE`, [complaintId]
    );
    if (!rows.length) throw notFound('Жалоба не найдена');
    complaint = rows[0];
    if (complaint.status !== 'open') throw badRequest('Жалоба уже обработана');
    target = complaintTarget(complaint);

    // Бан через жалобу подчиняется тому же правилу, что и прямой бан
    // (/users/:id/ban): сотрудника (admin/operator) может заблокировать только
    // администратор. Без этой проверки оператор блокировал админа в обход
    // защиты прямого эндпоинта (повышение привилегий / DoS сотрудника).
    if (normalizedAction === 'ban' && complaint.target_user_id && user.role !== 'admin') {
      const t = await client.query(
        `SELECT role FROM profiles WHERE id = $1`, [complaint.target_user_id]
      );
      if (t.rows.length && ['admin', 'operator', 'senior_operator'].includes(t.rows[0].role)) {
        throw forbidden('Блокировать сотрудников может только администратор');
      }
    }

    if (normalizedAction === 'ban') {
      if (!complaint.target_user_id) throw badRequest('У жалобы нет пользователя для блокировки');
      await client.query(
        `UPDATE profiles SET is_blocked = true, blocked_at = now(), blocked_by = $1, blocked_reason = $2
          WHERE id = $3`,
        [user.id, comment || 'Нарушение правил (жалоба)', complaint.target_user_id]
      );
      await client.query(
        `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
        [complaint.target_user_id]
      );
      effect = { user_id: complaint.target_user_id, is_blocked: true };
      notifications.push({
        userId: complaint.target_user_id, type: 'system',
        title: 'Аккаунт заблокирован',
        message: `Причина: ${comment || 'Нарушение правил'}.`,
        link: '/',
      });
    } else if (normalizedAction === 'warn') {
      effect = { warned_user_id: complaint.target_user_id || null };
      if (complaint.target_user_id) {
        notifications.push({
          userId: complaint.target_user_id, type: 'system',
          title: 'Предупреждение',
          message: comment || 'Ваше поведение нарушает правила площадки.',
          link: '/',
        });
      }
    } else if (normalizedAction === 'block_listing' || normalizedAction === 'delete_listing') {
      const listingId = target.id;
      if (!listingId) throw badRequest('У жалобы нет объявления');
      const u = await client.query(
        `UPDATE listings SET status = 'blocked' WHERE id = $1
          RETURNING id, title, status, user_id`,
        [listingId]
      );
      if (!u.rows.length) throw notFound('Объявление не найдено');
      effect = { listing: u.rows[0] };
      if (u.rows[0].user_id) {
        notifications.push({
          userId: u.rows[0].user_id, type: 'system',
          title: 'Объявление заблокировано',
          message: `Объявление "${u.rows[0].title}" заблокировано модератором.`,
          link: '/',
        });
      }
    } else if (normalizedAction === 'block_review' || normalizedAction === 'hide_review') {
      // block_review исторически использовал listing_id как id отзыва.
      const reviewId = complaint.review_id || target.id ||
        (normalizedAction === 'block_review' ? complaint.listing_id : null);
      if (!reviewId) throw badRequest('У жалобы нет отзыва');
      const u = await client.query(
        `UPDATE reviews SET status = 'hidden', moderated_at = now(), moderated_by = $2,
                moderation_reason = $3
          WHERE id = $1 RETURNING id, status, reviewer_id, target_user_id`,
        [reviewId, user.id, comment]
      );
      if (!u.rows.length) throw notFound('Отзыв не найден');
      effect = { review: u.rows[0] };
      if (u.rows[0].reviewer_id) {
        notifications.push({
          userId: u.rows[0].reviewer_id, type: 'system',
          title: 'Отзыв скрыт модератором',
          message: comment || 'Ваш отзыв был скрыт по результатам проверки жалобы.',
          link: '/',
        });
      }
    } else if (normalizedAction === 'block_store') {
      const storeId = complaint.store_id || target.id;
      if (!storeId) throw badRequest('У жалобы нет магазина');
      const u = await client.query(
        `UPDATE companies SET is_active = false, blocked_reason = $2, updated_at = now()
          WHERE id = $1 RETURNING id, name, user_id, is_active, blocked_reason`,
        [storeId, comment || 'Нарушение правил (жалоба)']
      );
      if (!u.rows.length) throw notFound('Магазин не найден');
      effect = { store: u.rows[0] };
      if (u.rows[0].user_id) {
        notifications.push({
          userId: u.rows[0].user_id, type: 'system',
          title: 'Магазин заблокирован',
          message: `Магазин "${u.rows[0].name}" заблокирован модератором. Причина: ${comment || 'не указана'}.`,
          link: '/',
        });
      }
    } else if (normalizedAction === 'delete_message') {
      const messageId = complaint.message_id || target.id;
      if (!messageId) throw badRequest('У жалобы нет сообщения');
      // У сообщений нет статуса 'deleted' — безопасное физическое удаление
      // конкретной строки (вложения удаляются каскадом), без массовых DELETE.
      const d = await client.query(
        `DELETE FROM messages WHERE id = $1 RETURNING id, sender_id, conversation_id`,
        [messageId]
      );
      if (!d.rows.length) throw notFound('Сообщение не найдено');
      effect = { message: d.rows[0] };
      if (d.rows[0].sender_id) {
        notifications.push({
          userId: d.rows[0].sender_id, type: 'system',
          title: 'Сообщение удалено модератором',
          message: comment || 'Ваше сообщение было удалено по результатам проверки жалобы.',
          link: d.rows[0].conversation_id ? `/messages/${d.rows[0].conversation_id}` : '/',
        });
      }
    } else if (normalizedAction === 'delete_reply') {
      const replyId = complaint.story_reply_id || target.id;
      if (!replyId) throw badRequest('У жалобы нет комментария');
      // Комментарий шопса удаляется физически; ответы в ветке уходят
      // каскадом (FK parent_id ON DELETE CASCADE). Заодно считаем, сколько
      // всего удалено, чтобы вернуть это в effect.
      const children = await client.query(
        `SELECT count(*)::int AS cnt FROM story_replies WHERE parent_id = $1`,
        [replyId]
      );
      const d = await client.query(
        `DELETE FROM story_replies
          WHERE id = $1
          RETURNING id, user_id, parent_id,
                    COALESCE(company_story_id, user_story_id) AS story_id`,
        [replyId]
      );
      if (!d.rows.length) throw notFound('Комментарий не найден');
      effect = {
        story_reply: { ...d.rows[0], deleted_children: children.rows[0]?.cnt ?? 0 },
      };
      if (d.rows[0].user_id) {
        notifications.push({
          userId: d.rows[0].user_id, type: 'system',
          title: 'Комментарий удалён модератором',
          message: comment || 'Ваш комментарий был удалён по результатам проверки жалобы.',
          link: d.rows[0].story_id ? `/shops?story=${d.rows[0].story_id}` : '/',
        });
      }
    } else if (normalizedAction === 'hide_story') {
      const storyId = complaint.story_id || target.id;
      if (!storyId) throw badRequest('У жалобы нет сторис');
      const found = await client.query(
        `SELECT 'company' AS kind, company_id, author_id, NULL::uuid AS user_id
           FROM company_stories WHERE id = $1
         UNION ALL
         SELECT 'user' AS kind, NULL::uuid AS company_id, NULL::uuid AS author_id, user_id
           FROM user_stories WHERE id = $1`,
        [storyId]
      );
      if (!found.rows.length) throw notFound('Сторис не найдена');
      const story = found.rows[0];
      if (story.kind === 'company') {
        await client.query(
          `UPDATE company_stories SET is_active = false WHERE id = $1`, [storyId]
        );
      } else {
        await client.query(
          `UPDATE user_stories SET is_active = false WHERE id = $1`, [storyId]
        );
      }
      let authorId = story.user_id || story.author_id;
      if (!authorId && story.company_id) {
        const c = await client.query(
          `SELECT user_id FROM companies WHERE id = $1`, [story.company_id]
        );
        authorId = c.rows[0]?.user_id ?? null;
      }
      effect = { story: { id: storyId, kind: story.kind, is_active: false, user_id: authorId } };
      if (authorId) {
        notifications.push({
          userId: authorId, type: 'system',
          title: 'Сторис скрыта модератором',
          message: comment || 'Ваша сторис была скрыта по результатам проверки жалобы.',
          link: '/',
        });
      }
    }

    // --- Страйки: наказание по жалобе засчитывается нарушителю. -----------
    // Бан уже терминален и сам блокирует аккаунт; предупреждение (warn) и
    // отклонение (dismiss) страйк не дают. При лимите страйков аккаунт
    // блокируется автоматически вместе с объявлениями и магазинами.
    if (!['dismiss', 'warn', 'ban'].includes(normalizedAction)) {
      const offenderId =
        effect?.listing?.user_id
        || effect?.store?.user_id
        || effect?.review?.reviewer_id
        || effect?.message?.sender_id
        || effect?.story?.user_id
        || effect?.story_reply?.user_id
        || null;
      if (offenderId) {
        const strike = await applyStrike(client, {
          userId: offenderId,
          moderatorId: user.id,
          reason: comment || normalizedAction,
        });
        if (strike.blocked) {
          autoBlockedUserId = offenderId;
          notifications.push({
            userId: offenderId,
            type: 'system',
            title: 'Аккаунт заблокирован',
            message: `Накоплено ${strike.strikes} подтверждённые жалобы. Объявления и магазины скрыты.`,
            link: '/',
          });
        }
      }
    }

    const updated = await client.query(
      `UPDATE complaints
          SET status = 'resolved', resolved_at = now(), resolved_by = $1,
              moderator_comment = $2, moderation_action = $3
        WHERE id = $4 RETURNING *`,
      [user.id, comment || complaint.moderator_comment || '', normalizedAction, complaintId]
    );
    await client.query('COMMIT');
    complaint = updated.rows[0] || { ...complaint, status: 'resolved' };
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw e;
  } finally {
    client.release();
  }

  if (normalizedAction === 'ban' && complaint.target_user_id) {
    disconnectUser(complaint.target_user_id);
  }
  if (autoBlockedUserId) {
    // Сокеты держат старое состояние аккаунта — рвём их после коммита.
    disconnectUser(autoBlockedUserId);
  }
  for (const notification of notifications) {
    try {
      await createNotification(notification);
    } catch (e) {
      console.error('[complaints] target notification:', e.message);
    }
  }
  // action и цель фиксируются в логе и в ответе (ушли в moderation_action).
  console.log(
    `[complaints] resolved id=${complaintId} action=${normalizedAction} ` +
    `target_type=${target.type} target_id=${target.id || 'null'} moderator=${user.id}`
  );

  return {
    message: 'Жалоба обработана',
    action: normalizedAction,
    target,
    effect,
    complaint,
  };
}

// ---------------------------------------------------------------------------
// POST /api/operator/complaints/:id/resolve — resolve a complaint
// ---------------------------------------------------------------------------
router.post(
  '/complaints/:id/resolve',
  asyncHandler(async (req, res) => {
    const { action, moderator_comment } = req.body || {};
    const result = await resolveComplaintAction({
      complaintId: req.params.id,
      action,
      moderatorComment: moderator_comment,
      user: req.user,
    });
    res.json(result);
  })
);

// ---------------------------------------------------------------------------
// POST /api/operator/support/:id/assign — assign ticket to self
// ---------------------------------------------------------------------------
router.post(
  '/support/:id/assign',
  asyncHandler(async (req, res) => {
    const { conv } = await canAccessSupport(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Тикет не найден' });
    // An operator can take an unassigned ticket, but must not steal one that
    // is already being handled by a colleague.
    if (conv.assigned_operator_id && !canManageTicket(conv, req.user)) {
      return res.status(403).json({ error: 'Тикет закреплён за другим оператором' });
    }

    const { rows } = await pool.query(
      `UPDATE conversations
       SET assigned_operator_id = $1, ticket_status = 'answered'
       WHERE id = $2
       RETURNING *`,
      [req.user.id, req.params.id]
    );

    res.json({ conversation: rows[0], message: 'Тикет назначен на вас' });
  })
);

// ---------------------------------------------------------------------------
// POST /api/operator/support/:id/close — close a ticket
// ---------------------------------------------------------------------------
router.post(
  '/support/:id/close',
  asyncHandler(async (req, res) => {
    const { conv } = await canAccessSupport(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Тикет не найден' });
    if (!canManageTicket(conv, req.user)) {
      return res.status(403).json({ error: 'Тикет закреплён за другим оператором' });
    }

    const { rows } = await pool.query(
      `UPDATE conversations
       SET ticket_status = 'closed'
       WHERE id = $1
       RETURNING *`,
      [req.params.id]
    );

    await createNotification({
      userId: conv.buyer_id, type: 'support',
      title: 'Тикет закрыт',
      message: 'Ваш тикет поддержки был закрыт.',
      link: `/messages/${conv.id}`,
    });

    res.json({ conversation: rows[0], message: 'Тикет закрыт' });
  })
);

// ---------------------------------------------------------------------------
// GET /api/operator/review-complaints — list review complaints
// ---------------------------------------------------------------------------
router.get(
  '/review-complaints',
  asyncHandler(async (req, res) => {
    const status = req.query.status || '';
    const params = [];
    let where = '';
    if (status && status !== 'all') {
      params.push(status);
      where = `WHERE rc.status = $1`;
    }
    const { rows } = await pool.query(
      `SELECT rc.*,
              p.name AS reporter_name, p.email AS reporter_email,
              r.comment AS review_comment, r.rating AS review_rating,
              rt.name AS target_name
       FROM review_complaints rc
       LEFT JOIN profiles p ON p.id = rc.reporter_id
       LEFT JOIN reviews r ON r.id = rc.review_id
       LEFT JOIN profiles rt ON rt.id = r.target_user_id
       ${where}
       ORDER BY rc.created_at DESC LIMIT 100`,
      params
    );
    res.json({ complaints: rows });
  })
);

// ---------------------------------------------------------------------------
// POST /api/operator/review-complaints/:id/resolve — resolve a review complaint
// ---------------------------------------------------------------------------
router.post(
  '/review-complaints/:id/resolve',
  asyncHandler(async (req, res) => {
    const { decision } = req.body || {};
    if (!['keep', 'hide', 'delete'].includes(decision)) {
      return res.status(400).json({ error: 'decision: keep / hide / delete' });
    }
    const { rows } = await pool.query(
      `SELECT * FROM review_complaints WHERE id = $1`, [req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Не найдено' });
    const rc = rows[0];

    const statusMap = { keep: 'dismissed', hide: 'hidden', delete: 'deleted' };
    await pool.query(
      `UPDATE review_complaints SET status = $1, resolved_at = now(), resolved_by = $2 WHERE id = $3`,
      [statusMap[decision], req.user.id, req.params.id]
    );

    if (decision === 'hide') {
      await pool.query(`UPDATE reviews SET status = 'hidden' WHERE id = $1`, [rc.review_id]);
    } else if (decision === 'delete') {
      await pool.query(`UPDATE reviews SET status = 'deleted' WHERE id = $1`, [rc.review_id]);
    }

    res.json({ message: 'Жалоба обработана' });
  })
);

export default router;
