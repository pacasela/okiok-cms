import pool from './db.js';

/**
 * Granular staff permissions for OkiOk Support.
 *
 * Role defaults are defined here; staff_permission_overrides can grant or
 * revoke individual permissions per employee. The server always checks
 * permissions on its side — the Flutter UI only mirrors them for convenience.
 */

export const PERMISSION_CATALOG = {
  'tickets.view_all': 'Просмотр всех обращений',
  'tickets.assign': 'Назначение обращений',
  'tickets.transfer': 'Передача обращений другим операторам',
  'tickets.priority': 'Изменение приоритета',
  'tickets.close': 'Закрытие и переоткрытие обращений',
  'tickets.internal_note': 'Внутренние заметки',
  'users.view': 'Просмотр пользователей',
  'users.message': 'Сообщения пользователям',
  'users.ban': 'Блокировка пользователей',
  'users.manage': 'Управление аккаунтами',
  'listings.view': 'Просмотр объявлений',
  'listings.moderate': 'Модерация объявлений',
  'listings.delete': 'Удаление объявлений',
  'payments.view': 'Просмотр платежей и балансов',
  'payments.manual': 'Ручные финансовые операции',
  'admin_requests.create': 'Создание запросов администратору',
  'admin_requests.review': 'Согласование запросов администратору',
  'moderation.view': 'Просмотр жалоб',
  'moderation.act': 'Действия по жалобам',
  'staff.manage': 'Управление сотрудниками',
  'staff.stats': 'Статистика сотрудников',
  'audit.view': 'Журнал действий',
};

export const STAFF_ROLES = ['admin', 'operator', 'senior_operator'];

export const ALL_PERMISSIONS = Object.keys(PERMISSION_CATALOG);

const OPERATOR_PERMISSIONS = [
  'tickets.assign', // self-assign only (enforced by the route)
  'tickets.priority',
  'tickets.close',
  'tickets.internal_note',
  'users.view',
  'users.message',
  'users.ban',
  'listings.view',
  'listings.moderate',
  'payments.view',
  'admin_requests.create',
  'moderation.view',
  'moderation.act',
];

const SENIOR_OPERATOR_PERMISSIONS = [
  ...OPERATOR_PERMISSIONS,
  'tickets.view_all',
  'tickets.transfer',
  'staff.stats',
];

/** Default permissions for a role. Admin is the only role with '*'. */
export function defaultPermissionsForRole(role) {
  if (role === 'admin') return ['*'];
  if (role === 'senior_operator') return [...SENIOR_OPERATOR_PERMISSIONS];
  if (role === 'operator') return [...OPERATOR_PERMISSIONS];
  return [];
}

export function isStaffRole(role) {
  return STAFF_ROLES.includes(role);
}

// Small in-process cache: permission overrides change rarely, while every
// privileged request checks them.
const CACHE_TTL_MS = 30_000;
const cache = new Map(); // userId -> { expires, value }

export function invalidatePermissions(userId) {
  if (userId) cache.delete(String(userId));
  else cache.clear();
}

/**
 * Effective permission set for a profile (role defaults + per-user overrides).
 * Returns an array of permission strings ('*' means everything).
 */
export async function effectivePermissions(user) {
  if (!user) return [];
  if (user.role === 'admin') return ['*'];
  if (!isStaffRole(user.role)) return [];

  const key = String(user.id);
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;

  let grants = [];
  let revokes = [];
  try {
    const { rows } = await pool.query(
      `SELECT grants, revokes FROM staff_permission_overrides WHERE profile_id = $1`,
      [user.id]
    );
    if (rows[0]) {
      grants = Array.isArray(rows[0].grants) ? rows[0].grants : [];
      revokes = Array.isArray(rows[0].revokes) ? rows[0].revokes : [];
    }
  } catch (err) {
    // Fail closed on DB errors: keep role defaults only (never widen access).
    console.error('[permissions] override lookup failed:', err.message);
  }

  const set = new Set(defaultPermissionsForRole(user.role));
  for (const p of grants) if (ALL_PERMISSIONS.includes(p)) set.add(p);
  for (const p of revokes) set.delete(p);
  const value = [...set];
  cache.set(key, { expires: Date.now() + CACHE_TTL_MS, value });
  return value;
}

export function hasPermission(permissionList, permission) {
  if (!permissionList || !permission) return false;
  return permissionList.includes('*') || permissionList.includes(permission);
}

/**
 * Express middleware: require one permission. Must run after `auth`.
 * Sets req.permissions for downstream handlers.
 */
export function requirePermission(permission) {
  return async (req, res, next) => {
    try {
      if (!req.user) return res.status(401).json({ error: 'Требуется авторизация' });
      const perms = await effectivePermissions(req.user);
      req.permissions = perms;
      if (!hasPermission(perms, permission)) {
        return res.status(403).json({
          error: 'Недостаточно прав для этого действия',
          permission,
        });
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Express middleware: require any of the given permissions. */
export function requireAnyPermission(...permissions) {
  return async (req, res, next) => {
    try {
      if (!req.user) return res.status(401).json({ error: 'Требуется авторизация' });
      const perms = await effectivePermissions(req.user);
      req.permissions = perms;
      if (!permissions.some((p) => hasPermission(perms, p))) {
        return res.status(403).json({
          error: 'Недостаточно прав для этого действия',
          permission: permissions.join(' | '),
        });
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
