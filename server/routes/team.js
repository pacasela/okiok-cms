import express from 'express';
import pool from '../db.js';
import { auth, adminOnly, asyncHandler } from '../auth.js';

const router = express.Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value) => typeof value === 'string' && UUID_RE.test(value);

function asPermissions(value) {
  if (Array.isArray(value)) return value.filter((p) => typeof p === 'string');
  return [];
}

// Тот же контракт, что и в /api/forum/me: роли команды плюс встроенные
// роли из profiles.role.
async function myAccess(user) {
  const { rows } = await pool.query(
    `SELECT tr.slug, tr.name, tr.permissions
       FROM team_members tm
       JOIN team_roles tr ON tr.id = tm.role_id
      WHERE tm.user_id = $1
      ORDER BY tr.slug`,
    [user.id]
  );

  const roles = rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    permissions: asPermissions(r.permissions),
  }));

  let builtIn = null;
  if (user.role === 'admin') {
    builtIn = { slug: 'admin', name: 'Администратор', permissions: ['*'] };
  } else if (user.role === 'operator') {
    builtIn = { slug: 'operator', name: 'Оператор', permissions: ['forum.moderate'] };
  }
  if (builtIn && !roles.some((r) => r.slug === builtIn.slug)) roles.push(builtIn);

  const permissions = [...new Set(roles.flatMap((r) => r.permissions))];
  return { roles, permissions };
}

// GET /api/team/roles — публичный список системных ролей.
router.get(
  '/roles',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, slug, name, description, permissions, is_system
         FROM team_roles
        WHERE is_system = true
        ORDER BY slug`
    );
    res.json({ roles: rows.map((r) => ({ ...r, permissions: asPermissions(r.permissions) })) });
  })
);

// GET /api/team/me — роли и разрешения текущего пользователя.
router.get(
  '/me',
  auth,
  asyncHandler(async (req, res) => {
    res.json(await myAccess(req.user));
  })
);

// GET /api/team/members — все назначения (admin).
router.get(
  '/members',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT tm.id, tm.user_id, tm.role_id, tm.scope_type, tm.scope_id, tm.created_at,
              p.name AS user_name, p.email AS user_email, p.avatar AS user_avatar,
              p.role AS user_role,
              tr.slug AS role_slug, tr.name AS role_name, tr.permissions
         FROM team_members tm
         JOIN profiles p ON p.id = tm.user_id
         JOIN team_roles tr ON tr.id = tm.role_id
        ORDER BY tm.created_at DESC`
    );
    res.json({ members: rows });
  })
);

// POST /api/team/members — назначить роль пользователю (admin).
router.post(
  '/members',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const { userId, roleSlug } = b;

    if (!isUuid(userId)) {
      return res.status(400).json({ error: 'Некорректный пользователь' });
    }
    if (typeof roleSlug !== 'string' || !roleSlug.trim()) {
      return res.status(400).json({ error: 'Укажите роль' });
    }

    const [profile, role] = await Promise.all([
      pool.query('SELECT id, name FROM profiles WHERE id = $1', [userId]),
      pool.query('SELECT id, slug, name FROM team_roles WHERE slug = $1', [roleSlug.trim()]),
    ]);
    if (!profile.rows.length) {
      return res.status(404).json({ error: 'Пользователь не найден' });
    }
    if (!role.rows.length) {
      return res.status(404).json({ error: 'Роль не найдена' });
    }

    const roleRow = role.rows[0];

    // В PostgreSQL UNIQUE с NULL в scope_id не считает строки конфликтующими,
    // поэтому ON CONFLICT тут не сработает. Проверяем назначение явно —
    // повторный POST должен быть идемпотентным.
    const { rows: existing } = await pool.query(
      `SELECT tm.*,
              tr.slug AS role_slug, tr.name AS role_name,
              p.name AS user_name
         FROM team_members tm
         JOIN team_roles tr ON tr.id = tm.role_id
         JOIN profiles p ON p.id = tm.user_id
        WHERE tm.user_id = $1
          AND tm.role_id = $2
          AND tm.scope_type = 'site'
          AND tm.scope_id IS NULL`,
      [userId, roleRow.id]
    );
    if (existing.length) {
      return res.json({ member: existing[0] });
    }

    const { rows } = await pool.query(
      `INSERT INTO team_members (role_id, user_id, scope_type, scope_id)
       VALUES ($1, $2, 'site', NULL)
       RETURNING *`,
      [roleRow.id, userId]
    );

    res.status(201).json({
      member: {
        ...rows[0],
        role_slug: roleRow.slug,
        role_name: roleRow.name,
        user_name: profile.rows[0].name,
      },
    });
  })
);

// DELETE /api/team/members/:id — снять роль (admin).
router.delete(
  '/members/:id',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    const id = req.params.id;
    if (!isUuid(id)) return res.status(404).json({ error: 'Назначение не найдено' });

    const { rowCount } = await pool.query('DELETE FROM team_members WHERE id = $1', [id]);
    if (!rowCount) return res.status(404).json({ error: 'Назначение не найдено' });
    res.json({ ok: true });
  })
);

export default router;
