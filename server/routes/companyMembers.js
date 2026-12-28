/**
 * Routes: /api/companies/:id/members — Этап 2.
 *
 * Управление владельцами и модераторами компаний.
 * Права: только owner или admin.
 *
 *  GET    /:companyId/members                    — список участников.
 *  POST   /:companyId/members                    — добавить модератора / сменить владельца.
 *  PATCH  /:companyId/members/:memberId          — изменить права модератора.
 *  DELETE /:companyId/members/:memberId          — удалить модератора.
 *
 * Backend-проверки:
 *   * Владелец не может быть добавлен как модератор.
 *   * Нельзя удалить владельца (кроме передачи прав другому).
 *   * Нельзя удалить последнего владельца.
 *   * Модератор не может менять реквизиты / владельца / удалять компанию.
 *   * У компании ровно один владелец (частичный уникальный индекс
 *     ux_company_members_one_owner). Передача владения выполняется в
 *     транзакции: прежний owner становится модератором, companies.user_id
 *     обновляется вместе с company_members.
 */

import express from 'express';
import pool from '../db.js';
import { auth, asyncHandler } from '../auth.js';
import { isUuid } from '../errors.js';

const router = express.Router({ mergeParams: true });

/** Флаги прав модератора (колонки company_members). */
const MEMBER_FLAGS = [
  'can_manage_products',
  'can_manage_listings',
  'can_manage_orders',
  'can_manage_stories',
  'can_respond_reviews',
];

/** Проверить, что пользователь является owner компании или admin. */
async function canManage(companyId, userId, isAdmin) {
  if (isAdmin) return true;
  const { rows } = await pool.query(
    `SELECT 1 FROM companies c
      WHERE c.id = $1
        AND (c.user_id = $2 OR EXISTS (
          SELECT 1 FROM company_members
           WHERE company_id = c.id AND user_id = $2 AND role = 'owner'
        ))`,
    [companyId, userId]
  );
  return rows.length > 0;
}

/** Получить участника. */
async function getMember(memberId) {
  const { rows } = await pool.query(`SELECT * FROM company_members WHERE id = $1`, [memberId]);
  return rows[0] || null;
}

/**
 * ID компании из параметров маршрута. Роутер смонтирован в companies.js
 * как `/:id/members` (mergeParams), поэтому в req.params приходит `id`,
 * а не `companyId`. Без этого fallback все проверки прав получали
 * undefined и отвечали 403 даже владельцу.
 */
function companyIdFrom(req) {
  return req.params.companyId || req.params.id;
}

/**
 * Проверяет переданные флаги прав: undefined — не менять,
 * иначе строго boolean (иначе 400, а не молчаливое приведение).
 */
function parseFlags(body) {
  const flags = {};
  for (const key of MEMBER_FLAGS) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== 'boolean') {
      return { error: `Поле ${key} должно быть true или false` };
    }
    flags[key] = body[key];
  }
  return { flags };
}

// GET /api/companies/:companyId/members
router.get(
  '/',
  auth,
  asyncHandler(async (req, res) => {
    const companyId = companyIdFrom(req);
    if (!(await canManage(companyId, req.user.id, req.user.role === 'admin'))) {
      return res.status(403).json({ error: 'Нет прав на просмотр участников' });
    }
    const { rows } = await pool.query(
      `SELECT cm.*, p.name, p.email, p.role AS profile_role
       FROM company_members cm
       LEFT JOIN profiles p ON p.id = cm.user_id
       WHERE cm.company_id = $1
       ORDER BY cm.role = 'owner' DESC, cm.created_at ASC`,
      [companyId]
    );
    res.json({ members: rows });
  })
);

