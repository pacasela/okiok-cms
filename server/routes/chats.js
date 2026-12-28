import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import rateLimit from 'express-rate-limit';
import pool from '../db.js';
import { auth, adminOnly, supportAgent, asyncHandler } from '../auth.js';
import { isUuid } from '../errors.js';
import { upload, sniffUploadedFile, uploadDir } from '../middleware.js';
import { createNotification, sendAdminNotifications, sendStaffNotifications } from '../notifications.js';

import { broadcastToRoom, sendToUser } from '../ws.js';
import { TICKET_STATUSES } from '../supportUtils.js';
import { privateFilePath, storePrivateFile } from '../lib/privateFiles.js';
import { maybeReplyWithBot } from '../aiBot.js';

const router = express.Router();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Only publicly visible listings may be used to start a personal chat.
const PUBLIC_LISTING_STATUSES = ['active', 'boosted'];

// Per-user limit on creating new dialogs (the global API limiter is per IP).
const createConversationLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `conversation-create:${req.user.id}`,
  message: { error: 'Слишком много новых диалогов. Попробуйте позже' },
});

// MIME for attachments is chosen by the server from a fixed allow-list. The
// file itself has already passed sniffUploadedFile(), which verifies that the
// bytes match the extension — the client's Content-Type is never trusted.
const ATTACHMENT_MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', bmp: 'image/bmp',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  ogg: 'audio/ogg', oga: 'audio/ogg', mp3: 'audio/mpeg', m4a: 'audio/mp4',
  aac: 'audio/aac', wav: 'audio/wav', weba: 'audio/webm', flac: 'audio/flac',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  doc: 'application/msword', xls: 'application/vnd.ms-excel', rtf: 'application/rtf',
  txt: 'text/plain', csv: 'text/csv',
};
function serverAttachmentMime(file) {
  const ext = String(file?.originalname || '').toLowerCase().split('.').pop();
  return ATTACHMENT_MIME[ext] || 'application/octet-stream';
}

// Operators may only change tickets assigned to them; senior operators and
// admins may change any.
function canManageTicket(conv, user) {
  return ['admin', 'senior_operator'].includes(user.role) || conv.assigned_operator_id === user.id;
}

// Shared guard for every ticket mutation below.
const ticketOwnerOnly = asyncHandler(async (req, res, next) => {
  const { rows } = await pool.query(
    `SELECT id, is_support, assigned_operator_id FROM conversations WHERE id = $1`,
    [req.params.id]
  );
  const conv = rows[0];
  if (!conv || !conv.is_support) return res.status(404).json({ error: 'Тикет не найден' });
  if (!canManageTicket(conv, req.user)) {
    return res.status(403).json({ error: 'Тикет закреплён за другим оператором' });
  }
  req.ticket = conv;
  next();
});

// A user is a participant if they are buyer, seller, or the conversation is a
// support ticket that belongs to them (buyer_id). Admins may access support
// tickets as well.
async function canAccess(conversationId, user) {
  const { rows } = await pool.query(`SELECT * FROM conversations WHERE id = $1`, [conversationId]);
  const conv = rows[0];
  if (!conv) return { conv: null, allowed: false, isAdmin: false };

  const isStaff = ['admin', 'operator', 'senior_operator'].includes(user.role);
  if (isStaff && conv.is_support) {
    // Не любой оператор, а назначенный/старший/админ или общая очередь.
    const canManage = user.role === 'admin' || user.role === 'senior_operator'
      || conv.assigned_operator_id === user.id || !conv.assigned_operator_id;
    return { conv, allowed: canManage, isAdmin: user.role === 'admin', isStaff };
  }

  const participant = conv.buyer_id === user.id || conv.seller_id === user.id;
  return { conv, allowed: participant, isAdmin: user.role === 'admin', isStaff };
}

// Приватное вложение отдаётся только через авторизованный маршрут, а не
// по публичной/подписанной ссылке: доступ проверяется по сессии и участию.
function privateAttachmentUrl(attachment) {
  const stored = String(attachment?.file_path || '');
  return stored.startsWith('/api/upload/private/')
    ? `/api/conversations/attachments/${attachment.id}`
    : stored;
}

