import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import pool from '../db.js';
import { auth, supportAgent, asyncHandler } from '../auth.js';
import { upload, sniffUploadedFile, uploadDir } from '../middleware.js';
import { createNotification, sendAdminNotifications } from '../notifications.js';
import { disconnectUser } from '../ws.js';
import { refundPayment } from '../payments.js';
import { gigaChat, gigaEnabled } from '../gigachat.js';
import { isUuid } from '../errors.js';
import {
  PERMISSION_CATALOG,
  STAFF_ROLES,
  effectivePermissions,
  hasPermission,
  invalidatePermissions,
  requirePermission,
} from '../permissions.js';
import { clientIp, logStaffAction } from '../audit.js';
import {
  ACTIVE_TICKET_STATUSES,
  SLA_HOURS,
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_PRIORITY_LABELS,
  TICKET_STATUSES,
  TICKET_STATUS_LABELS,
  canViewTicket,
  derivedTicketStatus,
  mapAttachment,
  parseTicketNumber,
  slaDueAt,
  ticketNumber,
} from '../supportUtils.js';

const router = express.Router();

// Every route requires a staff session. Granular permissions are checked
// per route; role-specific visibility is enforced inside the queries.
router.use(auth, supportAgent);
router.use(
  asyncHandler(async (req, _res, next) => {
    req.permissions = await effectivePermissions(req.user);
    next();
  })
);

// Internal notes' attachments live outside the publicly served upload dir.
const PRIVATE_SUPPORT_DIR =
  process.env.SUPPORT_UPLOAD_DIR || path.join(uploadDir, '..', 'support-private');

function ensurePrivateDir() {
  fs.mkdirSync(PRIVATE_SUPPORT_DIR, { recursive: true, mode: 0o700 });
}

/** Moves a multer upload into the private staff-only directory. */
function storePrivateUpload(file) {
  ensurePrivateDir();
  const ext = path.extname(file.originalname || '').toLowerCase().slice(0, 12);
  const safeName = `${Date.now()}-${randomUUID().slice(0, 8)}${ext}`;
  const dest = path.join(PRIVATE_SUPPORT_DIR, safeName);
  try {
    fs.renameSync(file.path, dest);
    try {
      fs.chmodSync(dest, 0o600);
    } catch {
      // Windows has no POSIX permissions; the directory is still user-scoped.
    }
  } catch (err) {
    try { fs.unlinkSync(file.path); } catch { /* ignore */ }
    throw err;
  }
  return { filePath: `private/support/${safeName}`, absPath: dest };
}

function canSeeAllTickets(user, permissions) {
  return (
    user.role === 'admin' ||
    user.role === 'senior_operator' ||
    hasPermission(permissions, 'tickets.view_all')
  );
}

function isOverdue(row) {
  if (!row || !ACTIVE_TICKET_STATUSES.includes(row.ticket_status)) return false;
  const due = row.due_at ? new Date(row.due_at) : slaDueAt(row.created_at, row.ticket_priority || 'normal');
  return due.getTime() < Date.now();
}

function serializeTicket(row) {
  if (!row) return row;
  const display = derivedTicketStatus(row);
  return {
    ...row,
    ticket_number: ticketNumber(row),
    display_status: display,
    status_label: TICKET_STATUS_LABELS[display] || row.ticket_status,
    priority_label: TICKET_PRIORITY_LABELS[row.ticket_priority] || row.ticket_priority,
    is_overdue: isOverdue(row),
    user: row.user_name !== undefined
      ? {
          id: row.buyer_id,
          name: row.user_name,
          email: row.user_email,
          phone: row.user_phone,
          avatar: row.user_avatar,
          is_blocked: row.user_blocked,
          balance: row.user_balance == null ? null : Number(row.user_balance),
        }
      : undefined,
    operator: row.assigned_operator_id
      ? { id: row.assigned_operator_id, name: row.operator_name || '' }
      : null,
    last_message: row.last_message_body !== undefined
      ? {
          body: row.last_message_body,
          created_at: row.last_message_at,
          sender_type: row.last_message_sender_type,
          is_internal: row.last_message_internal,
        }
      : null,
  };
}

const TICKET_SELECT = `
  SELECT c.*,
         u.name AS user_name, u.email AS user_email, u.phone AS user_phone,
         u.avatar AS user_avatar, u.is_blocked AS user_blocked, u.balance AS user_balance,
         op.name AS operator_name, op.email AS operator_email,
         lm.body AS last_message_body, lm.created_at AS last_message_at,
         lm.sender_type AS last_message_sender_type, lm.is_internal AS last_message_internal,
         (SELECT count(*)::int FROM messages m
           WHERE m.conversation_id = c.id AND m.sender_type = 'user' AND m.read_at IS NULL) AS unread_count,
         (SELECT count(*)::int FROM admin_requests ar
           WHERE ar.ticket_id = c.id AND ar.status = 'pending') AS pending_admin_requests,
         (SELECT count(*)::int FROM messages m WHERE m.conversation_id = c.id) AS messages_count
    FROM conversations c
    LEFT JOIN profiles u ON u.id = c.buyer_id
    LEFT JOIN profiles op ON op.id = c.assigned_operator_id
    LEFT JOIN LATERAL (
      SELECT body, created_at, sender_type, is_internal
        FROM messages
       WHERE conversation_id = c.id
       ORDER BY created_at DESC
       LIMIT 1
    ) lm ON true
   WHERE c.is_support = true`;

/**
 * Applies ticket filters shared by GET /tickets.
 * Returns { where: string[], params: any[] }.
 */
function buildTicketFilters(req, permissions) {
  const where = [];
  const params = [];
  const push = (value) => {
    params.push(value);
    return `$${params.length}`;
  };

  if (!canSeeAllTickets(req.user, permissions)) {
    const me = push(req.user.id);
    where.push(`(c.assigned_operator_id = ${me} OR c.assigned_operator_id IS NULL)`);
  }

  const statusRaw = String(req.query.status || '').trim();
  if (statusRaw && statusRaw !== 'all') {
    const statuses = statusRaw.split(',').map((s) => s.trim()).filter(Boolean);
    const ors = [];
    for (const s of statuses) {
      if (s === 'new') {
        ors.push(`(c.ticket_status = 'new' OR (c.ticket_status = 'open' AND c.assigned_operator_id IS NULL AND c.first_response_at IS NULL))`);
      } else if (s === 'waiting_user') {
        ors.push(`c.ticket_status IN ('waiting_user', 'answered')`);
      } else if (s === 'in_progress') {
        ors.push(`(c.ticket_status = 'in_progress' OR (c.ticket_status = 'open' AND c.assigned_operator_id IS NOT NULL))`);
      } else if (s === 'active') {
        const p = push(ACTIVE_TICKET_STATUSES);
        ors.push(`c.ticket_status = ANY(${p})`);
      } else if (TICKET_STATUSES.includes(s)) {
        const p = push(s);
        ors.push(`c.ticket_status = ${p}`);
      }
    }
    if (ors.length) where.push(`(${ors.join(' OR ')})`);
  }

  const priority = String(req.query.priority || '').trim();
  if (priority && priority !== 'all') {
    const list = priority.split(',').map((s) => s.trim()).filter((s) => TICKET_PRIORITIES.includes(s));
    if (list.length) {
      const p = push(list);
      where.push(`c.ticket_priority = ANY(${p})`);
    }
  }

  const assigned = String(req.query.assigned || '').trim();
  if (assigned === 'me') {
    where.push(`c.assigned_operator_id = ${push(req.user.id)}`);
  } else if (assigned === 'unassigned') {
    where.push('c.assigned_operator_id IS NULL');
  } else if (/^[0-9a-f-]{36}$/i.test(assigned)) {
    where.push(`c.assigned_operator_id = ${push(assigned)}`);
  }

  const category = String(req.query.category || '').trim();
  if (category && category !== 'all') {
    where.push(`c.ticket_category = ${push(category)}`);
  }

  if (String(req.query.overdue || '') === '1') {
    const p = push(ACTIVE_TICKET_STATUSES);
    where.push(`c.ticket_status = ANY(${p}) AND COALESCE(c.due_at, c.created_at + interval '24 hours') < now()`);
  }
  if (String(req.query.urgent || '') === '1') {
    where.push(`c.ticket_priority = 'urgent'`);
  }

  const q = String(req.query.q || '').trim();
  if (q) {
    const prefix = parseTicketNumber(q);
    if (prefix) {
      where.push(`replace(c.id::text, '-', '') ILIKE ${push(`${prefix}%`)}`);
    } else {
      const like = `%${q}%`;
      const p1 = push(like);
      const p2 = push(like);
      const p3 = push(like);
      const p4 = push(like);
      const p5 = push(like);
      where.push(
        `(c.subject ILIKE ${p1} OR u.name ILIKE ${p2} OR u.email ILIKE ${p3}
          OR u.phone ILIKE ${p4} OR c.id::text ILIKE ${p5})`
      );
    }
  }

  const from = String(req.query.from || '').trim();
  const to = String(req.query.to || '').trim();
  if (from) where.push(`c.created_at >= ${push(from)}::timestamptz`);
  if (to) where.push(`c.created_at < (${push(to)}::timestamptz + interval '1 day')`);

  return { where, params };
}