// POST /api/companies/:companyId/members
router.post(
  '/',
  auth,
  asyncHandler(async (req, res) => {
    const companyId = companyIdFrom(req);
    if (!(await canManage(companyId, req.user.id, req.user.role === 'admin'))) {
      return res.status(403).json({ error: 'Нет прав на добавление участников' });
    }
    const b = req.body || {};
    if (!b.user_id || !isUuid(String(b.user_id))) {
      return res.status(400).json({ error: 'user_id обязателен' });
    }
    if (b.role !== undefined && b.role !== 'owner' && b.role !== 'moderator') {
      return res.status(400).json({ error: 'Недопустимая роль участника' });
    }
    const targetRole = b.role === 'owner' ? 'owner' : 'moderator';

    const flagsParsed = parseFlags(b);
    if (flagsParsed.error) return res.status(400).json({ error: flagsParsed.error });
    const flags = flagsParsed.flags;

    // Нельзя передать владение самому себе.
    if (targetRole === 'owner' && b.user_id === req.user.id) {
      return res.status(400).json({ error: 'Нельзя передать владение самому себе' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Блокируем компанию: параллельные передачи владения выполняются
      // по очереди и не могут создать двух owner'ов.
      const comp = await client.query(
        'SELECT id, user_id FROM companies WHERE id = $1 FOR UPDATE',
        [companyId]
      );
      if (comp.rowCount === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Компания не найдена' });
      }

      // Проверка: пользователь существует.
      const user = await client.query(`SELECT id FROM profiles WHERE id = $1`, [b.user_id]);
      if (user.rowCount === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Пользователь не найден' });
      }

      if (targetRole === 'owner') {
        // Передача владельца (transfer ownership) требует явного подтверждения,
        // если у компании уже есть другой владелец.
        const existingOwners = await client.query(
          `SELECT user_id FROM company_members WHERE company_id = $1 AND role = 'owner'`,
          [companyId]
        );
        const hasOtherOwner = existingOwners.rows.some((r) => r.user_id !== b.user_id);
        if (
          hasOtherOwner
          && b.transfer_ownership !== true
          && b.transfer_ownership !== 'true'
        ) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            error: 'Для передачи владения укажите transfer_ownership=true',
          });
        }
        // Текущие владельцы становятся модераторами, новый — владельцем.
        await client.query(
          `UPDATE company_members
              SET role = 'moderator', updated_at = now()
            WHERE company_id = $1 AND role = 'owner' AND user_id <> $2`,
          [companyId, b.user_id]
        );
        await client.query(
          `UPDATE companies SET user_id = $2 WHERE id = $1`,
          [companyId, b.user_id]
        );
      }

      // Добавить (или обновить) участника. Владелец всегда получает все права.
      const values = [companyId, b.user_id, targetRole];
      for (const key of MEMBER_FLAGS) {
        values.push(targetRole === 'owner' ? true : flags[key] !== false);
      }
      const { rows } = await client.query(
        `INSERT INTO company_members
           (company_id, user_id, role, can_manage_products, can_manage_listings,
            can_manage_orders, can_manage_stories, can_respond_reviews)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (company_id, user_id) DO UPDATE SET
           role = EXCLUDED.role,
           can_manage_products = EXCLUDED.can_manage_products,
           can_manage_listings = EXCLUDED.can_manage_listings,
           can_manage_orders = EXCLUDED.can_manage_orders,
           can_manage_stories = EXCLUDED.can_manage_stories,
           can_respond_reviews = EXCLUDED.can_respond_reviews,
           updated_at = now()
         RETURNING *`,
        values
      );
      await client.query('COMMIT');
      res.status(201).json({ member: rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// PATCH /api/companies/:companyId/members/:memberId
router.patch(
  '/:memberId',
  auth,
  asyncHandler(async (req, res) => {
    const companyId = companyIdFrom(req);
    const { memberId } = req.params;
    if (!(await canManage(companyId, req.user.id, req.user.role === 'admin'))) {
      return res.status(403).json({ error: 'Нет прав на изменение участника' });
    }
    const member = await getMember(memberId);
    if (!member || member.company_id !== companyId) {
      return res.status(404).json({ error: 'Участник не найден' });
    }
    const b = req.body || {};

    if (b.role !== undefined && b.role !== 'owner' && b.role !== 'moderator') {
      return res.status(400).json({ error: 'Недопустимая роль участника' });
    }
    // Нельзя менять владельца через PATCH (только через transfer в POST owner).
    if (member.role === 'owner' && b.role === 'moderator') {
      return res.status(400).json({ error: 'Владельца нельзя понизить. Передайте права владельца другому участнику.' });
    }
    // Назначить владельца можно только через POST /members с role=owner
    // и transfer_ownership=true: запрещаем повышение модератора до owner в обход.
    if (b.role === 'owner') {
      return res.status(400).json({ error: 'Назначить владельца можно только через передачу прав (POST /owner)' });
    }

    const flagsParsed = parseFlags(b);
    if (flagsParsed.error) return res.status(400).json({ error: flagsParsed.error });

    const sets = [];
    const params = [memberId, companyId];
    if (b.role !== undefined) {
      params.push(b.role);
      sets.push(`role = $${params.length}`);
    }
    for (const key of MEMBER_FLAGS) {
      if (flagsParsed.flags[key] === undefined) continue;
      params.push(flagsParsed.flags[key]);
      sets.push(`${key} = $${params.length}`);
    }
    if (sets.length === 0) {
      return res.status(400).json({ error: 'Не передано ни одного поля для изменения' });
    }
    sets.push('updated_at = now()');

    const { rows } = await pool.query(
      `UPDATE company_members SET ${sets.join(', ')}
        WHERE id = $1 AND company_id = $2 RETURNING *`,
      params
    );
    res.json({ member: rows[0] });
  })
);

// DELETE /api/companies/:companyId/members/:memberId
router.delete(
  '/:memberId',
  auth,
  asyncHandler(async (req, res) => {
    const companyId = companyIdFrom(req);
    const { memberId } = req.params;
    if (!(await canManage(companyId, req.user.id, req.user.role === 'admin'))) {
      return res.status(403).json({ error: 'Нет прав на удаление участника' });
    }
    const member = await getMember(memberId);
    if (!member || member.company_id !== companyId) {
      return res.status(404).json({ error: 'Участник не найден' });
    }
    // Нельзя удалить владельца напрямую.
    if (member.role === 'owner') {
      return res.status(400).json({ error: 'Владельца нельзя удалить напрямую. Сначала передайте права.' });
    }
    await pool.query(`DELETE FROM company_members WHERE id = $1`, [memberId]);
    res.json({ ok: true });
  })
);

export default router;