// Fetch attachments for a message (or all messages in a conversation).
async function attachmentsForMessages(messageIds) {
  if (!messageIds || messageIds.length === 0) return {};
  const { rows } = await pool.query(
    `SELECT id, message_id, file_path, file_name, mime_type, size, duration_seconds, created_at
     FROM attachments WHERE message_id = ANY($1::uuid[])`,
    [messageIds]
  );
  const map = {};
  for (const a of rows) {
    if (!map[a.message_id]) map[a.message_id] = [];
    map[a.message_id].push({ ...a, file_path: privateAttachmentUrl(a) });
  }
  return map;
}

// Batch-enrich many conversations with last_message / unread_count / other party,
// auction and listing info using a fixed small number of queries (avoid N+1).
async function decorateConversations(convList, currentUserId, isAdmin, includeInternal = false) {
  if (!convList || convList.length === 0) return [];

  const ids = convList.map((c) => c.id);
  const map = new Map(convList.map((c) => [c.id, c]));

  // 1) Last message per conversation (DISTINCT ON keeps the newest).
  // Internal staff notes are excluded unless the caller is staff.
  const lmRes = await pool.query(
    `SELECT DISTINCT ON (conversation_id)
            conversation_id, body, created_at, sender_id, sender_type, is_internal
     FROM messages
     WHERE conversation_id = ANY($1::uuid[])
       AND (is_internal = false OR $2 = true)
     ORDER BY conversation_id, created_at DESC`,
    [ids, includeInternal]
  );
  const lastMsg = new Map();
  for (const m of lmRes.rows) {
    lastMsg.set(m.conversation_id, m);
  }

  // 1b) Первое сообщение диалога — показывается «шапкой» над перепиской,
  // чтобы собеседник видел, о чём речь, не листая вниз.
  const fmRes = await pool.query(
    `SELECT DISTINCT ON (conversation_id)
            conversation_id, body
     FROM messages
     WHERE conversation_id = ANY($1::uuid[])
       AND (is_internal = false OR $2 = true)
     ORDER BY conversation_id, created_at ASC`,
    [ids, includeInternal]
  );
  const firstMsg = new Map();
  for (const m of fmRes.rows) {
    firstMsg.set(m.conversation_id, m.body);
  }

  // 2) Unread count per conversation.
  let urRows = [];
  if (currentUserId) {
    const urRes = await pool.query(
      `SELECT conversation_id, COUNT(*)::int AS count
       FROM messages
       WHERE conversation_id = ANY($1::uuid[])
         AND sender_id != $2
         AND (sender_type != 'admin' OR $3 = true)
         AND (is_internal = false OR $4 = true)
         AND read_at IS NULL
       GROUP BY conversation_id`,
      [ids, currentUserId, isAdmin, includeInternal]
    );
    urRows = urRes.rows;
  }
  const unread = new Map(urRows.map((r) => [r.conversation_id, r.count]));

  // 3) All distinct profile ids referenced as buyer/seller (the "other" party).
  const profileIds = new Set();
  for (const c of convList) {
    const otherId = c.is_support
      ? (isAdmin ? c.buyer_id : c.seller_id)
      : (c.buyer_id === currentUserId ? c.seller_id : c.buyer_id);
    if (otherId) profileIds.add(otherId);
  }
  const profileMap = new Map();
  if (profileIds.size > 0) {
    const pRes = await pool.query(
      `SELECT id, name, email, business_name, role, avatar FROM profiles WHERE id = ANY($1::uuid[])`,
      [[...profileIds]]
    );
    for (const p of pRes.rows) profileMap.set(p.id, p);
  }

  // 4) Auctions referenced by these conversations.
  const auctionIds = new Set(convList.filter((c) => c.auction_id).map((c) => c.auction_id));
  const auctionMap = new Map();
  if (auctionIds.size > 0) {
    const aRes = await pool.query(
      `SELECT a.id, a.status, a.deal_status, a.current_price, a.winner_id,
              a.ship_deadline, a.confirm_deadline,
              l.user_id AS seller_id, l.currency, l.slug, l.title
       FROM auctions a
       JOIN listings l ON l.id = a.ad_id
       WHERE a.id = ANY($1::uuid[])`,
      [[...auctionIds]]
    );
    for (const r of aRes.rows) {
      auctionMap.set(r.id, {
        id: r.id,
        status: r.status,
        deal_status: r.deal_status,
        current_price: Number(r.current_price),
        winner_id: r.winner_id,
        seller_id: r.seller_id,
        currency: r.currency || 'RUB',
        ship_deadline: r.ship_deadline,
        confirm_deadline: r.confirm_deadline,
        slug: r.slug,
        title: r.title,
        viewer_is_seller: currentUserId === r.seller_id,
        viewer_is_winner: currentUserId === r.winner_id,
      });
    }
  }

  // 5) Listings referenced by these conversations.
  const listingIds = new Set(convList.filter((c) => c.listing_id).map((c) => c.listing_id));
  const listingMap = new Map();
  if (listingIds.size > 0) {
    const lRes = await pool.query(
      `SELECT l.id, l.title, l.slug, l.price, l.currency, l.images,
              c.id AS category_id, c.name AS category_name, c.icon AS category_icon
       FROM listings l
       LEFT JOIN categories c ON c.id = l.category_id
       WHERE l.id = ANY($1::uuid[])`,
      [[...listingIds]]
    );
    for (const r of lRes.rows) {
      listingMap.set(r.id, {
        id: r.id,
        title: r.title,
        slug: r.slug,
        price: r.price,
        currency: r.currency || 'RUB',
        images: Array.isArray(r.images) ? r.images : [],
        category_id: r.category_id ?? null,
        category_name: r.category_name ?? '',
        category_icon: r.category_icon ?? '',
      });
    }
  }

  return convList.map((c) => {
    const conv = { ...c };
    const lm = lastMsg.get(c.id);
    conv.last_message = lm?.body ?? null;
    conv.last_message_at = lm?.created_at ?? null;
    conv.last_message_sender_id = lm?.sender_id ?? null;
    conv.last_message_sender_type = lm?.sender_type ?? null;
    conv.unread_count = unread.get(c.id) ?? 0;
    conv.first_message = firstMsg.get(c.id) ?? null;

    let otherId = null;
    if (c.is_support) {
      // The user sees the operator handling their ticket; staff see the user.
      otherId = c.buyer_id === currentUserId ? c.assigned_operator_id : c.buyer_id;
      if (otherId) {
        const p = profileMap.get(otherId);
        conv.other_participant = p
          ? { ...p, name: p.name || 'Поддержка' }
          : null;
      } else {
        conv.other_participant = {
          id: null,
          name: 'Поддержка',
          email: '',
          business_name: '',
          role: 'admin',
          avatar: null,
        };
      }
    } else {
      otherId = c.buyer_id === currentUserId ? c.seller_id : c.buyer_id;
      if (otherId) conv.other_participant = profileMap.get(otherId) ?? null;
    }

    conv.auction = c.auction_id ? auctionMap.get(c.auction_id) ?? null : undefined;
    conv.listing = c.listing_id ? listingMap.get(c.listing_id) ?? null : undefined;
    return conv;
  });
}