function ticketOrderBy(sort) {
  switch (sort) {
    case 'oldest':
      return 'ORDER BY c.created_at ASC';
    case 'updated':
      return 'ORDER BY lm.created_at DESC NULLS LAST, c.created_at DESC';
    case 'priority':
      return `ORDER BY CASE c.ticket_priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                       c.created_at DESC`;
    default:
      return `ORDER BY CASE c.ticket_status
                         WHEN 'waiting_admin' THEN 0 WHEN 'new' THEN 1 WHEN 'open' THEN 2
                         WHEN 'in_progress' THEN 3 WHEN 'waiting_user' THEN 4
                         WHEN 'answered' THEN 4 WHEN 'resolved' THEN 5 ELSE 6 END,
                       CASE c.ticket_priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                       c.created_at DESC`;
  }
}

// ---------------------------------------------------------------------------
// GET /api/support/me
// ---------------------------------------------------------------------------
router.get(
  '/me',
  asyncHandler(async (req, res) => {
    res.json({
      user: {
        id: req.user.id,
        name: req.user.name,
        email: req.user.email,
        phone: req.user.phone,
        role: req.user.role,
        avatar: req.user.avatar || null,
        business_name: req.user.business_name || null,
      },
      permissions: req.permissions,
      is_admin: req.user.role === 'admin',
      is_senior: req.user.role === 'senior_operator',
    });
  })
);

// ---------------------------------------------------------------------------
// GET /api/support/meta
// ---------------------------------------------------------------------------
router.get('/meta', (req, res) => {
  res.json({
    statuses: TICKET_STATUSES.map((id) => ({ id, label: TICKET_STATUS_LABELS[id] })),
    active_statuses: ACTIVE_TICKET_STATUSES,
    priorities: TICKET_PRIORITIES.map((id) => ({ id, label: TICKET_PRIORITY_LABELS[id] })),
    categories: TICKET_CATEGORIES,
    permissions: PERMISSION_CATALOG,
    roles: STAFF_ROLES,
    sla_hours: SLA_HOURS,
  });
});

// ---------------------------------------------------------------------------
// GET /api/support/dashboard
// ---------------------------------------------------------------------------
router.get(
  '/dashboard',
  asyncHandler(async (req, res) => {
    const active = ACTIVE_TICKET_STATUSES;
    const counts = await pool.query(
      `SELECT
         count(*) FILTER (WHERE c.ticket_status IN ('new','open')
                          AND c.assigned_operator_id IS NULL
                          AND c.first_response_at IS NULL)::int AS new_count,
         count(*) FILTER (WHERE c.assigned_operator_id = $1
                          AND c.ticket_status = ANY($2))::int AS mine,
         count(*) FILTER (WHERE c.ticket_status = ANY($2)
                          AND c.assigned_operator_id IS NOT NULL)::int AS in_progress,
         count(*) FILTER (WHERE c.ticket_status IN ('waiting_user','answered'))::int AS waiting_user,
         count(*) FILTER (WHERE c.ticket_status = 'waiting_admin')::int AS waiting_admin,
         count(*) FILTER (WHERE c.ticket_status = ANY($2)
                          AND COALESCE(c.due_at, c.created_at + interval '24 hours') < now())::int AS overdue,
         count(*) FILTER (WHERE c.ticket_status = 'resolved')::int AS resolved_total,
         count(*) FILTER (WHERE c.ticket_status = 'resolved'
                          AND c.resolved_at >= date_trunc('day', now()))::int AS resolved_today,
         count(*) FILTER (WHERE c.ticket_priority = 'urgent'
                          AND c.ticket_status = ANY($2))::int AS urgent,
         count(*) FILTER (WHERE c.ticket_status = ANY($2))::int AS active_total,
         count(*) FILTER (WHERE c.created_at >= date_trunc('day', now()))::int AS created_today,
         count(*) FILTER (WHERE c.closed_at >= date_trunc('day', now()))::int AS closed_today,
         COALESCE(round(avg(extract(epoch FROM (c.first_response_at - c.created_at)) / 60)
           FILTER (WHERE c.first_response_at >= now() - interval '7 days'))::int, 0) AS avg_first_response_min
       FROM conversations c
       WHERE c.is_support = true`,
      [req.user.id, active]
    );

    const myResolved = await pool.query(
      `SELECT count(*)::int AS count FROM conversations
        WHERE is_support AND assigned_operator_id = $1
          AND resolved_at >= date_trunc('day', now())`,
      [req.user.id]
    );

    const pendingRequests = await pool.query(
      `SELECT count(*)::int AS count FROM admin_requests
        WHERE status = 'pending'
          AND ($2 = true OR requested_by = $1)`,
      [req.user.id, hasPermission(req.permissions, 'admin_requests.review')]
    );

    const recent = await pool.query(
      `${TICKET_SELECT} ORDER BY c.created_at DESC LIMIT 5`
    );

    res.json({
      stats: {
        ...counts.rows[0],
        my_resolved_today: myResolved.rows[0]?.count ?? 0,
        pending_admin_requests: pendingRequests.rows[0]?.count ?? 0,
      },
      recent_tickets: recent.rows.map(serializeTicket),
    });
  })
);

// ---------------------------------------------------------------------------
// GET /api/support/tickets
// ---------------------------------------------------------------------------
router.get(
  '/tickets',
  asyncHandler(async (req, res) => {
    const { where, params } = buildTicketFilters(req, req.permissions);
    const whereSql = where.length ? ` AND ${where.join(' AND ')}` : '';
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const offset = (page - 1) * limit;

    const countRes = await pool.query(
      `SELECT count(*)::int AS total
         FROM conversations c
         LEFT JOIN profiles u ON u.id = c.buyer_id
        WHERE c.is_support = true${whereSql}`,
      params
    );

    const { rows } = await pool.query(
      `${TICKET_SELECT}${whereSql}
       ${ticketOrderBy(String(req.query.sort || ''))}
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );

    res.json({
      tickets: rows.map(serializeTicket),
      total: countRes.rows[0]?.total ?? 0,
      page,
      limit,
    });
  })
);

// ---------------------------------------------------------------------------
// GET /api/support/tickets/:id
// ---------------------------------------------------------------------------
router.get(
  '/tickets/:id',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(`${TICKET_SELECT} AND c.id = $1`, [req.params.id]);
    const ticket = rows[0];
    if (!ticket) return res.status(404).json({ error: 'Обращение не найдено' });
    if (!canViewTicket(ticket, req.user, req.permissions)) {
      return res.status(403).json({ error: 'Нет доступа к обращению' });
    }

    const [requests, history, listing, userStats, messageStats] = await Promise.all([
      pool.query(
        `SELECT ar.id, ar.action_type, ar.status, ar.amount, ar.reason,
                ar.created_at, ar.reviewed_at, ar.executed_at,
                p.name AS requester_name, v.name AS reviewer_name
           FROM admin_requests ar
           LEFT JOIN profiles p ON p.id = ar.requested_by
           LEFT JOIN profiles v ON v.id = ar.reviewed_by
          WHERE ar.ticket_id = $1
          ORDER BY ar.created_at DESC`,
        [req.params.id]
      ),
      pool.query(
        `SELECT a.id, a.action, a.details, a.created_at,
                p.name AS actor_name, a.actor_role
           FROM staff_audit_log a
           LEFT JOIN profiles p ON p.id = a.actor_id
          WHERE a.entity_type = 'ticket' AND a.entity_id = $1
          ORDER BY a.created_at DESC LIMIT 50`,
        [req.params.id]
      ),
      ticket.listing_id
        ? pool.query(
            `SELECT l.id, l.title, l.slug, l.price, l.currency, l.status, l.images, l.created_at
               FROM listings l WHERE l.id = $1`,
            [ticket.listing_id]
          )
        : Promise.resolve({ rows: [] }),
      ticket.buyer_id
        ? pool.query(
            `SELECT
               (SELECT count(*)::int FROM listings WHERE user_id = $1) AS listings,
               (SELECT count(*)::int FROM conversations WHERE is_support AND buyer_id = $1) AS tickets,
               (SELECT count(*)::int FROM orders WHERE buyer_id = $1) AS purchases,
               (SELECT count(*)::int FROM orders WHERE seller_id = $1) AS sales,
               (SELECT count(*)::int FROM reviews WHERE target_user_id = $1) AS reviews,
               (SELECT count(*)::int FROM complaints WHERE target_user_id = $1 AND status = 'open') AS complaints,
               balance, held_amount, bonus_balance, is_blocked, created_at
             FROM profiles WHERE id = $1`,
            [ticket.buyer_id]
          )
        : Promise.resolve({ rows: [] }),
      pool.query(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE is_internal)::int AS internal_notes
           FROM messages WHERE conversation_id = $1`,
        [req.params.id]
      ),
    ]);

    res.json({
      ticket: serializeTicket(ticket),
      admin_requests: requests.rows,
      history: history.rows,
      listing: listing.rows[0] || null,
      user_stats: userStats.rows[0] || null,
      message_stats: messageStats.rows[0] || { total: 0, internal_notes: 0 },
    });
  })
);

