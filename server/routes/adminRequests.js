import express from 'express';
import { randomUUID } from 'node:crypto';
import pool from '../db.js';
import { auth, supportAgent, asyncHandler } from '../auth.js';
import { createNotification, sendAdminNotifications } from '../notifications.js';
import {
  ADMIN_ACTION_LABELS,
  executeAdminRequest,
  normalizeAdminRequestPayload,
} from '../adminRequests.js';
import {
  addInternalNote,
  canViewTicket,
  ticketNumber,
} from '../supportUtils.js';
import { effectivePermissions, hasPermission, requirePermission } from '../permissions.js';
import { clientIp, logStaffAction } from '../audit.js';

const router = express.Router();

// Every request needs a signed-in staff member.
router.use(auth, supportAgent);

const STATUS_LABELS = {
  pending: 'Ожидает решения',
  executing: 'Выполняется',
  approved: 'Одобрено',
  rejected: 'Отклонено',
  executed: 'Выполнено',
  failed: 'Ошибка выполнения',
  cancelled: 'Отменено',
};

const REQUEST_SELECT = `
  SELECT ar.*,
         t.subject AS ticket_subject,
         t.ticket_status,
         t.ticket_priority,
         t.buyer_id AS ticket_user_id,
         t.assigned_operator_id,
         tu.name AS ticket_user_name,
         tu.email AS ticket_user_email,
         r.name AS requester_name,
         r.email AS requester_email,
         r.role AS requester_role,
         v.name AS reviewer_name,
         p.amount AS payment_amount,
         p.status AS payment_status,
         p.type AS payment_type,
         p.created_at AS payment_created_at,
         mu.name AS target_user_name,
         mu.email AS target_user_email,
         mu.is_blocked AS target_user_blocked
    FROM admin_requests ar
    JOIN conversations t ON t.id = ar.ticket_id
    LEFT JOIN profiles tu ON tu.id = t.buyer_id
    LEFT JOIN profiles r ON r.id = ar.requested_by
    LEFT JOIN profiles v ON v.id = ar.reviewed_by
    LEFT JOIN payment_transactions p ON p.id = ar.payment_id
    LEFT JOIN profiles mu ON mu.id = ar.target_user_id`;

function serializeRequest(row) {
  if (!row) return row;
  return {
    ...row,
    ticket_number: ticketNumber({ id: row.ticket_id }),
    action_label: ADMIN_ACTION_LABELS[row.action_type] || row.action_type,
    status_label: STATUS_LABELS[row.status] || row.status,
    amount: row.amount == null ? null : Number(row.amount),
    payment_amount: row.payment_amount == null ? null : Number(row.payment_amount),
  };
}

async function loadRequest(id) {
  const { rows } = await pool.query(`${REQUEST_SELECT} WHERE ar.id = $1`, [id]);
  return rows[0] || null;
}