// Enrich a conversation row with last_message / unread_count / other party.
// `currentUserId` is used to compute unread and the "other" participant.
async function decorateConversation(c, currentUserId, isAdmin, includeInternal = false) {
  const [conv] = await decorateConversations([c], currentUserId, isAdmin, includeInternal);
  return conv ?? { ...c };
}

// ---------------------------------------------------------------------------
// GET /api/conversations — list conversations for the current user
// ---------------------------------------------------------------------------
router.get(
  '/',
  auth,
  asyncHandler(async (req, res) => {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const { rows } = await pool.query(
      `SELECT * FROM conversations
       WHERE buyer_id = $1 OR seller_id = $1
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [req.user.id, limit, offset]
    );

    const isAdmin = req.user.role === 'admin';
    // Personal list: internal staff notes stay hidden even for staff accounts.
    const decorated = await decorateConversations(rows, req.user.id, isAdmin, false);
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
  createConversationLimiter,
  asyncHandler(async (req, res) => {
    const { listing_id, seller_id } = req.body || {};
    if (!listing_id || !seller_id) {
      return res.status(400).json({ error: 'listing_id и seller_id обязательны' });
    }
    if (seller_id === req.user.id) {
      return res.status(400).json({ error: 'Нельзя создать чат с самим собой' });
    }

    // Never trust client-supplied seller_id: the seller of a personal chat is
    // the listing's owner (or a company owner/member for company listings).
    const { rows: listings } = await pool.query(
      `SELECT id, user_id, company_id, status FROM listings WHERE id = $1`,
      [listing_id]
    );
    const listing = listings[0];
    if (!listing) return res.status(404).json({ error: 'Объявление не найдено' });
    if (!PUBLIC_LISTING_STATUSES.includes(listing.status)) {
      return res.status(400).json({ error: 'Объявление недоступно для переписки' });
    }
    let sellerOk = String(listing.user_id) === String(seller_id);
    if (!sellerOk && listing.company_id) {
      const { rows: members } = await pool.query(
        `SELECT EXISTS (
           SELECT 1 FROM companies WHERE id = $1 AND user_id = $2
         ) OR EXISTS (
           SELECT 1 FROM company_members WHERE company_id = $1 AND user_id = $2
         ) AS allowed`,
        [listing.company_id, seller_id]
      );
      sellerOk = members[0]?.allowed === true;
    }
    if (!sellerOk) {
      return res.status(400).json({ error: 'Продавец не соответствует объявлению' });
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
// body: { subject, body?, attachment? }
// Текст обращения необязателен: пустой чат — это нормальное состояние, с
// него пользователь просто начинает переписку. Раньше приходилось писать
// «Здравствуйте!» только чтобы сервер согласился создать обращение.
// ---------------------------------------------------------------------------
router.post(
  '/support',
  auth,
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const subject = ((req.body || {}).subject || '').trim() || 'Обращение в поддержку';
    const body = ((req.body || {}).body || '').trim();

    // Тот же контроль сигнатуры, что и для вложений в сообщения: поддельный
    // MIME/расширение не должен попадать в публичный /uploads.
    if (req.file) {
      const sniff = sniffUploadedFile(req.file.path, req.file.originalname);
      if (!sniff.ok) {
        try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
        return res.status(400).json({ error: sniff.reason || 'Недопустимый файл' });
      }
    }

    // The user is the buyer; support tickets have no seller.
    const { rows } = await pool.query(
      `INSERT INTO conversations (buyer_id, seller_id, conversation_type, is_support, subject, ticket_status, due_at)
       VALUES ($1, NULL, 'support', true, $2, 'open', now() + interval '24 hours')
       RETURNING *`,
      [req.user.id, subject]
    );
    const conv = rows[0];

    // Первое сообщение: текст не обязателен, но файл без текста тоже должен быть
    // прикреплён к сообщению, иначе он остаётся «висеть» на диске.
    let firstMessage = null;
    if (body || req.file) {
      try {
        const m = await pool.query(
          `INSERT INTO messages (conversation_id, sender_id, sender_type, body)
           VALUES ($1, $2, 'user', $3) RETURNING *`,
          [conv.id, req.user.id, body]
        );
        firstMessage = m.rows[0];

        // Attach file if present (multipart file field "file")
        if (req.file) {
          const { storedPath } = storePrivateFile(req.file.path, req.file.originalname);
          await pool.query(
            `INSERT INTO attachments (message_id, file_path, file_name, mime_type, size)
             VALUES ($1, $2, $3, $4, $5)`,
            [firstMessage.id, storedPath, req.file.originalname, serverAttachmentMime(req.file), req.file.size]
          );
        }
      } catch (err) {
        // Не оставлять отклонённый/непривязанный файл в публичной раздаче.
        if (req.file) {
          try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
        }
        throw err;
      }
    }

    // Notify all admins about the new ticket (даже если тикет без текста/вложения).
    sendAdminNotifications({
      type: 'support',
      title: `Новое обращение: ${subject}`,
      message: body || (req.file ? 'Вложение' : 'Без текста'),
      link: '/admin/support',
    }).catch((e) => console.error('[chats] admin notification:', e.message));

    const decorated = await decorateConversation(conv, req.user.id, false, true);
    res.status(201).json({ conversation: decorated, message: firstMessage });
  })
);

// ---------------------------------------------------------------------------
// GET /api/conversations/support — list support tickets (admin + operator)
// Admin sees all. Operator sees tickets assigned to them + unassigned.
// Sorted: New (open) -> Open (answered) -> Closed
// ---------------------------------------------------------------------------
router.get(
  '/support',
  auth,
  supportAgent,
  asyncHandler(async (req, res) => {
    const status = req.query.status;
    // Оператор не может явно запросить весь список тикетов. По умолчанию он
    // видит только свои + нераспределённые; админ видит все (mine=1 сужает).
    if (req.user.role === 'operator' && req.query.mine === '0') {
      return res.status(403).json({ error: 'Оператор не может просматривать все тикеты' });
    }
    const mine = req.user.role === 'operator' || req.query.mine === '1';
    const params = [];
    let where = 'WHERE c.is_support = true';
    if (status) {
      params.push(status);
      where += ` AND c.ticket_status = $${params.length}`;
    }
    // Operator sees only their assigned tickets + unassigned — by default.
    if (mine) {
      params.push(req.user.id);
      where += ` AND (c.assigned_operator_id = $${params.length} OR c.assigned_operator_id IS NULL)`;
    }
    // Sort: open (new) first, then answered, then closed, then by created_at desc
    const orderBy = `ORDER BY 
      CASE c.ticket_status 
        WHEN 'open' THEN 1 
        WHEN 'answered' THEN 2 
        WHEN 'closed' THEN 3 
        ELSE 4 
      END,
      c.created_at DESC`;
    // Bound the result set to avoid unbounded responses (DoS hardening).
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const whereWithPaging = `${where} ${orderBy} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    const { rows } = await pool.query(
      `SELECT c.*, p.name AS buyer_name, p.email AS buyer_email,
              op.name AS operator_name
       FROM conversations c
       LEFT JOIN profiles p ON p.id = c.buyer_id
       LEFT JOIN profiles op ON op.id = c.assigned_operator_id
       ${whereWithPaging}`,
      [...params, limit, offset]
    );
    const isAdmin = req.user.role === 'admin';
    const decorated = await decorateConversations(rows, null, isAdmin, true);
    res.json({ conversations: decorated });
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/conversations/support/:id/assign — assign ticket to operator
// ---------------------------------------------------------------------------
router.patch(
  '/support/:id/assign',
  auth,
  supportAgent,
  ticketOwnerOnly,
  asyncHandler(async (req, res) => {
    const { operator_id } = req.body || {};
    // null = unassign
    const opId = operator_id || null;
    const { rows } = await pool.query(
      `UPDATE conversations
          SET assigned_operator_id = $1,
              ticket_status = CASE WHEN ticket_status IN ('new','open') THEN 'in_progress' ELSE ticket_status END
        WHERE id = $2 AND is_support = true
        RETURNING *`,
      [opId, req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Тикет не найден' });
    res.json({ conversation: rows[0] });
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/conversations/support/:id/priority — update ticket priority
// ---------------------------------------------------------------------------
router.patch(
  '/support/:id/priority',
  auth,
  supportAgent,
  ticketOwnerOnly,
  asyncHandler(async (req, res) => {
    const { priority } = req.body || {};
    if (!['low', 'normal', 'high', 'urgent'].includes(priority)) {
      return res.status(400).json({ error: 'Недопустимый приоритет' });
    }
    const { rows } = await pool.query(
      `UPDATE conversations
          SET ticket_priority = $1,
              due_at = created_at + ($2::int * interval '1 hour')
        WHERE id = $3 AND is_support = true
        RETURNING *`,
      [priority, { low: 72, normal: 24, high: 8, urgent: 2 }[priority], req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Тикет не найден' });
    res.json({ conversation: rows[0] });
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/conversations/support/:id/category — update ticket category
// ---------------------------------------------------------------------------
router.patch(
  '/support/:id/category',
  auth,
  supportAgent,
  ticketOwnerOnly,
  asyncHandler(async (req, res) => {
    const { category } = req.body || {};
    if (!category) return res.status(400).json({ error: 'Укажите категорию' });
    const { rows } = await pool.query(
      `UPDATE conversations SET ticket_category = $1
       WHERE id = $2 AND is_support = true
       RETURNING *`,
      [category, req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Тикет не найден' });
    res.json({ conversation: rows[0] });
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/conversations/:id/status — staff updates ticket status
// ---------------------------------------------------------------------------
router.patch(
  '/:id/status',
  auth,
  supportAgent,
  ticketOwnerOnly,
  asyncHandler(async (req, res) => {
    const status = (req.body || {}).ticket_status;
    if (!TICKET_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Недопустимый статус' });
    }
    const { rows } = await pool.query(
      `UPDATE conversations SET
         ticket_status = $1,
         resolved_at = CASE
           WHEN $1 = 'resolved' THEN COALESCE(resolved_at, now())
           WHEN $1 = 'closed' THEN COALESCE(resolved_at, now())
           WHEN $1 NOT IN ('resolved','closed') THEN NULL
           ELSE resolved_at END,
         closed_at = CASE
           WHEN $1 = 'closed' THEN COALESCE(closed_at, now())
           WHEN $1 NOT IN ('resolved','closed') THEN NULL
           ELSE closed_at END,
         reopened_count = CASE
           WHEN ticket_status IN ('resolved','closed') AND $1 NOT IN ('resolved','closed')
             THEN reopened_count + 1
           ELSE reopened_count END
       WHERE id = $2 AND is_support = true RETURNING *`,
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
    const { conv, allowed, isAdmin, isStaff } = await canAccess(req.params.id, req.user);
    if (!conv) return res.status(404).json({ error: 'Чат не найден' });
    if (!allowed) return res.status(403).json({ error: 'Нет доступа к чату' });

    const decorated = await decorateConversation(conv, req.user.id, isAdmin, isStaff);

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
    const { conv, allowed, isStaff } = await canAccess(req.params.id, req.user);
    if (!conv) return res.status(404).json({ error: 'Чат не найден' });
    if (!allowed) return res.status(403).json({ error: 'Нет доступа к чату' });

    // Bound the message window to avoid unbounded responses (DoS hardening).
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 1000);

    // Fetch the most recent `limit` messages, then re-sort ascending for the client.
    // Internal staff notes are only returned to staff.
    const { rows } = await pool.query(
      `SELECT m.*, p.name AS sender_name, p.business_name AS sender_business_name,
              p.avatar AS sender_avatar
       FROM (
         SELECT * FROM messages
         WHERE conversation_id = $1
           AND (is_internal = false OR $3 = true)
         ORDER BY created_at DESC
         LIMIT $2
       ) m
       LEFT JOIN profiles p ON p.id = m.sender_id
       ORDER BY m.created_at ASC`,
      [req.params.id, limit, isStaff]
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
    const { conv, allowed, isAdmin, isStaff } = await canAccess(req.params.id, req.user);
    if (!conv) return res.status(404).json({ error: 'Чат не найден' });
    if (!allowed) return res.status(403).json({ error: 'Нет доступа к чату' });

    const body = ((req.body || {}).body || '').trim();
    const file = req.file;

    // Содержимое прикреплённого файла проверяем по сигнатуре: «photo.png» с
    // телом exe нельзя отправить собеседнику.
    if (file) {
      const sniff = sniffUploadedFile(file.path, file.originalname);
      if (!sniff.ok) {
        try { fs.unlinkSync(file.path); } catch { /* ignore */ }
        return res.status(400).json({ error: sniff.reason || 'Недопустимый файл' });
      }
    }

    if (!body && !file) {
      return res.status(400).json({ error: 'Сообщение пустое (нужен текст или файл)' });
    }

    const senderType = isStaff ? 'admin' : 'user';

    const { rows } = await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, sender_type, body)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.params.id, req.user.id, senderType, body || '']
    );
    const message = rows[0];

    // Attach file if present
    let attachment = null;
    if (file) {
      // Вложения переписки приватны: храним вне публичного /uploads.
      const { storedPath } = storePrivateFile(file.path, file.originalname);
      // Длительность приходит только для голосовых (её знает фронт после
      // записи через MediaRecorder). У картинок и документов — null.
      const durRaw = (req.body || {}).duration_seconds;
      const duration = Number.isFinite(Number(durRaw)) && Number(durRaw) > 0
        ? Math.min(Math.round(Number(durRaw)), 600)
        : null;
      const att = await pool.query(
        `INSERT INTO attachments (message_id, file_path, file_name, mime_type, size, duration_seconds)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [message.id, storedPath, file.originalname, file.mimetype, file.size, duration]
      );
      attachment = { ...att.rows[0], file_path: privateAttachmentUrl(att.rows[0]) };
    }

    // --- Real-time: broadcast via WebSocket ---
    const msgPayload = {
      ...message,
      sender_name: req.user.name || '',
      sender_business_name: req.user.business_name || '',
      sender_avatar: req.user.avatar || null,
      attachments: attachment ? [attachment] : [],
    };
    // Room keys must be the raw uuid string: Number(uuid) is NaN, which put
    // the broadcast into a "conversation:NaN" room no one is subscribed to.
    broadcastToRoom('conversation', String(req.params.id), {
      type: 'new_message',
      conversationId: String(req.params.id),
      message: msgPayload,
    });

    // --- Notifications ---
    if (conv.is_support) {
      if (isStaff) {
        // Staff reply: record SLA timestamps and hand the ticket back to the
        // user. Internal notes never reach this endpoint (they are created via
        // /api/support/tickets/:id/notes), so this is always a public reply.
        await pool.query(
          `UPDATE conversations SET
             assigned_operator_id = COALESCE(assigned_operator_id, $1),
             first_response_at = COALESCE(first_response_at, now()),
             last_staff_reply_at = now(),
             ticket_status = CASE
               WHEN ticket_status = 'waiting_admin' THEN 'waiting_admin'
               ELSE 'waiting_user'
             END
           WHERE id = $2`,
          [req.user.id, req.params.id]
        );
        // Staff replied to a ticket → notify the user
        if (conv.buyer_id) {
          await createNotification({
            userId: conv.buyer_id,
            type: 'support',
            title: `Ответ поддержки: ${conv.subject || 'обращение'}`,
            message: body || (attachment ? 'Изображение' : ''),
            link: `/messages/${conv.id}`,
          });
          // Real-time: notify user via their personal WS room
          sendToUser(conv.buyer_id, {
            type: 'new_message',
            conversationId: String(req.params.id),
            message: msgPayload,
          });
        }
      } else {
        // User replied → notify staff (admins + operators)
        await sendStaffNotifications({
          type: 'support',
          title: `Новое сообщение: ${conv.subject || 'обращение'}`,
          message: body || (attachment ? 'Изображение' : ''),
          link: '/admin/support',
        });
        await pool.query(
          `UPDATE conversations SET
             ticket_status = CASE
               WHEN ticket_status IN ('closed','resolved','waiting_user','answered') THEN 'in_progress'
               ELSE ticket_status END,
             resolved_at = NULL,
             closed_at = NULL,
             reopened_count = reopened_count +
               CASE WHEN ticket_status IN ('closed','resolved') THEN 1 ELSE 0 END
           WHERE id = $1`,
          [conv.id]
        );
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

        // Real-time: notify recipient's user room so they update conversation list
        sendToUser(recipientId, {
          type: 'new_message',
          conversationId: String(req.params.id),
          message: msgPayload,
        });

        // TG-триггер «новое сообщение» получателю (fire-and-forget).
        // Если чат привязан к товару/объявлению компании — уведомляем
        // владельца/модераторов/админа о сообщении по товару компании.
        const messageText = body || (attachment ? 'Изображение' : '');
        let companyInfo = null;
        if (conv.listing_id) {
          const cq = await pool.query(
            `SELECT l.company_id, l.title AS listing_title, c.name AS company_name
             FROM listings l
             LEFT JOIN companies c ON c.id = l.company_id
             WHERE l.id = $1`,
            [conv.listing_id]
          ).catch(() => ({ rows: [] }));
          const row = cq.rows[0];
          if (row && row.company_id) {
            companyInfo = row;
          }
        }

        // Раньше здесь стояли triggerCompanyMessage / triggerNewMessage — автоответы
        // через Telegram-бота. Telegram снят, а обычное уведомление о сообщении
        // уже создаётся выше через createNotification, поэтому блок убран
        // целиком, а не заменён заглушкой.
      }
    }

    // AI-помощник магазина: отвечаем в фоне, чтобы не задерживать отправку
    // сообщения покупателю. Внутри свои лимиты и проверка подписки.
    void maybeReplyWithBot(req.params.id, message);

    res.status(201).json({
      message: { ...message, attachments: attachment ? [attachment] : [] },
    });
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/conversations/:id/messages/:messageId — edit own message text
// ---------------------------------------------------------------------------
router.patch(
  '/:id/messages/:messageId',
  auth,
  asyncHandler(async (req, res) => {
    const { conv, allowed } = await canAccess(req.params.id, req.user);
    if (!conv) return res.status(404).json({ error: 'Чат не найден' });
    if (!allowed) return res.status(403).json({ error: 'Нет доступа к чату' });

    const body = String((req.body || {}).body ?? '').trim();
    if (!body) return res.status(400).json({ error: 'Текст сообщения пуст' });
    if (body.length > 5000) return res.status(400).json({ error: 'Сообщение слишком длинное' });

    const { rows } = await pool.query(
      `SELECT id, sender_id FROM messages WHERE id = $1 AND conversation_id = $2`,
      [req.params.messageId, req.params.id]
    );
    const msg = rows[0];
    if (!msg) return res.status(404).json({ error: 'Сообщение не найдено' });
    if (msg.sender_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Можно редактировать только свои сообщения' });
    }

    const upd = await pool.query(
      `UPDATE messages SET body = $2 WHERE id = $1 RETURNING *`,
      [msg.id, body]
    );
    broadcastToRoom('conversation', String(req.params.id), {
      type: 'message_updated',
      conversationId: String(req.params.id),
      message: upd.rows[0],
    });
    res.json({ message: upd.rows[0] });
  })
);

// ---------------------------------------------------------------------------
// DELETE /api/conversations/:id/messages/:messageId — delete own message
// ---------------------------------------------------------------------------
router.delete(
  '/:id/messages/:messageId',
  auth,
  asyncHandler(async (req, res) => {
    const { conv, allowed } = await canAccess(req.params.id, req.user);
    if (!conv) return res.status(404).json({ error: 'Чат не найден' });
    if (!allowed) return res.status(403).json({ error: 'Нет доступа к чату' });

    const { rows } = await pool.query(
      `SELECT id, sender_id FROM messages WHERE id = $1 AND conversation_id = $2`,
      [req.params.messageId, req.params.id]
    );
    const msg = rows[0];
    if (!msg) return res.status(404).json({ error: 'Сообщение не найдено' });
    if (msg.sender_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Можно удалять только свои сообщения' });
    }

    const { rows: atts } = await pool.query(
      `SELECT file_path FROM attachments WHERE message_id = $1`,
      [msg.id]
    );
    await pool.query('DELETE FROM messages WHERE id = $1', [msg.id]);
    // Файлы вложений больше не нужны: удаляем их с диска (best effort).
    for (const a of atts) {
      const filePath = String(a.file_path || '');
      if (filePath.startsWith('/api/upload/private/')) {
        const abs = privateFilePath(filePath.slice('/api/upload/private/'.length));
        if (abs) {
          try {
            fs.unlinkSync(abs);
          } catch { /* файла уже нет */ }
        }
        continue;
      }
      if (!filePath.startsWith('/uploads/')) continue;
      try {
        fs.unlinkSync(path.join(uploadDir, path.basename(filePath)));
      } catch { /* файла уже нет */ }
    }

    broadcastToRoom('conversation', String(req.params.id), {
      type: 'message_deleted',
      conversationId: String(req.params.id),
      messageId: msg.id,
    });
    res.json({ ok: true });
  })
);

// ---------------------------------------------------------------------------
// GET /api/conversations/attachments/:id — приватное вложение по сессии
// ---------------------------------------------------------------------------
router.get(
  '/attachments/:id',
  auth,
  asyncHandler(async (req, res) => {
    if (!isUuid(String(req.params.id))) {
      return res.status(404).json({ error: 'Файл не найден' });
    }
    const { rows } = await pool.query(
      `SELECT a.id, a.file_path, a.file_name, a.mime_type, m.conversation_id
         FROM attachments a
         JOIN messages m ON m.id = a.message_id
        WHERE a.id = $1`,
      [req.params.id]
    );
    const att = rows[0];
    if (!att) return res.status(404).json({ error: 'Файл не найден' });

    const { conv, allowed } = await canAccess(att.conversation_id, req.user);
    if (!conv || !allowed) return res.status(403).json({ error: 'Нет доступа к файлу' });

    const stored = String(att.file_path || '');
    if (!stored.startsWith('/api/upload/private/')) {
      // Старые публичные вложения отдаём ссылкой.
      return res.json({ url: stored });
    }
    const abs = privateFilePath(stored.slice('/api/upload/private/'.length));
    if (!abs || !fs.existsSync(abs)) return res.status(404).json({ error: 'Файл не найден' });

    const ext = path.extname(att.file_name || abs).toLowerCase().slice(1);
    const mime = ATTACHMENT_MIME[ext] || 'application/octet-stream';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Content-Type', mime);
    res.setHeader(
      'Content-Disposition',
      `${/^(image|audio|video)\//.test(mime) || mime === 'application/pdf' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(att.file_name || 'file')}`
    );
    res.setHeader('Cache-Control', 'private, max-age=300');
    fs.createReadStream(abs).pipe(res);
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/conversations/:id/read — mark all incoming messages as read
// ---------------------------------------------------------------------------
router.patch(
  '/:id/read',
  auth,
  asyncHandler(async (req, res) => {
    const { conv, allowed, isStaff } = await canAccess(req.params.id, req.user);
    if (!conv) return res.status(404).json({ error: 'Чат не найден' });
    if (!allowed) return res.status(403).json({ error: 'Нет доступа к чату' });

    await pool.query(
      `UPDATE messages SET read_at = now()
       WHERE conversation_id = $1 AND sender_id != $2
         AND (sender_type != 'admin' OR $3 = true)
         AND (is_internal = false OR $3 = true)
         AND read_at IS NULL`,
      [req.params.id, req.user.id, isStaff]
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