// ---------------------------------------------------------------------------
// POST /api/support/tickets
// Create a ticket on behalf of a user (phone support, social channels, ...).
// ---------------------------------------------------------------------------
router.post(
  '/tickets',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const userId = String(body.user_id || '').trim();
    const subject = String(body.subject || '').trim();
    const category = TICKET_CATEGORIES.some((c) => c.id === body.category)
      ? body.category
      : 'general';
    const priority = TICKET_PRIORITIES.includes(body.priority) ? body.priority : 'normal';
    const text = String(body.message || '').trim();
    const sendToUser = String(body.send_to_user || '') === 'true' || body.send_to_user === true;

    if (!userId) return res.status(400).json({ error: 'Укажите пользователя' });
    if (!subject) return res.status(400).json({ error: 'Укажите тему обращения' });

    const userRes = await pool.query(
      `SELECT id, name, email, is_blocked FROM profiles WHERE id = $1`,
      [userId]
    );
    if (!userRes.rows[0]) return res.status(404).json({ error: 'Пользователь не найден' });

    if (req.file) {
      const sniff = sniffUploadedFile(req.file.path, req.file.originalname);
      if (!sniff.ok) {
        try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
        return res.status(400).json({ error: sniff.reason || 'Недопустимый файл' });
      }
    }

    const dueAt = slaDueAt(new Date(), priority);
    const { rows } = await pool.query(
      `INSERT INTO conversations
         (buyer_id, seller_id, conversation_type, is_support, subject,
          ticket_status, ticket_priority, ticket_category, assigned_operator_id, due_at)
       VALUES ($1, NULL, 'support', true, $2, 'open', $3, $4, $5, $6)
       RETURNING *`,
      [userId, subject, priority, category, req.user.id, dueAt]
    );
    const ticket = rows[0];

    let message = null;
    let attachment = null;
    if (text || req.file) {
      const inserted = await pool.query(
        `INSERT INTO messages (conversation_id, sender_id, sender_type, body, is_internal)
         VALUES ($1, $2, 'admin', $3, $4)
         RETURNING *`,
        [ticket.id, req.user.id, text, !sendToUser]
      );
      message = inserted.rows[0];

      if (req.file) {
        let filePath = `/uploads/${req.file.filename}`;
        if (!sendToUser) {
          const stored = storePrivateUpload(req.file);
          filePath = stored.filePath;
        }
        const mime = req.file.mimetype || 'application/octet-stream';
        const att = await pool.query(
          `INSERT INTO attachments (message_id, file_path, file_name, mime_type, size)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [message.id, filePath, req.file.originalname, mime, req.file.size]
        );
        attachment = mapAttachment(att.rows[0]);
      }
    }

    if (sendToUser) {
      await createNotification({
        userId,
        type: 'support',
        title: `Обращение в поддержку: ${subject}`,
        message: text || 'Сотрудник поддержки создал обращение по вашему вопросу',
        link: `/messages/${ticket.id}`,
      }).catch(() => {});
    }

    await logStaffAction({
      actor: req.user,
      action: 'ticket.create_on_behalf',
      entityType: 'ticket',
      entityId: ticket.id,
      details: { user_id: userId, subject, priority, category, send_to_user: sendToUser },
      ip: clientIp(req),
    });

    res.status(201).json({
      ticket: serializeTicket({ ...ticket, user_name: userRes.rows[0].name, user_email: userRes.rows[0].email }),
      message,
      attachment,
    });
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/support/tickets/:id
// Update status / priority / category / assignee with permission checks.
// ---------------------------------------------------------------------------
router.patch(
  '/tickets/:id',
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const perms = req.permissions;
    const client = await pool.connect();
    let updated;
    const auditEntries = [];
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `SELECT * FROM conversations WHERE id = $1 AND is_support = true FOR UPDATE`,
        [req.params.id]
      );
      const conv = rows[0];
      if (!conv) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Обращение не найдено' });
      }
      if (!canViewTicket(conv, req.user, perms)) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'Нет доступа к обращению' });
      }

      const isPrivileged = req.user.role === 'admin' || req.user.role === 'senior_operator';
      const isMine = conv.assigned_operator_id === req.user.id;
      if (!isPrivileged && conv.assigned_operator_id && !isMine) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'Обращение закреплено за другим оператором' });
      }

      const sets = [];
      const values = [];
      const assignedColumns = new Map();
      const set = (column, value) => {
        // PostgreSQL rejects two assignments to the same column, so a later
        // value (e.g. status changed implicitly by assignment and explicitly
        // in the same request) replaces the earlier one.
        const existing = assignedColumns.get(column);
        if (existing !== undefined) {
          values[existing] = value;
          return;
        }
        values.push(value);
        assignedColumns.set(column, values.length - 1);
        sets.push(`${column} = $${values.length}`);
      };

      // --- Assignee ---
      if (body.assigned_operator_id !== undefined) {
        const target = body.assigned_operator_id || null;
        if (target !== conv.assigned_operator_id) {
          if (!hasPermission(perms, 'tickets.assign')) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Нет права назначать обращения' });
          }
          if (target) {
            const t = await client.query(
              `SELECT id, role FROM profiles WHERE id = $1`,
              [target]
            );
            if (!t.rows[0] || !STAFF_ROLES.includes(t.rows[0].role)) {
              await client.query('ROLLBACK');
              return res.status(400).json({ error: 'Назначить можно только сотрудника поддержки' });
            }
          }
          if (!isPrivileged && target !== req.user.id) {
            if (!hasPermission(perms, 'tickets.transfer')) {
              await client.query('ROLLBACK');
              return res.status(403).json({ error: 'Оператор может назначить обращение только на себя' });
            }
          }
          if (!isPrivileged && conv.assigned_operator_id && !isMine
              && !hasPermission(perms, 'tickets.transfer')) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Обращение закреплено за другим оператором' });
          }
          set('assigned_operator_id', target);
          if (target && ['new', 'open'].includes(conv.ticket_status)) {
            set('ticket_status', 'in_progress');
          }
          auditEntries.push({
            action: target ? 'ticket.assign' : 'ticket.unassign',
            details: { from: conv.assigned_operator_id, to: target },
          });
        }
      }

      // --- Status ---
      if (body.status !== undefined) {
        const status = String(body.status);
        if (!TICKET_STATUSES.includes(status)) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Недопустимый статус' });
        }
        if (status !== conv.ticket_status) {
          const closing = ['resolved', 'closed'].includes(status);
          const reopening = ['resolved', 'closed'].includes(conv.ticket_status)
            && !['resolved', 'closed'].includes(status);
          if ((closing || reopening) && !hasPermission(perms, 'tickets.close')) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Нет права закрывать/переоткрывать обращения' });
          }
          set('ticket_status', status);
          if (status === 'resolved') set('resolved_at', new Date());
          if (status === 'closed') {
            set('closed_at', new Date());
            if (!conv.resolved_at) set('resolved_at', new Date());
          }
          if (reopening) {
            set('resolved_at', null);
            set('closed_at', null);
            if (!ACTIVE_TICKET_STATUSES.includes(status)) {
              // always an active status here
            }
            values.push(conv.reopened_count + 1);
            sets.push(`reopened_count = $${values.length}`);
          }
          auditEntries.push({ action: 'ticket.status', details: { from: conv.ticket_status, to: status } });
        }
      }

      // --- Priority ---
      if (body.priority !== undefined) {
        const priority = String(body.priority);
        if (!TICKET_PRIORITIES.includes(priority)) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Недопустимый приоритет' });
        }
        if (!hasPermission(perms, 'tickets.priority')) {
          await client.query('ROLLBACK');
          return res.status(403).json({ error: 'Нет права менять приоритет' });
        }
        if (priority !== conv.ticket_priority) {
          set('ticket_priority', priority);
          if (ACTIVE_TICKET_STATUSES.includes(conv.ticket_status)) {
            set('due_at', slaDueAt(conv.created_at, priority));
          }
          auditEntries.push({ action: 'ticket.priority', details: { from: conv.ticket_priority, to: priority } });
        }
      }

      // --- Category ---
      if (body.category !== undefined) {
        const category = String(body.category || 'general');
        if (category !== conv.ticket_category) {
          set('ticket_category', category);
          auditEntries.push({ action: 'ticket.category', details: { from: conv.ticket_category, to: category } });
        }
      }

      if (sets.length === 0) {
        await client.query('COMMIT');
        updated = conv;
      } else {
        values.push(req.params.id);
        const upd = await client.query(
          `UPDATE conversations SET ${sets.join(', ')} WHERE id = $${values.length} RETURNING *`,
          values
        );
        updated = upd.rows[0];

        for (const entry of auditEntries) {
          await logStaffAction({
            actor: req.user,
            action: entry.action,
            entityType: 'ticket',
            entityId: conv.id,
            details: entry.details,
            ip: clientIp(req),
            client,
          });
        }
        await client.query('COMMIT');
      }
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    } finally {
      client.release();
    }

    // Side effects after commit.
    if (body.assigned_operator_id && updated.assigned_operator_id
        && updated.assigned_operator_id !== req.user.id) {
      createNotification({
        userId: updated.assigned_operator_id,
        type: 'support',
        title: 'Вам назначено обращение',
        message: updated.subject || 'Обращение поддержки',
        link: `/support/tickets/${updated.id}`,
      }).catch(() => {});
    }
    if (['resolved', 'closed'].includes(updated.ticket_status)
        && body.status !== undefined && updated.buyer_id) {
      createNotification({
        userId: updated.buyer_id,
        type: 'support',
        title: updated.ticket_status === 'closed' ? 'Обращение закрыто' : 'Обращение решено',
        message: updated.subject || '',
        link: `/messages/${updated.id}`,
      }).catch(() => {});
    }

    res.json({ ticket: serializeTicket(updated) });
  })
);

// ---------------------------------------------------------------------------
// POST /api/support/tickets/:id/notes
// Staff-only internal note with an optional private attachment.
// ---------------------------------------------------------------------------
router.post(
  '/tickets/:id/notes',
  requirePermission('tickets.internal_note'),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const bodyText = String((req.body || {}).body || '').trim();

    const { rows } = await pool.query(
      `SELECT * FROM conversations WHERE id = $1 AND is_support = true`,
      [req.params.id]
    );
    const ticket = rows[0];
    if (!ticket) return res.status(404).json({ error: 'Обращение не найдено' });
    if (!canViewTicket(ticket, req.user, req.permissions)) {
      return res.status(403).json({ error: 'Нет доступа к обращению' });
    }

    if (!bodyText && !req.file) {
      return res.status(400).json({ error: 'Заметка пустая' });
    }

    if (req.file) {
      const sniff = sniffUploadedFile(req.file.path, req.file.originalname);
      if (!sniff.ok) {
        try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
        return res.status(400).json({ error: sniff.reason || 'Недопустимый файл' });
      }
    }

    const { rows: noteRows } = await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, sender_type, body, is_internal)
       VALUES ($1, $2, 'admin', $3, true) RETURNING *`,
      [req.params.id, req.user.id, bodyText]
    );
    const note = noteRows[0];

    let attachment = null;
    if (req.file) {
      const stored = storePrivateUpload(req.file);
      const att = await pool.query(
        `INSERT INTO attachments (message_id, file_path, file_name, mime_type, size)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [note.id, stored.filePath, req.file.originalname, req.file.mimetype || '', req.file.size]
      );
      attachment = mapAttachment(att.rows[0]);
    }

    await logStaffAction({
      actor: req.user,
      action: 'ticket.internal_note',
      entityType: 'ticket',
      entityId: req.params.id,
      details: { has_attachment: Boolean(req.file), length: bodyText.length },
      ip: clientIp(req),
    });

    res.status(201).json({ note: { ...note, attachments: attachment ? [attachment] : [] } });
  })
);

// ---------------------------------------------------------------------------
// GET /api/support/attachments/:id
// Serves staff-only attachments; public ones are returned as a URL.
// ---------------------------------------------------------------------------
router.get(
  '/attachments/:id',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT a.*, m.conversation_id, m.is_internal
         FROM attachments a
         JOIN messages m ON m.id = a.message_id
        WHERE a.id = $1`,
      [req.params.id]
    );
    const att = rows[0];
    if (!att) return res.status(404).json({ error: 'Вложение не найдено' });

    const { rows: convRows } = await pool.query(
      `SELECT * FROM conversations WHERE id = $1`,
      [att.conversation_id]
    );
    const conv = convRows[0];
    if (!conv || !canViewTicket(conv, req.user, req.permissions)) {
      return res.status(403).json({ error: 'Нет доступа к вложению' });
    }

    if (!String(att.file_path).startsWith('private/')) {
      return res.json({ url: att.file_path, private: false });
    }

    const fileName = path.basename(att.file_path);
    const absPath = path.join(PRIVATE_SUPPORT_DIR, fileName);
    if (!absPath.startsWith(path.resolve(PRIVATE_SUPPORT_DIR))) {
      return res.status(400).json({ error: 'Некорректный путь' });
    }
    if (!fs.existsSync(absPath)) return res.status(404).json({ error: 'Файл не найден' });

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Content-Type', att.mime_type || 'application/octet-stream');
    const inline = /^(image|audio|video)\//.test(att.mime_type || '') || att.mime_type === 'application/pdf';
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(att.file_name || fileName)}`
    );
    fs.createReadStream(absPath).pipe(res);
  })
);

// ---------------------------------------------------------------------------
// GET /api/support/users/search?q=
// ---------------------------------------------------------------------------
router.get(
  '/users/search',
  requirePermission('users.view'),
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim();
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const offset = (page - 1) * limit;

    const params = [];
    let where = '';
    if (q) {
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q)) {
        params.push(q);
        where = `WHERE id = $1`;
      } else {
        params.push(`%${q}%`);
        where = `WHERE (name ILIKE $1 OR email ILIKE $1 OR phone ILIKE $1
                   OR business_name ILIKE $1 OR id::text ILIKE $1)`;
      }
    }
    const filterParams = [...params];
    params.push(limit, offset);
    const { rows } = await pool.query(
      `SELECT id, name, email, phone, role, avatar, balance, held_amount,
              is_blocked, business_name, created_at
         FROM profiles
         ${where}
        ORDER BY created_at DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    const totalRes = await pool.query(
      `SELECT count(*)::int AS total FROM profiles ${where}`,
      filterParams
    );
    res.json({ users: rows, total: totalRes.rows[0]?.total ?? 0, page, limit });
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/support/users/:id
// Administrator edit of a user's profile fields (users.manage).
// ---------------------------------------------------------------------------
router.patch(
  '/users/:id',
  requirePermission('users.manage'),
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const updates = {};

    if (body.name !== undefined) {
      const name = String(body.name).trim();
      if (!name || name.length > 120) {
        return res.status(400).json({ error: 'Некорректное имя' });
      }
      updates.name = name;
    }
    if (body.email !== undefined) {
      const email = String(body.email).trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200) {
        return res.status(400).json({ error: 'Некорректный email' });
      }
      const duplicate = await pool.query(
        `SELECT id FROM profiles WHERE lower(email) = $1 AND id <> $2`,
        [email, req.params.id]
      );
      if (duplicate.rows.length) {
        return res.status(409).json({ error: 'Email уже используется' });
      }
      updates.email = email;
    }
    if (body.phone !== undefined) {
      const phone = String(body.phone || '').trim();
      if (phone.length > 40) return res.status(400).json({ error: 'Некорректный телефон' });
      updates.phone = phone || null;
    }
    if (body.business_name !== undefined) {
      const businessName = String(body.business_name || '').trim();
      if (businessName.length > 200) {
        return res.status(400).json({ error: 'Слишком длинное название' });
      }
      updates.business_name = businessName || null;
    }

    const fields = Object.keys(updates);
    if (fields.length === 0) {
      return res.status(400).json({ error: 'Нет полей для обновления' });
    }

    const client = await pool.connect();
    let before;
    let after;
    try {
      await client.query('BEGIN');
      const current = await client.query(
        `SELECT id, name, email, phone, business_name FROM profiles WHERE id = $1 FOR UPDATE`,
        [req.params.id]
      );
      if (!current.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Пользователь не найден' });
      }
      before = current.rows[0];

      const setSql = fields.map((field, index) => `${field} = $${index + 1}`).join(', ');
      const values = fields.map((field) => updates[field]);
      values.push(req.params.id);
      const updated = await client.query(
        `UPDATE profiles SET ${setSql}
          WHERE id = $${values.length}
          RETURNING id, email, name, phone, role, business_name, avatar, is_blocked,
                    balance, held_amount, bonus_balance, created_at`,
        values
      );
      after = updated.rows[0];

      await logStaffAction({
        actor: req.user,
        action: 'user.profile_edit',
        entityType: 'user',
        entityId: req.params.id,
        details: { before, changes: updates },
        ip: clientIp(req),
        client,
      });
      await client.query('COMMIT');
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    } finally {
      client.release();
    }

    res.json({ user: after });
  })
);