/**
 * GET /api/admin-requests
 * Filters: status, ticket_id, mine=1, action_type, page/limit.
 * Operators see their own requests and requests on tickets assigned to them;
 * senior operators and admins see everything.
 */
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const perms = await effectivePermissions(req.user);
    const canSeeAll = req.user.role === 'admin' || req.user.role === 'senior_operator'
      || hasPermission(perms, 'admin_requests.review');
    const status = String(req.query.status || '').trim();
    const ticketId = String(req.query.ticket_id || '').trim();
    const actionType = String(req.query.action_type || '').trim();
    const mine = req.query.mine === '1';

    const params = [];
    const where = [];
    if (status && status !== 'all') {
      params.push(status.split(',').map((s) => s.trim()).filter(Boolean));
      where.push(`ar.status = ANY($${params.length})`);
    }
    if (ticketId) {
      params.push(ticketId);
      where.push(`ar.ticket_id = $${params.length}`);
    }
    if (actionType) {
      params.push(actionType);
      where.push(`ar.action_type = $${params.length}`);
    }
    if (mine) {
      params.push(req.user.id);
      where.push(`ar.requested_by = $${params.length}`);
    } else if (!canSeeAll) {
      params.push(req.user.id);
      where.push(`(ar.requested_by = $${params.length} OR t.assigned_operator_id = $${params.length})`);
    }

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const offset = (page - 1) * limit;

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRes = await pool.query(
      `SELECT COUNT(*)::int AS total
         FROM admin_requests ar
         JOIN conversations t ON t.id = ar.ticket_id
         ${whereSql}`,
      params
    );
    const { rows } = await pool.query(
      `${REQUEST_SELECT} ${whereSql}
       ORDER BY CASE ar.status WHEN 'pending' THEN 0 WHEN 'executing' THEN 1 ELSE 2 END,
                ar.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );

    res.json({
      requests: rows.map(serializeRequest),
      total: countRes.rows[0]?.total ?? 0,
      page,
      limit,
    });
  })
);

/**
 * POST /api/admin-requests
 * Creates a request bound to a ticket. Idempotent by Idempotency-Key.
 */
router.post(
  '/',
  requirePermission('admin_requests.create'),
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const normalized = normalizeAdminRequestPayload(body);
    if (normalized.error) return res.status(400).json({ error: normalized.error });
    const payload = normalized.value;

    const ticketId = String(body.ticket_id || '').trim();
    if (!ticketId) return res.status(400).json({ error: 'Запрос должен быть привязан к обращению' });

    const { rows: ticketRows } = await pool.query(
      `SELECT * FROM conversations WHERE id = $1 AND is_support = true`,
      [ticketId]
    );
    const ticket = ticketRows[0];
    if (!ticket) return res.status(404).json({ error: 'Обращение не найдено' });
    if (!canViewTicket(ticket, req.user, req.permissions)) {
      return res.status(403).json({ error: 'Нет доступа к этому обращению' });
    }

    // Server-side revalidation of referenced entities (never trust the client).
    if (payload.payment_id) {
      const { rows } = await pool.query(
        `SELECT id, user_id, amount, status FROM payment_transactions WHERE id = $1`,
        [payload.payment_id]
      );
      if (!rows[0]) return res.status(400).json({ error: 'Платёж не найден' });
      payload.target_user_id = payload.target_user_id || rows[0].user_id;
    }
    if (payload.target_user_id) {
      const { rows } = await pool.query(`SELECT id FROM profiles WHERE id = $1`, [payload.target_user_id]);
      if (!rows[0]) return res.status(400).json({ error: 'Пользователь не найден' });
    }

    const idempotencyKey = String(
      req.headers['idempotency-key'] || body.idempotency_key || randomUUID()
    ).slice(0, 200);

    const existing = await pool.query(
      `SELECT id, requested_by FROM admin_requests WHERE idempotency_key = $1`,
      [idempotencyKey]
    );
    if (existing.rows[0]) {
      if (existing.rows[0].requested_by !== req.user.id) {
        return res.status(409).json({ error: 'Ключ идемпотентности уже использован' });
      }
      const row = await loadRequest(existing.rows[0].id);
      return res.status(200).json({ request: serializeRequest(row), idempotent: true });
    }

    const { rows } = await pool.query(
      `INSERT INTO admin_requests
         (ticket_id, action_type, target_user_id, payment_id, amount, direction,
          params, reason, requested_by, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        ticketId,
        payload.action_type,
        payload.target_user_id,
        payload.payment_id,
        payload.amount,
        payload.direction,
        payload.params,
        payload.reason,
        req.user.id,
        idempotencyKey,
      ]
    );
    const created = rows[0];

    await addInternalNote(
      ticketId,
      req.user.id,
      `[Запрос администратору] ${ADMIN_ACTION_LABELS[payload.action_type]}: ${payload.reason}` +
        (payload.amount ? ` (сумма ${payload.amount} ₽)` : '')
    );

    await sendAdminNotifications({
      type: 'admin_request',
      title: 'Новый запрос администратору',
      message: `${ADMIN_ACTION_LABELS[payload.action_type]}: ${payload.reason}`,
      link: `/support/requests/${created.id}`,
    }).catch((err) => console.error('[admin-requests] notify:', err.message));

    await logStaffAction({
      actor: req.user,
      action: 'admin_request.create',
      entityType: 'admin_request',
      entityId: created.id,
      details: {
        ticket_id: ticketId,
        action_type: payload.action_type,
        amount: payload.amount,
        target_user_id: payload.target_user_id,
        payment_id: payload.payment_id,
      },
      ip: clientIp(req),
    });

    const row = await loadRequest(created.id);
    res.status(201).json({ request: serializeRequest(row) });
  })
);

/** GET /api/admin-requests/:id */
router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const row = await loadRequest(req.params.id);
    if (!row) return res.status(404).json({ error: 'Запрос не найден' });
    const perms = req.permissions || (await effectivePermissions(req.user));
    const canSee = req.user.role === 'admin' || req.user.role === 'senior_operator'
      || row.requested_by === req.user.id
      || row.assigned_operator_id === req.user.id
      || hasPermission(perms, 'admin_requests.review');
    if (!canSee) return res.status(403).json({ error: 'Нет доступа к запросу' });
    res.json({ request: serializeRequest(row) });
  })
);

/**
 * POST /api/admin-requests/:id/approve
 * Administrator-only. Claims the request atomically, executes the operation
 * through the existing financial mechanisms and records the result.
 */
