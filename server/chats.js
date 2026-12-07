import express from 'express';
import pool from '../db.js';
import { auth, adminOnly, asyncHandler } from '../auth.js';
import { upload } from '../middleware.js';
import { createNotification, sendAdminNotifications } from '../notifications.js';

const router = express.Router();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// A user is a participant if they are buyer, seller, or the conversation is a
// support ticket that belongs to them (buyer_id). Admins may access support
// tickets as well.
async function canAccess(conversationId, user) {
  const { rows } = await pool.query(`SELECT * FROM conversations WHERE id = $1`, [conversationId]);
  const conv = rows[0];
  if (!conv) return { conv: null, allowed: false, isAdmin: false };

  const isAdmin = user.role === 'admin';
  if (isAdmin && conv.is_support) return { conv, allowed: true, isAdmin };

  const participant = conv.buyer_id === user.id || conv.seller_id === user.id;
  return { conv, allowed: participant, isAdmin };
}

// Fetch attachments for a message (or all messages in a conversation).
async function attachmentsForMessages(messageIds) {
  if (!messageIds || messageIds.length === 0) return {};
  const { rows } = await pool.query(
    `SELECT id, message_id, file_path, file_name, mime_type, size, created_at
     FROM attachments WHERE message_id = ANY($1::uuid[])`,
    [messageIds]
  );
  const map = {};
  for (const a of rows) {
    if (!map[a.message_id]) map[a.message_id] = [];
    map[a.message_id].push(a);
  }
  return map;
}

// Enrich a conversation row with last_message / unread_count / other party.
// `currentUserId` is used to compute unread and the "other" participant.
async function decorateConversation(c, currentUserId, isAdmin) {
  const conv = { ...c };

  // last message
  const lm = await pool.query(
    `SELECT body, created_at, sender_id, sender_type FROM messages
     WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [c.id]
  );
  conv.last_message = lm.rows[0]?.body ?? null;
  conv.last_message_at = lm.rows[0]?.created_at ?? null;
  conv.last_message_sender_id = lm.rows[0]?.sender_id ?? null;
  conv.last_message_sender_type = lm.rows[0]?.sender_type ?? null;

  // unread count for this user (messages not from them that are unread)
  const ur = await pool.query(
    `SELECT COUNT(*)::int AS count FROM messages
     WHERE conversation_id = $1 AND sender_id != $2
       AND (sender_type != 'admin' OR $3 = true)  -- admins: don't count admin msgs as unread for them
       AND read_at IS NULL`,
    [c.id, currentUserId, isAdmin]
  );
  conv.unread_count = ur.rows[0]?.count ?? 0;

  // other participant
  if (conv.is_support) {
    // Support ticket: other party is the user (buyer) for admins, or the
    // "support" for users.
    const otherId = isAdmin ? conv.buyer_id : conv.seller_id;
    if (otherId) {
      const p = await pool.query(
        `SELECT id, name, email, business_name, role FROM profiles WHERE id = $1`,
        [otherId]
      );
      conv.other_participant = p.rows[0] ?? null;
      if (conv.other_participant) {
        conv.other_participant.name = conv.other_participant.name || 'Поддержка';
      }
    } else {
      conv.other_participant = { id: null, name: 'Поддержка', email: '', business_name: '', role: 'admin' };
    }
  } else {
    const otherId = conv.buyer_id === currentUserId ? conv.seller_id : conv.buyer_id;
    if (otherId) {
      const p = await pool.query(
        `SELECT id, name, email, business_name, role FROM profiles WHERE id = $1`,
        [otherId]
      );
      conv.other_participant = p.rows[0] ?? null;
    }
  }

  // auction info (аукцион) — статус сделки для кнопок в чате
  if (conv.auction_id) {
    try {
      const au = await pool.query(
        `SELECT a.id, a.status, a.deal_status, a.current_price, a.winner_id,
                a.ship_deadline, a.confirm_deadline,
                l.user_id AS seller_id, l.currency, l.slug, l.title
         FROM auctions a
         JOIN listings l ON l.id = a.ad_id
         WHERE a.id = $1`,
        [conv.auction_id]
      );
      const row = au.rows[0] ?? null;
      conv.auction = row
        ? {
            id: row.id,
            status: row.status,
            deal_status: row.deal_status,
            current_price: Number(row.current_price),
            winner_id: row.winner_id,
            seller_id: row.seller_id,
            currency: row.currency || 'RUB',
            ship_deadline: row.ship_deadline,
            confirm_deadline: row.confirm_deadline,
            slug: row.slug,
            title: row.title,
            viewer_is_seller: currentUserId === row.seller_id,
            viewer_is_winner: currentUserId === row.winner_id,
          }
        : null;
    } catch {
      conv.auction = null;
    }
  }

  // listing info (объявление) — фото, цена, ссылка, иконка категории
  if (conv.listing_id) {
    const l = await pool.query(
      `SELECT l.id, l.title, l.slug, l.price, l.currency, l.images,
              c.id AS category_id, c.name AS category_name, c.icon AS category_icon
       FROM listings l
       LEFT JOIN categories c ON c.id = l.category_id
       WHERE l.id = $1`,
      [conv.listing_id]
    );
    const row = l.rows[0] ?? null;
    conv.listing = row
      ? {
          id: row.id,
          title: row.title,
          slug: row.slug,
          price: row.price,
          currency: row.currency || 'RUB',
          images: Array.isArray(row.images) ? row.images : [],
          category_id: row.category_id ?? null,
          category_name: row.category_name ?? '',
          category_icon: row.category_icon ?? '',
        }
      : null;
  }

  return conv;
}

// ---------------------------------------------------------------------------
// GET /api/conversations — list conversations for the current user
// ---------------------------------------------------------------------------
router.get(
  '/',
  auth,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT * FROM conversations
       WHERE buyer_id = $1 OR seller_id = $1
       ORDER BY created_at DESC`,
      [req.user.id]
    );

    const isAdmin = req.user.role === 'admin';
    const decorated = [];
    for (const c of rows) {
      decorated.push(await decorateConversation(c, req.user.id, isAdmin));
    }
    res.json({ conversations: decorated });
  })
);