// ---------------------------------------------------------------------------
// GET /api/support/users/:id/overview
// ---------------------------------------------------------------------------
router.get(
  '/users/:id/overview',
  requirePermission('users.view'),
  asyncHandler(async (req, res) => {
    const userId = req.params.id;
    const profileRes = await pool.query(
      `SELECT id, email, name, phone, role, business_name, business_logo, business_description,
              is_blocked, blocked_at, blocked_reason, created_at, email_verified, phone_verified,
              balance, held_amount, bonus_balance, rating, verified, avatar, birthday
         FROM profiles WHERE id = $1`,
      [userId]
    );
    const user = profileRes.rows[0];
    if (!user) return res.status(404).json({ error: 'Пользователь не найден' });

    const [companies, counts, payments, ledger, tickets, listings, requests, staffActions] =
      await Promise.all([
        pool.query(
          `SELECT id, name, slug, logo, status, is_verified, is_active, created_at
             FROM companies WHERE user_id = $1 ORDER BY created_at DESC`,
          [userId]
        ),
        pool.query(
          `SELECT
             (SELECT count(*)::int FROM listings WHERE user_id = $1) AS listings_total,
             (SELECT count(*)::int FROM listings WHERE user_id = $1 AND status IN ('active','boosted')) AS listings_active,
             (SELECT count(*)::int FROM conversations WHERE is_support AND buyer_id = $1) AS tickets_total,
             (SELECT count(*)::int FROM conversations WHERE is_support AND buyer_id = $1
                AND ticket_status NOT IN ('resolved','closed')) AS tickets_open,
             (SELECT count(*)::int FROM orders WHERE buyer_id = $1) AS purchases,
             (SELECT count(*)::int FROM orders WHERE seller_id = $1) AS sales,
             (SELECT count(*)::int FROM reviews WHERE target_user_id = $1) AS reviews_received,
             (SELECT count(*)::int FROM complaints WHERE target_user_id = $1 AND status = 'open') AS complaints_open,
             (SELECT count(*)::int FROM sessions WHERE user_id = $1
                AND revoked_at IS NULL AND expires_at > now()) AS active_sessions,
             (SELECT count(*)::int FROM payment_transactions WHERE user_id = $1 AND status = 'paid') AS payments_paid,
             (SELECT COALESCE(sum(amount), 0)::numeric FROM payment_transactions
                WHERE user_id = $1 AND status = 'paid') AS payments_total,
             (SELECT count(*)::int FROM admin_requests WHERE target_user_id = $1) AS admin_requests`,
          [userId]
        ),
        pool.query(
          `SELECT id, amount, status, type, description, created_at, paid_at
             FROM payment_transactions WHERE user_id = $1
            ORDER BY created_at DESC LIMIT 10`,
          [userId]
        ),
        pool.query(
          `SELECT id, type, amount, status, reference, comment, created_at
             FROM order_transactions
            WHERE from_user_id = $1 OR to_user_id = $1
            ORDER BY created_at DESC LIMIT 10`,
          [userId]
        ),
        pool.query(
          `SELECT c.id, c.subject, c.ticket_status, c.ticket_priority, c.created_at,
                  c.assigned_operator_id, op.name AS operator_name
             FROM conversations c
             LEFT JOIN profiles op ON op.id = c.assigned_operator_id
            WHERE c.is_support AND c.buyer_id = $1
            ORDER BY c.created_at DESC LIMIT 10`,
          [userId]
        ),
        pool.query(
          `SELECT l.id, l.title, l.slug, l.price, l.currency, l.status, l.images,
                  l.city, l.views_count, l.created_at
             FROM listings l WHERE l.user_id = $1
            ORDER BY l.created_at DESC LIMIT 10`,
          [userId]
        ),
        pool.query(
          `SELECT ar.id, ar.action_type, ar.status, ar.amount, ar.reason, ar.created_at,
                  t.subject AS ticket_subject
             FROM admin_requests ar
             LEFT JOIN conversations t ON t.id = ar.ticket_id
            WHERE ar.target_user_id = $1
            ORDER BY ar.created_at DESC LIMIT 5`,
          [userId]
        ),
        pool.query(
          `SELECT a.id, a.action, a.details, a.created_at, p.name AS actor_name
             FROM staff_audit_log a
             LEFT JOIN profiles p ON p.id = a.actor_id
            WHERE a.entity_type = 'user' AND a.entity_id = $1
            ORDER BY a.created_at DESC LIMIT 10`,
          [userId]
        ),
      ]);

    res.json({
      user,
      companies: companies.rows,
      counts: counts.rows[0],
      recent_payments: payments.rows,
      recent_ledger: ledger.rows,
      recent_tickets: tickets.rows.map((t) => ({ ...t, ticket_number: ticketNumber(t) })),
      recent_listings: listings.rows,
      recent_admin_requests: requests.rows,
      staff_actions: staffActions.rows,
    });
  })
);