router.post(
  '/:id/approve',
  requirePermission('admin_requests.review'),
  asyncHandler(async (req, res) => {
    const comment = String((req.body || {}).comment || '').trim().slice(0, 2000);

    const claim = await pool.query(
      `UPDATE admin_requests
          SET status = 'executing', reviewed_by = $2, reviewed_at = now(),
              review_comment = $3, updated_at = now()
        WHERE id = $1 AND status = 'pending'
        RETURNING *`,
      [req.params.id, req.user.id, comment || null]
    );

    if (claim.rowCount === 0) {
      const current = await loadRequest(req.params.id);
      if (!current) return res.status(404).json({ error: 'Запрос не найден' });
      return res.status(409).json({
        error: `Запрос уже обработан (статус: ${STATUS_LABELS[current.status] || current.status})`,
        request: serializeRequest(current),
      });
    }

    const request = claim.rows[0];
    try {
      const result = await executeAdminRequest(request);

      const updated = await pool.query(
        `UPDATE admin_requests
            SET status = 'executed', executed_at = now(), execution_result = $2, updated_at = now()
          WHERE id = $1 AND status = 'executing'
          RETURNING *`,
        [request.id, result]
      );

      await addInternalNote(
        request.ticket_id,
        req.user.id,
        `[Запрос администратору] ${ADMIN_ACTION_LABELS[request.action_type]} — ОДОБРЕНО администратором. ` +
          `Результат: ${JSON.stringify(result).slice(0, 1500)}`
      );

      await createNotification({
        userId: request.requested_by,
        type: 'admin_request',
        title: 'Запрос администратору одобрен',
        message: `${ADMIN_ACTION_LABELS[request.action_type]} выполнено`,
        link: `/support/requests/${request.id}`,
      }).catch(() => {});

      // The person the operation was performed for must know about money
      // movements or an unblocked account.
      if (request.target_user_id) {
        if (['balance_credit', 'balance_debit'].includes(request.action_type)) {
          await createNotification({
            userId: request.target_user_id,
            type: 'payment',
            title: 'Баланс изменён администратором',
            message: `${request.action_type === 'balance_credit' ? '+' : '−'}${request.amount} ₽` +
              (request.reason ? `. ${request.reason}` : ''),
            link: '/wallet',
          }).catch((err) => console.error('[admin-requests] target notify:', err.message));
        } else if (request.action_type === 'unblock_account') {
          await createNotification({
            userId: request.target_user_id,
            type: 'system',
            title: 'Аккаунт разблокирован',
            message: 'Администратор разблокировал ваш аккаунт.',
            link: '/',
          }).catch((err) => console.error('[admin-requests] target notify:', err.message));
        }
      }

      await logStaffAction({
        actor: req.user,
        action: 'admin_request.approve',
        entityType: 'admin_request',
        entityId: request.id,
        details: { ticket_id: request.ticket_id, action_type: request.action_type, result },
        ip: clientIp(req),
      });

      const row = await loadRequest(request.id);
      res.json({ request: serializeRequest(row || updated.rows[0]), result });
    } catch (err) {
      await pool.query(
        `UPDATE admin_requests
            SET status = 'failed', execution_result = $2, updated_at = now()
          WHERE id = $1 AND status = 'executing'`,
        [request.id, { error: err.message }]
      );
      await addInternalNote(
        request.ticket_id,
        req.user.id,
        `[Запрос администратору] ${ADMIN_ACTION_LABELS[request.action_type]} — ошибка выполнения: ${err.message}`
      );
      await logStaffAction({
        actor: req.user,
        action: 'admin_request.failed',
        entityType: 'admin_request',
        entityId: request.id,
        details: { error: err.message },
        ip: clientIp(req),
      });
      const status = err.status && err.status < 500 ? err.status : 500;
      res.status(status).json({ error: `Не удалось выполнить запрос: ${err.message}` });
    }
  })
);

/** POST /api/admin-requests/:id/reject { comment } */
router.post(
  '/:id/reject',
  requirePermission('admin_requests.review'),
  asyncHandler(async (req, res) => {
    const comment = String((req.body || {}).comment || '').trim();
    if (comment.length < 3) {
      return res.status(400).json({ error: 'Укажите причину отклонения' });
    }

    const { rows } = await pool.query(
      `UPDATE admin_requests
          SET status = 'rejected', reviewed_by = $2, reviewed_at = now(),
              review_comment = $3, updated_at = now()
        WHERE id = $1 AND status = 'pending'
        RETURNING *`,
      [req.params.id, req.user.id, comment.slice(0, 2000)]
    );
    if (!rows[0]) {
      const current = await loadRequest(req.params.id);
      if (!current) return res.status(404).json({ error: 'Запрос не найден' });
      return res.status(409).json({
        error: `Запрос уже обработан (статус: ${STATUS_LABELS[current.status] || current.status})`,
      });
    }
    const request = rows[0];

    await addInternalNote(
      request.ticket_id,
      req.user.id,
      `[Запрос администратору] ${ADMIN_ACTION_LABELS[request.action_type]} — ОТКЛОНЕНО. Причина: ${comment}`
    );

    await createNotification({
      userId: request.requested_by,
      type: 'admin_request',
      title: 'Запрос администратору отклонён',
      message: comment,
      link: `/support/requests/${request.id}`,
    }).catch(() => {});

    await logStaffAction({
      actor: req.user,
      action: 'admin_request.reject',
      entityType: 'admin_request',
      entityId: request.id,
      details: { ticket_id: request.ticket_id, comment },
      ip: clientIp(req),
    });

    const row = await loadRequest(request.id);
    res.json({ request: serializeRequest(row) });
  })
);

export default router;