// ---------------------------------------------------------------------------
// POST /api/conversations — start a personal (listing) conversation
// Keeps backward compatibility: { listing_id, seller_id }.
// ---------------------------------------------------------------------------
router.post(
  '/',
  auth,
  asyncHandler(async (req, res) => {
    const { listing_id, seller_id } = req.body || {};
    if (!listing_id || !seller_id) {
      return res.status(400).json({ error: 'listing_id и seller_id обязательны' });
    }
    if (seller_id === req.user.id) {
      return res.status(400).json({ error: 'Нельзя создать чат с самим собой' });
    }

    const { rows } = await pool.query(
      `INSERT INTO conversations (listing_id, buyer_id, seller_id, conversation_type)
       VALUES ($1, $2, $3, 'personal')
       ON CONFLICT (listing_id, buyer_id) DO UPDATE SET listing_id = EXCLUDED.listing_id
       RETURNING *`,
      [listing_id, req.user.id, seller_id]
    );
    const conv = await decorateConversation(rows[0], req.user.id, false);
    res.status(201).json({ conversation: conv });
  })
);

// ---------------------------------------------------------------------------
// POST /api/conversations/support — create a support ticket (auth)
// body: { subject, body, attachment? }
// ---------------------------------------------------------------------------
router.post(
  '/support',
  auth,
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const subject = ((req.body || {}).subject || '').trim();
    const body = ((req.body || {}).body || '').trim();
    if (!subject || !body) {
      return res.status(400).json({ error: 'Укажите тему и текст обращения' });
    }

    // The user is the buyer; support tickets have no seller.
    const { rows } = await pool.query(
      `INSERT INTO conversations (buyer_id, seller_id, conversation_type, is_support, subject, ticket_status)
       VALUES ($1, NULL, 'support', true, $2, 'open')
       RETURNING *`,
      [req.user.id, subject]
    );
    const conv = rows[0];

    // First message from the user
    const m = await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, sender_type, body)
       VALUES ($1, $2, 'user', $3) RETURNING *`,
      [conv.id, req.user.id, body]
    );

    // Attach file if present (multipart file field "file")
    if (req.file) {
      const url = `/uploads/${req.file.filename}`;
      await pool.query(
        `INSERT INTO attachments (message_id, file_path, file_name, mime_type, size)
         VALUES ($1, $2, $3, $4, $5)`,
        [m.rows[0].id, url, req.file.originalname, req.file.mimetype, req.file.size]
      );
    }

    // Notify all admins about the new ticket
    await sendAdminNotifications({
      type: 'support',
      title: `Новое обращение: ${subject}`,
      message: body,
      link: `/admin?tab=support&id=${conv.id}`,
    });

    const decorated = await decorateConversation(conv, req.user.id, false);
    res.status(201).json({ conversation: decorated, message: m.rows[0] });
  })
);

// ---------------------------------------------------------------------------
// GET /api/conversations/support (admin) — list support tickets
// ---------------------------------------------------------------------------
router.get(
  '/support',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    const status = req.query.status;
    const params = [];
    let where = 'WHERE is_support = true';
    if (status) {
      params.push(status);
      where += ` AND ticket_status = $${params.length}`;
    }
    const { rows } = await pool.query(
      `SELECT * FROM conversations ${where} ORDER BY created_at DESC`,
      params
    );
    const decorated = [];
    for (const c of rows) {
      decorated.push(await decorateConversation(c, null, true));
    }
    res.json({ conversations: decorated });
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/conversations/:id/status — admin updates ticket status
// ---------------------------------------------------------------------------
router.patch(
  '/:id/status',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    const status = (req.body || {}).ticket_status;
    if (!['open', 'answered', 'closed'].includes(status)) {
      return res.status(400).json({ error: 'Недопустимый статус' });
    }
    const { rows } = await pool.query(
      `UPDATE conversations SET ticket_status = $1 WHERE id = $2 AND is_support = true RETURNING *`,
      [status, req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Тикет не найден' });
    res.json({ conversation: rows[0] });
  })
);

// ---------------------------------------------------------------------------
// GET /api/conversations/:id — conversation details (incl. listing/ad info)
// ---------------------------------------------------------------------------
router.get(
  '/:id',
  auth,
  asyncHandler(async (req, res) => {
    const { conv, allowed, isAdmin } = await canAccess(req.params.id, req.user);
    if (!conv) return res.status(404).json({ error: 'Чат не найден' });
    if (!allowed) return res.status(403).json({ error: 'Нет доступа к чату' });

    const decorated = await decorateConversation(conv, req.user.id, isAdmin);

    // Full listing data for the chat header (photo, price, link, category)
    if (decorated.listing_id) {
      const l = await pool.query(
        `SELECT l.id, l.title, l.slug, l.description, l.price, l.currency, l.images,
                l.city, l.district, l.created_at,
                c.id AS category_id, c.name AS category_name, c.icon AS category_icon
         FROM listings l
         LEFT JOIN categories c ON c.id = l.category_id
         WHERE l.id = $1`,
        [decorated.listing_id]
      );
      const row = l.rows[0] ?? null;
      decorated.listing = row
        ? {
            id: row.id,
            title: row.title,
            slug: row.slug,
            description: row.description,
            price: row.price,
            currency: row.currency || 'RUB',
            images: Array.isArray(row.images) ? row.images : [],
            city: row.city,
            district: row.district,
            created_at: row.created_at,
            category_id: row.category_id ?? null,
            category_name: row.category_name ?? '',
            category_icon: row.category_icon ?? '',
          }
        : null;
    }

    res.json({ conversation: decorated });
  })
);

// ---------------------------------------------------------------------------
// GET /api/conversations/:id/messages — messages in a conversation
// ---------------------------------------------------------------------------
router.get(
  '/:id/messages',
  auth,
  asyncHandler(async (req, res) => {
    const { conv, allowed } = await canAccess(req.params.id, req.user);
    if (!conv) return res.status(404).json({ error: 'Чат не найден' });
    if (!allowed) return res.status(403).json({ error: 'Нет доступа к чату' });

    const { rows } = await pool.query(
      `SELECT m.*, p.name AS sender_name, p.business_name AS sender_business_name
       FROM messages m
       LEFT JOIN profiles p ON p.id = m.sender_id
       WHERE m.conversation_id = $1
       ORDER BY m.created_at ASC`,
      [req.params.id]
    );

    const attMap = await attachmentsForMessages(rows.map((m) => m.id));
    const messages = rows.map((m) => ({
      ...m,
      attachments: attMap[m.id] ?? [],
    }));

    res.json({ messages });
  })
);

// ---------------------------------------------------------------------------
// POST /api/conversations/:id/messages — send a message (text + optional file)
// multipart/form-data with fields: body, file (optional)
// ---------------------------------------------------------------------------
router.post(
  '/:id/messages',
  auth,
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const { conv, allowed, isAdmin } = await canAccess(req.params.id, req.user);
    if (!conv) return res.status(404).json({ error: 'Чат не найден' });
    if (!allowed) return res.status(403).json({ error: 'Нет доступа к чату' });

    const body = ((req.body || {}).body || '').trim();
    const file = req.file;

    if (!body && !file) {
      return res.status(400).json({ error: 'Сообщение пустое (нужен текст или файл)' });
    }

    const senderType = isAdmin ? 'admin' : 'user';

    const { rows } = await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, sender_type, body)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.params.id, req.user.id, senderType, body || '']
    );
    const message = rows[0];

    // Attach file if present
    let attachment = null;
    if (file) {
      const url = `/uploads/${file.filename}`;
      const att = await pool.query(
        `INSERT INTO attachments (message_id, file_path, file_name, mime_type, size)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [message.id, url, file.originalname, file.mimetype, file.size]
      );
      attachment = att.rows[0];
    }

    // --- Notifications ---
    if (conv.is_support) {
      if (isAdmin) {
        // Admin replied to a ticket → notify the user
        if (conv.buyer_id) {
          await createNotification({
            userId: conv.buyer_id,
            type: 'support',
            title: `Ответ поддержки: ${conv.subject || 'обращение'}`,
            message: body || (attachment ? 'Изображение' : ''),
            link: `/messages/${conv.id}`,
          });
        }
        // Mark ticket as answered
        if (conv.ticket_status === 'open') {
          await pool.query(
            `UPDATE conversations SET ticket_status = 'answered' WHERE id = $1`,
            [conv.id]
          );
        }
      } else {
        // User replied → notify admins
        await sendAdminNotifications({
          type: 'support',
          title: `Новое сообщение: ${conv.subject || 'обращение'}`,
          message: body || (attachment ? 'Изображение' : ''),
          link: `/admin?tab=support&id=${conv.id}`,
        });
        if (conv.ticket_status === 'closed') {
          await pool.query(
            `UPDATE conversations SET ticket_status = 'open' WHERE id = $1`,
            [conv.id]
          );
        }
      }
    } else {
      // Personal / order conversation: notify the other participant
      const recipientId = conv.buyer_id === req.user.id ? conv.seller_id : conv.buyer_id;
      if (recipientId) {
        await createNotification({
          userId: recipientId,
          type: 'message',
          title: 'Новое сообщение',
          message: body || (attachment ? 'Изображение' : ''),
          link: `/messages/${conv.id}`,
        });
      }
    }

    res.status(201).json({
      message: { ...message, attachments: attachment ? [attachment] : [] },
    });
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/conversations/:id/read — mark all incoming messages as read
// ---------------------------------------------------------------------------
router.patch(
  '/:id/read',
  auth,
  asyncHandler(async (req, res) => {
    const { conv, allowed } = await canAccess(req.params.id, req.user);
    if (!conv) return res.status(404).json({ error: 'Чат не найден' });
    if (!allowed) return res.status(403).json({ error: 'Нет доступа к чату' });

    await pool.query(
      `UPDATE messages SET read_at = now()
       WHERE conversation_id = $1 AND sender_id != $2
         AND (sender_type != 'admin' OR $3 = true)
         AND read_at IS NULL`,
      [req.params.id, req.user.id, req.user.role === 'admin']
    );

    // Also clear the corresponding notification (link matches this conversation)
    await pool.query(
      `UPDATE notifications SET read = true
       WHERE user_id = $1 AND link = $2 AND read = false`,
      [req.user.id, `/messages/${req.params.id}`]
    );

    res.json({ message: 'Сообщения помечены прочитанными' });
  })
);

export default router;