// ---------------------------------------------------------------------------
// GET /api/support/users/:id/finance
// ---------------------------------------------------------------------------
router.get(
  '/users/:id/finance',
  requirePermission('payments.view'),
  asyncHandler(async (req, res) => {
    const userId = req.params.id;
    const profileRes = await pool.query(
      `SELECT id, name, email, balance, held_amount, bonus_balance FROM profiles WHERE id = $1`,
      [userId]
    );
    if (!profileRes.rows[0]) return res.status(404).json({ error: 'Пользователь не найден' });

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const offset = (page - 1) * limit;

    const [payments, paymentsCount, ledger, ledgerCount, services, promos] = await Promise.all([
      pool.query(
        `SELECT id, amount, status, type, description, created_at, paid_at, refunded_at, provider_id
           FROM payment_transactions WHERE user_id = $1
          ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
        [userId, limit, offset]
      ),
      pool.query(`SELECT count(*)::int AS total FROM payment_transactions WHERE user_id = $1`, [userId]),
      pool.query(
        `SELECT id, order_id, type, amount, status, reference, comment, created_at
           FROM order_transactions
          WHERE from_user_id = $1 OR to_user_id = $1
          ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
        [userId, limit, offset]
      ),
      pool.query(
        `SELECT count(*)::int AS total FROM order_transactions WHERE from_user_id = $1 OR to_user_id = $1`,
        [userId]
      ),
      pool.query(
        `SELECT uso.id, uso.status, uso.price, uso.starts_at, uso.expires_at,
                ps.name AS service_name, l.title AS listing_title
           FROM user_service_orders uso
           LEFT JOIN paid_services ps ON ps.id = uso.service_id
           LEFT JOIN listings l ON l.id = uso.listing_id
          WHERE uso.user_id = $1 ORDER BY uso.created_at DESC LIMIT 20`,
        [userId]
      ),
      pool.query(
        `SELECT pr.amount, pr.used_at, pc.name AS campaign_name, pc.code
           FROM promo_redemptions pr
           LEFT JOIN promo_campaigns pc ON pc.id = pr.campaign_id
          WHERE pr.user_id = $1 ORDER BY pr.used_at DESC LIMIT 20`,
        [userId]
      ),
    ]);

    res.json({
      user: profileRes.rows[0],
      payments: payments.rows,
      payments_total: paymentsCount.rows[0]?.total ?? 0,
      ledger: ledger.rows,
      ledger_total: ledgerCount.rows[0]?.total ?? 0,
      service_orders: services.rows,
      promo_redemptions: promos.rows,
      page,
      limit,
    });
  })
);

// ---------------------------------------------------------------------------
// GET /api/support/users/:id/tickets
// ---------------------------------------------------------------------------
router.get(
  '/users/:id/tickets',
  requirePermission('users.view'),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `${TICKET_SELECT} AND c.buyer_id = $1 ORDER BY c.created_at DESC LIMIT 100`,
      [req.params.id]
    );
    res.json({ tickets: rows.map(serializeTicket) });
  })
);

// ---------------------------------------------------------------------------
// GET /api/support/users/:id/listings
// ---------------------------------------------------------------------------
router.get(
  '/users/:id/listings',
  requirePermission('users.view'),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, title, slug, price, currency, status, images, city, views_count, created_at
         FROM listings WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [req.params.id]
    );
    res.json({ listings: rows });
  })
);

