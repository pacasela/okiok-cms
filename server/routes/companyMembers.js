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
 */

import express from 'express';
import pool from '../db.js';
import { auth, asyncHandler } from '../auth.js';

const router = express.Router({ mergeParams: true });

/** Проверить, что пользователь является owner компании или admin. */
async function canManage(companyId, userId, isAdmin) {
  if (isAdmin) return true;
  const { rows } = await pool.query(
    `SELECT 1 FROM company_members WHERE company_id = $1 AND user_id = $2 AND role = 'owner'`,
    [companyId, userId]
  );
  return rows.length > 0;
}

/** Получить участника. */
async function getMember(memberId) {
  const { rows } = await pool.query(`SELECT * FROM company_members WHERE id = $1`, [memberId]);
  return rows[0] || null;
}

// GET /api/companies/:companyId/members
router.get(
  '/',
  auth,
  asyncHandler(async (req, res) => {
    const { companyId } = req.params;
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
    const { companyId } = req.params;
    if (!(await canManage(companyId, req.user.id, req.user.role === 'admin'))) {
      return res.status(403).json({ error: 'Нет прав на добавление участников' });
    }
    const b = req.body || {};
    if (!b.user_id) return res.status(400).json({ error: 'user_id обязателен' });

    // Проверка: компания существует.
    const comp = await pool.query(`SELECT * FROM companies WHERE id = $1`, [companyId]);
    if (comp.rowCount === 0) return res.status(404).json({ error: 'Компания не найдена' });
    const company = comp.rows[0];

    // Проверка: пользователь существует.
    const user = await pool.query(`SELECT * FROM profiles WHERE id = $1`, [b.user_id]);
    if (user.rowCount === 0) return res.status(404).json({ error: 'Пользователь не найден' });

    // Передача владельца (transfer ownership) требует явного подтверждения.
    if (b.role === 'owner') {
      // Нельзя передать владение самому себе.
      if (b.user_id === req.user.id) {
        return res.status(400).json({ error: 'Нельзя передать владение самому себе' });
      }

      // Только текущий owner (или admin) может передать владельца.
      const existingOwner = await pool.query(
        `SELECT * FROM company_members WHERE company_id = $1 AND role = 'owner'`,
        [companyId]
      );
      const currentOwner = existingOwner.rows[0];

      if (currentOwner && currentOwner.user_id !== b.user_id) {
        // Есть другой владелец — нужен явный флаг transfer_ownership.
        if (b.transfer_ownership !== true && b.transfer_ownership !== 'true') {
          return res.status(400).json({
            error: 'Для передачи владения укажите transfer_ownership=true',
          });
        }
        // Текущий владелец становится модератором, новый — владельцем.
        await pool.query(
          `UPDATE company_members SET role = 'moderator' WHERE company_id = $1 AND role = 'owner'`,
          [companyId]
        );
        await pool.query(
          `UPDATE companies SET user_id = $2 WHERE id = $1`,
          [companyId, b.user_id]
        );
      } else if (!currentOwner) {
        // Владельца ещё нет — просто назначаем нового (флаг не обязателен).
        await pool.query(
          `UPDATE companies SET user_id = $2 WHERE id = $1`,
          [companyId, b.user_id]
        );
      }
    }

    // Добавить (или обновить) участника.
    const { rows } = await pool.query(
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
      [
        companyId,
        b.user_id,
        b.role === 'owner' ? 'owner' : 'moderator',
        b.can_manage_products !== false,
        b.can_manage_listings !== false,
        b.can_manage_orders !== false,
        b.can_manage_stories !== false,
        b.can_respond_reviews !== false,
      ]
    );
    res.status(201).json({ member: rows[0] });
  })
);

// PATCH /api/companies/:companyId/members/:memberId
router.patch(
  '/:memberId',
  auth,
  asyncHandler(async (req, res) => {
    const { companyId, memberId } = req.params;
    if (!(await canManage(companyId, req.user.id, req.user.role === 'admin'))) {
      return res.status(403).json({ error: 'Нет прав на изменение участника' });
    }
    const member = await getMember(memberId);
    if (!member || member.company_id !== companyId) {
      return res.status(404).json({ error: 'Участник не найден' });
    }
    const b = req.body || {};

    // Нельзя менять владельца через PATCH (только через transfer в POST owner).
    if (member.role === 'owner' && b.role === 'moderator') {
      return res.status(400).json({ error: 'Владельца нельзя понизить. Передайте права владельца другому участнику.' });
    }
    // Назначить владельца можно только через POST /owner (transfer ownership): запрещаем
    // повышение модератора до owner в обход передачи прав (напр. силами самого owner).
    if (b.role === 'owner') {
      return res.status(400).json({ error: 'Назначить владельца можно только через передачу прав (POST /owner)' });
    }

    const { rows } = await pool.query(
      `UPDATE company_members SET
         role = COALESCE($3, role),
         can_manage_products = COALESCE($4, can_manage_products),
         can_manage_listings = COALESCE($5, can_manage_listings),
         can_manage_orders = COALESCE($6, can_manage_orders),
         can_manage_stories = COALESCE($7, can_manage_stories),
         can_respond_reviews = COALESCE($8, can_respond_reviews),
         updated_at = now()
       WHERE id = $1 AND company_id = $2 RETURNING *`,
      [
        memberId,
        companyId,
        b.role,
        b.can_manage_products,
        b.can_manage_listings,
        b.can_manage_orders,
        b.can_manage_stories,
        b.can_respond_reviews,
      ]
    );
    res.json({ member: rows[0] });
  })
);

// DELETE /api/companies/:companyId/members/:memberId
router.delete(
  '/:memberId',
  auth,
  asyncHandler(async (req, res) => {
    const { companyId, memberId } = req.params;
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