// ---------------------------------------------------------------------------
// GET /api/support/listings
// ---------------------------------------------------------------------------
router.get(
  '/listings',
  requirePermission('listings.view'),
  asyncHandler(async (req, res) => {
    const params = [];
    const where = [];
    const q = String(req.query.q || '').trim();
    if (q) {
      params.push(`%${q}%`);
      params.push(`%${q}%`);
      params.push(`%${q}%`);
      where.push(`(l.title ILIKE $1 OR p.name ILIKE $2 OR p.email ILIKE $3 OR l.id::text ILIKE $1)`);
    }
    const status = String(req.query.status || '').trim();
    if (status && status !== 'all') {
      params.push(status.split(',').map((s) => s.trim()));
      where.push(`l.status = ANY($${params.length})`);
    }
    const categoryId = String(req.query.category_id || '').trim();
    if (categoryId) {
      params.push(categoryId);
      where.push(`l.category_id = $${params.length}`);
    }
    const userId = String(req.query.user_id || '').trim();
    if (userId) {
      params.push(userId);
      where.push(`l.user_id = $${params.length}`);
    }
    const companyId = String(req.query.company_id || '').trim();
    if (companyId) {
      params.push(companyId);
      where.push(`l.company_id = $${params.length}`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const offset = (page - 1) * limit;

    const countRes = await pool.query(
      `SELECT count(*)::int AS total
         FROM listings l LEFT JOIN profiles p ON p.id = l.user_id ${whereSql}`,
      params
    );
    const { rows } = await pool.query(
      `SELECT l.id, l.title, l.slug, l.price, l.currency, l.status, l.images,
              l.city, l.views_count, l.is_featured, l.is_urgent, l.created_at,
              l.user_id, p.name AS user_name, p.email AS user_email,
              cat.name AS category_name, comp.name AS company_name
         FROM listings l
         LEFT JOIN profiles p ON p.id = l.user_id
         LEFT JOIN categories cat ON cat.id = l.category_id
         LEFT JOIN companies comp ON comp.id = l.company_id
         ${whereSql}
        ORDER BY l.created_at DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );
    res.json({ listings: rows, total: countRes.rows[0]?.total ?? 0, page, limit });
  })
);

// ---------------------------------------------------------------------------
// GET /api/support/listings/:id
// ---------------------------------------------------------------------------
router.get(
  '/listings/:id',
  requirePermission('listings.view'),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT l.*, p.name AS user_name, p.email AS user_email, p.phone AS user_phone,
              p.is_blocked AS user_blocked, cat.name AS category_name,
              comp.name AS company_name, comp.slug AS company_slug
         FROM listings l
         LEFT JOIN profiles p ON p.id = l.user_id
         LEFT JOIN categories cat ON cat.id = l.category_id
         LEFT JOIN companies comp ON comp.id = l.company_id
        WHERE l.id = $1`,
      [req.params.id]
    );
    const listing = rows[0];
    if (!listing) return res.status(404).json({ error: 'Объявление не найдено' });

    const [events, complaints, services] = await Promise.all([
      pool.query(
        `SELECT e.id, e.from_status, e.to_status, e.reason, e.created_at, p.name AS actor_name
           FROM listing_moderation_events e
           LEFT JOIN profiles p ON p.id = e.actor_id
          WHERE e.listing_id = $1 ORDER BY e.created_at DESC LIMIT 50`,
        [req.params.id]
      ),
      pool.query(
        `SELECT id, reason, status, created_at, moderator_comment, moderation_action
           FROM complaints
          WHERE listing_id = $1 OR target_listing_id = $1
          ORDER BY created_at DESC LIMIT 50`,
        [req.params.id]
      ),
      pool.query(
        `SELECT uso.id, uso.status, uso.price, uso.expires_at, ps.name AS service_name
           FROM user_service_orders uso
           LEFT JOIN paid_services ps ON ps.id = uso.service_id
          WHERE uso.listing_id = $1 ORDER BY uso.created_at DESC LIMIT 20`,
        [req.params.id]
      ),
    ]);

    res.json({
      listing,
      moderation_events: events.rows,
      complaints: complaints.rows,
      service_orders: services.rows,
    });
  })
);

// ---------------------------------------------------------------------------
// POST /api/support/listings/:id/status
// ---------------------------------------------------------------------------
router.post(
  '/listings/:id/status',
  requirePermission('listings.moderate'),
  asyncHandler(async (req, res) => {
    const { status, reason = '' } = req.body || {};
    const operatorStatuses = ['active', 'pending', 'blocked', 'rejected'];
    if (!operatorStatuses.includes(status)) {
      return res.status(400).json({ error: `Доступные статусы: ${operatorStatuses.join(', ')}` });
    }
    if (['blocked', 'rejected'].includes(status) && !String(reason).trim()) {
      return res.status(400).json({ error: 'Укажите причину' });
    }

    const client = await pool.connect();
    let listing;
    let fromStatus;
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `SELECT id, title, status, user_id FROM listings WHERE id = $1 FOR UPDATE`,
        [req.params.id]
      );
      listing = rows[0];
      if (!listing) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Объявление не найдено' });
      }
      fromStatus = listing.status;
      if (fromStatus !== status) {
        await client.query(
          `UPDATE listings SET status = $1, updated_at = now() WHERE id = $2`,
          [status, listing.id]
        );
        await client.query(
          `INSERT INTO listing_moderation_events (listing_id, from_status, to_status, actor_id, reason)
           VALUES ($1, $2, $3, $4, $5)`,
          [listing.id, fromStatus, status, req.user.id, String(reason).trim()]
        );
        await logStaffAction({
          actor: req.user,
          action: 'listing.status',
          entityType: 'listing',
          entityId: listing.id,
          details: { from: fromStatus, to: status, reason: String(reason).trim() },
          ip: clientIp(req),
          client,
        });
      }
      await client.query('COMMIT');
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    } finally {
      client.release();
    }

    if (listing.user_id && fromStatus !== status) {
      const reasonText = String(reason).trim();
      const title = status === 'active'
        ? (fromStatus === 'pending' ? 'Объявление одобрено' : 'Объявление восстановлено')
        : status === 'rejected'
          ? 'Объявление отклонено'
          : status === 'blocked'
            ? 'Объявление заблокировано'
            : status === 'pending'
              ? 'Объявление отправлено на модерацию'
              : 'Статус объявления изменён';
      // Awaited: the owner must get the in-app row and the WebSocket event
      // before the moderator's request completes (push is fire-and-forget
      // inside createNotification).
      await createNotification({
        userId: listing.user_id,
        type: 'moderation',
        title,
        message: reasonText.length > 0
            ? `«${listing.title}». Причина: ${reasonText}`
            : `«${listing.title}»`,
        link: `/product/${listing.id}`,
      }).catch((err) => console.error('[support] listing status notify:', err.message));
    }

    res.json({ listing: { ...listing, status }, previous_status: fromStatus });
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/support/listings/:id
// Correct the fields support is allowed to edit. The column whitelist is
// fixed in code, so no request value can reach the SQL identifiers.
// ---------------------------------------------------------------------------
router.patch(
  '/listings/:id',
  requirePermission('listings.moderate'),
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const updates = {};
    if (body.title !== undefined) {
      const title = String(body.title).trim();
      if (!title || title.length > 200) {
        return res.status(400).json({ error: 'Некорректный заголовок' });
      }
      updates.title = title;
    }
    if (body.description !== undefined) {
      const description = String(body.description).trim();
      if (description.length > 10000) {
        return res.status(400).json({ error: 'Слишком длинное описание' });
      }
      updates.description = description;
    }
    if (body.price !== undefined) {
      const price = Number(body.price);
      if (!Number.isFinite(price) || price < 0) {
        return res.status(400).json({ error: 'Некорректная цена' });
      }
      updates.price = Math.round(price * 100) / 100;
    }

    const fields = Object.keys(updates);
    if (fields.length === 0) {
      return res.status(400).json({ error: 'Нет полей для обновления' });
    }

    const client = await pool.connect();
    let before;
    let after;
    try {
      await client.query('BEGIN');
      const current = await client.query(
        `SELECT id, title, description, price FROM listings WHERE id = $1 FOR UPDATE`,
        [req.params.id]
      );
      if (!current.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Объявление не найдено' });
      }
      before = current.rows[0];

      const setSql = fields.map((field, index) => `${field} = $${index + 1}`).join(', ');
      const values = fields.map((field) => updates[field]);
      values.push(req.params.id);
      const updated = await client.query(
        `UPDATE listings SET ${setSql}, updated_at = now()
          WHERE id = $${values.length}
          RETURNING id, title, description, price, status, user_id`,
        values
      );
      after = updated.rows[0];

      await logStaffAction({
        actor: req.user,
        action: 'listing.edit',
        entityType: 'listing',
        entityId: req.params.id,
        details: {
          before: { title: before.title, price: before.price },
          after: { title: after.title, price: after.price },
        },
        ip: clientIp(req),
        client,
      });
      await client.query('COMMIT');
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    } finally {
      client.release();
    }

    res.json({ listing: after });
  })
);

// ---------------------------------------------------------------------------
// DELETE /api/support/listings/:id
// body: { reason }  — required; the owner is notified immediately.
// ---------------------------------------------------------------------------
router.delete(
  '/listings/:id',
  requirePermission('listings.delete'),
  asyncHandler(async (req, res) => {
    const reason = String((req.body || {}).reason || req.query.reason || '').trim();
    if (reason.length < 3) {
      return res.status(400).json({ error: 'Укажите причину удаления' });
    }

    const client = await pool.connect();
    let deleted;
    try {
      await client.query('BEGIN');
      const current = await client.query(
        `SELECT id, title, user_id, status FROM listings WHERE id = $1 FOR UPDATE`,
        [req.params.id]
      );
      if (!current.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Объявление не найдено' });
      }
      deleted = current.rows[0];
      await client.query(`DELETE FROM listings WHERE id = $1`, [req.params.id]);
      await logStaffAction({
        actor: req.user,
        action: 'listing.delete',
        entityType: 'listing',
        entityId: deleted.id,
        details: {
          title: deleted.title,
          user_id: deleted.user_id,
          status: deleted.status,
          reason,
        },
        ip: clientIp(req),
        client,
      });
      await client.query('COMMIT');
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    } finally {
      client.release();
    }

    if (deleted.user_id) {
      // Awaited so the owner sees the reason right away.
      await createNotification({
        userId: deleted.user_id,
        type: 'moderation',
        title: 'Объявление удалено',
        message: `«${deleted.title}». Причина: ${reason}`,
        link: '/',
      }).catch((err) => console.error('[support] listing delete notify:', err.message));
    }

    res.json({ ok: true, deleted });
  })
);

// ---------------------------------------------------------------------------
// GET /api/support/payments
// ---------------------------------------------------------------------------
router.get(
  '/payments',
  requirePermission('payments.view'),
  asyncHandler(async (req, res) => {
    const params = [];
    const where = [];
    const q = String(req.query.q || '').trim();
    if (q) {
      params.push(`%${q}%`);
      params.push(`%${q}%`);
      params.push(`%${q}%`);
      where.push(`(p.id::text ILIKE $1 OR u.name ILIKE $2 OR u.email ILIKE $3 OR u.phone ILIKE $3)`);
    }
    const status = String(req.query.status || '').trim();
    if (status && status !== 'all') {
      params.push(status.split(',').map((s) => s.trim()));
      where.push(`p.status = ANY($${params.length})`);
    }
    const type = String(req.query.type || '').trim();
    if (type) {
      params.push(type);
      where.push(`p.type = $${params.length}`);
    }
    const userId = String(req.query.user_id || '').trim();
    if (userId) {
      params.push(userId);
      where.push(`p.user_id = $${params.length}`);
    }
    const from = String(req.query.from || '').trim();
    if (from) {
      params.push(from);
      where.push(`p.created_at >= $${params.length}::timestamptz`);
    }
    const to = String(req.query.to || '').trim();
    if (to) {
      params.push(to);
      where.push(`p.created_at < ($${params.length}::timestamptz + interval '1 day')`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const offset = (page - 1) * limit;

    const countRes = await pool.query(
      `SELECT count(*)::int AS total
         FROM payment_transactions p LEFT JOIN profiles u ON u.id = p.user_id ${whereSql}`,
      params
    );
    const { rows } = await pool.query(
      `SELECT p.id, p.user_id, p.amount, p.currency, p.status, p.type, p.description,
              p.created_at, p.paid_at, p.refunded_at, p.external_id,
              u.name AS user_name, u.email AS user_email
         FROM payment_transactions p
         LEFT JOIN profiles u ON u.id = p.user_id
         ${whereSql}
        ORDER BY p.created_at DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );
    res.json({ payments: rows, total: countRes.rows[0]?.total ?? 0, page, limit });
  })
);

// ---------------------------------------------------------------------------
// GET /api/support/payments/:id
// ---------------------------------------------------------------------------
router.get(
  '/payments/:id',
  requirePermission('payments.view'),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT p.*, u.name AS user_name, u.email AS user_email, u.phone AS user_phone,
              u.balance AS user_balance, u.is_blocked AS user_blocked
         FROM payment_transactions p
         LEFT JOIN profiles u ON u.id = p.user_id
        WHERE p.id = $1`,
      [req.params.id]
    );
    const payment = rows[0];
    if (!payment) return res.status(404).json({ error: 'Платёж не найден' });

    const [ledger, requests] = await Promise.all([
      pool.query(
        `SELECT id, type, amount, status, reference, comment, created_at
           FROM order_transactions
          WHERE reference = $1 OR reference = $2
          ORDER BY created_at DESC`,
        [payment.id, `refund:${payment.id}`]
      ),
      pool.query(
        `SELECT id, action_type, status, reason, created_at, requested_by, reviewed_by
           FROM admin_requests WHERE payment_id = $1 ORDER BY created_at DESC`,
        [payment.id]
      ),
    ]);

    res.json({ payment, ledger: ledger.rows, admin_requests: requests.rows });
  })
);

// ---------------------------------------------------------------------------
// POST /api/support/payments/:id/refund
// Administrator-only direct refund (the audited path for requests is
// /api/admin-requests, which operators use).
// ---------------------------------------------------------------------------
router.post(
  '/payments/:id/refund',
  requirePermission('payments.manual'),
  asyncHandler(async (req, res) => {
    const result = await refundPayment(req.params.id);
    await logStaffAction({
      actor: req.user,
      action: 'payment.refund',
      entityType: 'payment',
      entityId: req.params.id,
      details: { result: result ? { status: result.status, amount: result.amount } : null },
      ip: clientIp(req),
    });
    res.json({ payment: result });
  })
);

// ---------------------------------------------------------------------------
// Staff directory / role management
// ---------------------------------------------------------------------------

// GET /api/support/staff
router.get(
  '/staff',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT p.id, p.name, p.email, p.role, p.avatar, p.is_blocked, p.created_at,
              o.grants, o.revokes,
              (SELECT count(*)::int FROM conversations c
                WHERE c.is_support AND c.assigned_operator_id = p.id
                  AND c.ticket_status NOT IN ('resolved','closed')) AS open_tickets
         FROM profiles p
         LEFT JOIN staff_permission_overrides o ON o.profile_id = p.id
        WHERE p.role IN ('admin','operator','senior_operator')
        ORDER BY p.role, p.name`
    );
    res.json({ staff: rows });
  })
);

// PATCH /api/support/staff/:id  (admin only)
router.patch(
  '/staff/:id',
  requirePermission('staff.manage'),
  asyncHandler(async (req, res) => {
    const { role, grants, revokes } = req.body || {};
    const targetId = req.params.id;
    if (targetId === req.user.id && role !== undefined && role !== req.user.role) {
      return res.status(400).json({ error: 'Нельзя изменить собственную роль' });
    }
    const validRoles = ['user', 'operator', 'senior_operator', 'admin'];
    if (role !== undefined && !validRoles.includes(role)) {
      return res.status(400).json({ error: `role: ${validRoles.join(' / ')}` });
    }
    for (const list of [grants, revokes]) {
      if (list !== undefined) {
        if (!Array.isArray(list) || list.some((p) => !(p in PERMISSION_CATALOG))) {
          return res.status(400).json({ error: 'Недопустимое разрешение' });
        }
      }
    }

    const targetRes = await pool.query(`SELECT id, role, name FROM profiles WHERE id = $1`, [targetId]);
    const target = targetRes.rows[0];
    if (!target) return res.status(404).json({ error: 'Сотрудник не найден' });

    if (target.role === 'admin' && role !== undefined && role !== 'admin') {
      const admins = await pool.query(
        `SELECT count(*)::int AS count FROM profiles WHERE role = 'admin' AND is_blocked = false`
      );
      if ((admins.rows[0]?.count ?? 0) <= 1) {
        return res.status(400).json({ error: 'Нельзя снять роль с последнего администратора' });
      }
    }

    if (role !== undefined) {
      await pool.query(`UPDATE profiles SET role = $1 WHERE id = $2`, [role, targetId]);
    }
    if (grants !== undefined || revokes !== undefined) {
      await pool.query(
        `INSERT INTO staff_permission_overrides (profile_id, grants, revokes, updated_by, updated_at)
         VALUES ($1, COALESCE($2, '[]'::jsonb), COALESCE($3, '[]'::jsonb), $4, now())
         ON CONFLICT (profile_id) DO UPDATE
           SET grants = COALESCE($2, staff_permission_overrides.grants),
               revokes = COALESCE($3, staff_permission_overrides.revokes),
               updated_by = $4,
               updated_at = now()`,
        [
          targetId,
          grants !== undefined ? JSON.stringify(grants) : null,
          revokes !== undefined ? JSON.stringify(revokes) : null,
          req.user.id,
        ]
      );
    }

    invalidatePermissions(targetId);
    disconnectUser(targetId);

    await logStaffAction({
      actor: req.user,
      action: 'staff.update',
      entityType: 'staff',
      entityId: targetId,
      details: { role, grants, revokes, previous_role: target.role },
      ip: clientIp(req),
    });

    const { rows } = await pool.query(
      `SELECT p.id, p.name, p.email, p.role, p.is_blocked, o.grants, o.revokes
         FROM profiles p LEFT JOIN staff_permission_overrides o ON o.profile_id = p.id
        WHERE p.id = $1`,
      [targetId]
    );
    res.json({ staff: rows[0] });
  })
);

// GET /api/support/staff/stats  (senior operator / admin)
router.get(
  '/staff/stats',
  requirePermission('staff.stats'),
  asyncHandler(async (req, res) => {
    const from = String(req.query.from || '').trim() || null;
    const to = String(req.query.to || '').trim() || null;
    const fromTs = from || new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
    const toTs = to || null;

    const { rows } = await pool.query(
      `SELECT p.id, p.name, p.email, p.role,
              count(c.id) FILTER (WHERE c.assigned_operator_id = p.id
                AND c.created_at >= $1::timestamptz
                AND ($2::timestamptz IS NULL OR c.created_at < $2::timestamptz + interval '1 day'))::int AS assigned,
              count(c.id) FILTER (WHERE c.assigned_operator_id = p.id
                AND c.resolved_at >= $1::timestamptz
                AND ($2::timestamptz IS NULL OR c.resolved_at < $2::timestamptz + interval '1 day'))::int AS resolved,
              count(c.id) FILTER (WHERE c.assigned_operator_id = p.id
                AND c.ticket_status NOT IN ('resolved','closed'))::int AS open_now,
              COALESCE(round(avg(extract(epoch FROM (c.first_response_at - c.created_at)) / 60)
                FILTER (WHERE c.assigned_operator_id = p.id
                  AND c.first_response_at >= $1::timestamptz))::int, 0) AS avg_first_response_min,
              COALESCE(round(avg(extract(epoch FROM (c.resolved_at - c.created_at)) / 60)
                FILTER (WHERE c.assigned_operator_id = p.id
                  AND c.resolved_at >= $1::timestamptz))::int, 0) AS avg_resolution_min
         FROM profiles p
         LEFT JOIN conversations c ON c.is_support = true AND c.assigned_operator_id = p.id
        WHERE p.role IN ('admin','operator','senior_operator')
        GROUP BY p.id
        ORDER BY p.role, p.name`,
      [fromTs, toTs]
    );
    res.json({ stats: rows, from: fromTs, to: toTs });
  })
);

// ---------------------------------------------------------------------------
// GET /api/support/audit
// ---------------------------------------------------------------------------
router.get(
  '/audit',
  requirePermission('audit.view'),
  asyncHandler(async (req, res) => {
    const params = [];
    const where = [];
    const actorId = String(req.query.actor_id || '').trim();
    if (actorId) {
      params.push(actorId);
      where.push(`a.actor_id = $${params.length}`);
    }
    const action = String(req.query.action || '').trim();
    if (action) {
      params.push(`%${action}%`);
      where.push(`a.action ILIKE $${params.length}`);
    }
    const entityType = String(req.query.entity_type || '').trim();
    if (entityType) {
      params.push(entityType);
      where.push(`a.entity_type = $${params.length}`);
    }
    const entityId = String(req.query.entity_id || '').trim();
    if (entityId) {
      params.push(entityId);
      where.push(`a.entity_id = $${params.length}`);
    }
    const from = String(req.query.from || '').trim();
    if (from) {
      params.push(from);
      where.push(`a.created_at >= $${params.length}::timestamptz`);
    }
    const to = String(req.query.to || '').trim();
    if (to) {
      params.push(to);
      where.push(`a.created_at < ($${params.length}::timestamptz + interval '1 day')`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const offset = (page - 1) * limit;

    const countRes = await pool.query(
      `SELECT count(*)::int AS total FROM staff_audit_log a ${whereSql}`,
      params
    );
    const { rows } = await pool.query(
      `SELECT a.*, p.name AS actor_name, p.email AS actor_email
         FROM staff_audit_log a
         LEFT JOIN profiles p ON p.id = a.actor_id
         ${whereSql}
        ORDER BY a.created_at DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );
    res.json({ entries: rows, total: countRes.rows[0]?.total ?? 0, page, limit });
  })
);

// ---------------------------------------------------------------------------
// POST /api/support/ai-draft { conversation_id }
// ИИ-ассистент техподдержки: по переписке готовит черновик ответа оператора.
// Ключи и модель GigaChat приходят из окружения (server/.env), сам ключ
// никогда не покидает сервер. Лимит запросов — простой предохранитель.
// ---------------------------------------------------------------------------
const AI_LIMIT_PER_HOUR = 20;
const aiBuckets = new Map(); // userId -> timestamp[]

const AI_SYSTEM_PROMPT = `Ты — ассистент техподдержки доски объявлений OkiOk (okiok.ru): объявления, магазины, оплата, модерация, безопасные сделки.
Твоя задача — подготовить черновик ответа оператора пользователю по переписке.

Правила:
1. Отвечай по-русски, вежливо и по делу, от лица поддержки OkiOk.
2. Не выдумывай факты, которых нет в переписке. Если для решения нужны данные (id объявления, чек, дата оплаты) — вежливо попроси их.
3. Не обещай возвраты, разблокировки или сроки от имени платформы, если этого нет в переписке.
4. Никогда не запрашивай пароли, коды из SMS, CVV и полные номера карт.
5. Объём: 2–6 предложений. Без шаблонного «Здравствуйте!» в начале, если оно уже есть в переписке.
6. Если вопрос вне компетенции поддержки OkiOk, предложи уточнить детали у оператора.`;

router.post(
  '/ai-draft',
  asyncHandler(async (req, res) => {
    if (!gigaEnabled()) {
      return res.status(503).json({ error: 'ИИ пока не подключён' });
    }
    const conversationId = String(req.body?.conversation_id || '').trim();
    if (!isUuid(conversationId)) {
      return res.status(400).json({ error: 'Некорректный id обращения' });
    }

    const { rows: convRows } = await pool.query(
      `SELECT id, subject, is_support FROM conversations WHERE id = $1`,
      [conversationId]
    );
    const conv = convRows[0];
    if (!conv || !conv.is_support) {
      return res.status(404).json({ error: 'Обращение не найдено' });
    }

    // Предохранитель от лишних трат токенов.
    const now = Date.now();
    const stamps = (aiBuckets.get(req.user.id) ?? []).filter((t) => now - t < 60 * 60 * 1000);
    if (stamps.length >= AI_LIMIT_PER_HOUR) {
      return res.status(429).json({ error: 'Лимит ИИ-запросов исчерпан, попробуйте позже' });
    }
    stamps.push(now);
    aiBuckets.set(req.user.id, stamps);

    const { rows: msgs } = await pool.query(
      `SELECT m.body, m.sender_type, p.name AS sender_name
         FROM messages m
         LEFT JOIN profiles p ON p.id = m.sender_id
        WHERE m.conversation_id = $1 AND m.is_internal = false
        ORDER BY m.created_at DESC
        LIMIT 12`,
      [conversationId]
    );
    if (!msgs.length) {
      return res.status(400).json({ error: 'В обращении пока нет сообщений' });
    }

    const transcript = msgs
      .reverse()
      .map((m) => {
        const who = m.sender_type === 'user' ? (m.sender_name || 'Пользователь') : 'Оператор';
        return `${who}: ${String(m.body || '').slice(0, 800)}`;
      })
      .join('\n');

    try {
      const draft = await gigaChat(
        [
          { role: 'system', content: AI_SYSTEM_PROMPT },
          {
            role: 'user',
            content: `Тема обращения: ${conv.subject || 'без темы'}\n\nПереписка:\n${transcript}\n\nПодготовь ответ оператора.`,
          },
        ],
        { temperature: 0.4, maxTokens: 700 }
      );
      res.json({ draft: draft.trim() });
    } catch (err) {
      console.error('[support-ai] gigachat:', err.message);
      res.status(502).json({ error: 'ИИ не ответил, попробуйте позже' });
    }
  })
);

export default router;