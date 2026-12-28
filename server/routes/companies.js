import express from 'express';
import pool from '../db.js';
import crypto from 'node:crypto';
import { auth, optionalAuth, asyncHandler } from '../auth.js';
import { uniqueSlug, slugify } from '../utils/slugify.js';
import { HttpError, isUuid } from '../errors.js';
import { signDocumentList } from '../lib/privateFiles.js';
import { sendAdminNotifications } from '../notifications.js';
import companyMembersRouter from './companyMembers.js';
import aiBotRouter from './aiBot.js';
import { listCompanyPaidServices } from './paidServices.js';
import {
  LISTING_SELECT,
  maskListingPhones,
  attachListingFilters,
} from './listings.js';

const router = express.Router();

// Код приглашения: 8 символов из алфавита без похожих друг на друга
// (без 0/O, 1/I/L) — код будут диктовать и вводить по телефону.
function generateInviteCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.randomBytes(8))
    .map((b) => alphabet[b % alphabet.length])
    .join('');
}

// Helper: get company by id with ownership
async function getCompany(id) {
  const { rows } = await pool.query('SELECT * FROM companies WHERE id = $1', [id]);
  return rows[0] || null;
}

// Этап 2: владелец = запись company_members с role='owner' (или admin).
async function isOwnerViaMembers(companyId, userId, isAdmin) {
  if (isAdmin) return true;
  const { rows } = await pool.query(
    `SELECT 1 FROM company_members WHERE company_id = $1 AND user_id = $2 AND role = 'owner'`,
    [companyId, userId]
  );
  return rows.length > 0;
}

// Модератор (owner или moderator) компании.
async function isCompanyMember(companyId, userId, isAdmin) {
  if (isAdmin) return true;
  const { rows } = await pool.query(
    `SELECT 1 FROM company_members WHERE company_id = $1 AND user_id = $2`,
    [companyId, userId]
  );
  return rows.length > 0;
}

// GET /api/companies — active companies, sortable by rating|created_at
// Only approved (status='active') companies are visible to the public.
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const sort = req.query.sort === 'created_at' ? 'c.created_at DESC' : 'c.rating DESC, c.created_at DESC';
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const { rows } = await pool.query(
      `SELECT c.*, p.name AS owner_name,
              (SELECT count(*)::int FROM listings l WHERE l.company_id = c.id AND l.status = 'active') AS listing_count,
              (SELECT count(*)::int FROM company_subscribers cs WHERE cs.company_id = c.id) AS subscriber_count
       FROM companies c
       LEFT JOIN profiles p ON p.id = c.user_id
       WHERE c.is_active = true AND c.status = 'active'
       ORDER BY
         EXISTS (
           SELECT 1 FROM company_service_orders o
           JOIN paid_services s ON s.id = o.service_id
           WHERE o.company_id = c.id AND s.code IN ('pkg_premium', 'co_vip_magazine')
             AND o.status = 'active' AND o.expires_at > now()
         ) DESC,
         ${sort}
       LIMIT $1`,
      [limit]
    );
    res.json({ companies: rows.map(serializePublicCompanyVerification) });
  })
);

// GET /api/companies/all — light list (id,name,slug) for filters
router.get(
  '/all',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, name, slug, logo FROM companies WHERE is_active = true AND status = 'active' ORDER BY name`
    );
    res.json({ companies: rows });
  })
);

// GET /api/companies/by-user (auth) — current user's companies (owner only)
router.get(
  '/by-user',
  auth,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT * FROM companies WHERE user_id = $1 ORDER BY created_at DESC`,
      [req.user.id]
    );
    res.json({ companies: rows });
  })
);

// GET /api/companies/my (auth) — компании, где пользователь — владелец ИЛИ модератор.
// Возвращает роль и эффективные права (у владельца все флаги true) для UI.
router.get(
  '/my',
  auth,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT DISTINCT c.id, c.user_id, c.name, c.slug, c.logo, c.cover_image,
              c.status, c.is_active, c.is_verified, c.rating,
              c.created_at, c.description, c.phone, c.email, c.website,
              c.address, c.city, c.working_hours, c.social_links,
              (m.role = 'owner') AS is_owner,
              m.role,
              (m.role = 'owner' OR COALESCE(m.can_manage_products, false)) AS can_manage_products,
              (m.role = 'owner' OR COALESCE(m.can_manage_listings, false)) AS can_manage_listings,
              (m.role = 'owner' OR COALESCE(m.can_manage_orders, false)) AS can_manage_orders,
              (m.role = 'owner' OR COALESCE(m.can_manage_stories, false)) AS can_manage_stories,
              (m.role = 'owner' OR COALESCE(m.can_respond_reviews, false)) AS can_respond_reviews
       FROM companies c
       JOIN company_members m ON m.company_id = c.id
       WHERE m.user_id = $1
       ORDER BY (m.role = 'owner') DESC, c.created_at DESC`,
      [req.user.id]
    );
    res.json({ companies: rows });
  })
);

// GET /api/companies/:slug — company by slug with stats
// Pending/rejected companies are visible only to their owner or an admin.
router.get(
  '/:slug',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT c.*, p.name AS owner_name,
              (SELECT COUNT(*)::int FROM company_subscribers s WHERE s.company_id = c.id) AS subscribers_count,
              (SELECT COUNT(*)::int FROM listings l WHERE l.company_id = c.id AND l.status IN ('active','boosted')) AS listings_count,
              (SELECT COUNT(*)::int FROM company_posts pst WHERE pst.company_id = c.id) AS posts_count
       FROM companies c
       LEFT JOIN profiles p ON p.id = c.user_id
       WHERE c.slug = $1 OR c.id::text = $1`,
      [req.params.slug]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Компания не найдена' });
    const company = rows[0];
    const isAdmin = req.user?.role === 'admin';
    // Любой участник компании (владелец или модератор) должен видеть свою
    // неодобренную компанию по ссылке — иначе 404 при валидных правах.
    const isMember = req.user
      ? await isCompanyMember(company.id, req.user.id, isAdmin)
      : false;
    if ((company.status !== 'active' || !company.is_active) && !isAdmin && !isMember) {
      return res.status(404).json({ error: 'Компания не найдена' });
    }
    // Публичный ответ: бейдж виден только после реальной проверки админом.
    res.json({ company: serializePublicCompanyVerification(company) });
  })
);

// POST /api/companies (auth) — create company + promote profile role to business
// New companies always start in moderation (status='pending'). The admin
// approves them via the admin panel (status → 'active').
router.post(
  '/',
  auth,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    if (!b.name) return res.status(400).json({ error: 'Название компании обязательно' });

    // Slug приходит от клиента и попадает в HTML/поддомен: пропускаем через
    // slugify, иначе `</script><script>...` сохранялся как есть.
    const requestedSlug = b.slug ? slugify(String(b.slug)).slice(0, 80) : '';
    const slug = requestedSlug || (await uniqueSlug(pool, 'companies', b.name));
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `INSERT INTO companies (user_id, name, slug, logo, cover_image, description,
           phone, email, website, social_links, address, working_hours, inn, status, city, region)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
         RETURNING *`,
        [
          req.user.id,
          b.name,
          slug,
          b.logo || '',
          b.cover_image || '',
          b.description || '',
          b.phone || '',
          b.email || '',
          b.website || '',
          JSON.stringify(b.social_links || []),
          b.address || '',
          JSON.stringify(b.working_hours || {}),
          b.inn || '',
          b.status === 'active' && req.user.role === 'admin' ? 'active' : 'pending',
          String(b.city || '').slice(0, 120),
          String(b.region || '').slice(0, 120),
        ]
      );
      // Promote profile role to business (unless already admin)
      if (req.user.role === 'user') {
        await client.query(`UPDATE profiles SET role = 'business' WHERE id = $1`, [req.user.id]);
      }
      await client.query('COMMIT');

      // Уведомляем админов: новая компания ждёт модерации (как новые объявления).
      sendAdminNotifications({
        type: 'moderation_needed',
        title: 'Новая компания на модерации',
        message: `«${b.name}» ожидает проверки`,
        link: '/admin/companies-mod',
      });

      res.status(201).json({ company: rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// PATCH /api/companies/:id — owner/admin (настройки + реквизиты), модератор (контент).
// По фидбеку пользователя НАСТРОЙКИ компании (оформление, график работы,
// контакты, реквизиты, описание, категория, адрес) доступны ТОЛЬКО тому,
// кто создал компанию (= владелец, owner). Модератор (role='moderator') может
// управлять только контентом (товары/объявления/сторис/отзывы) через
// отдельные роуты/флаги, но НЕ менять настройки компании через этот PATCH.
router.patch(
  '/:id',
  auth,
  asyncHandler(async (req, res) => {
    const company = await getCompany(req.params.id);
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });

    const isAdmin = req.user.role === 'admin';
    const isOwner = await isOwnerViaMembers(company.id, req.user.id, isAdmin);
    const isMember = isOwner || (await isCompanyMember(company.id, req.user.id, isAdmin));

    if (!isMember) {
      return res.status(403).json({ error: 'Нет прав на изменение' });
    }

    const b = req.body || {};

    // ==== НАСТРОЙКИ компании — ТОЛЬКО владелец (создатель) ====
    // Оформление, график работы, контакты, реквизиты, описание, категория,
    // адрес и прочие настройки. Модератор их менять НЕ может.
    // Колонки существуют в companies: name, logo, cover_image, description,
    // phone, email, website, social_links, address, working_hours, is_active,
    // inn, ogrn, kpp, legal_address, bank_details, contact_person, lat, lng.
    const settingsFields = [
      'name', 'logo', 'cover_image', 'phone', 'email', 'website',
      'address', 'city', 'region', 'working_hours', 'description', 'social_links',
      'is_active',
      // Реквизиты юридического лица
      'inn', 'ogrn', 'kpp', 'legal_address', 'bank_details', 'contact_person',
    ];

    // ==== КОНТЕНТ-поля — только те, что являются контентом, не настройками ====
    // (здесь через PATCH компании контентные поля не изменяются; товары/
    // объявления/сторис/отзывы управляются отдельными роутами).
    const contentFields = [];

    const requestedKeys = Object.keys(b).filter((k) => b[k] !== undefined);
    // 'status' разрешён владельцу только для повторной подачи rejected -> pending
    // (проверяется ниже), админу — для любого статуса из CHECK-ограничения БД.
    // is_active — это в том числе административная блокировка магазина,
    // поэтому владелец не может её снять. Менять флаг разрешено только админу.
    const ownerFields = settingsFields.filter((f) => f !== 'is_active');
    const allowed = isOwner
      ? [...ownerFields, ...contentFields, 'status', ...(isAdmin ? ['is_active'] : [])]
      : contentFields;

    // Модератор не может менять настройки/реквизиты/владельца/статус.
    const forbidden = requestedKeys.filter((k) => !allowed.includes(k));
    if (forbidden.length > 0) {
      return res.status(403).json({ error: `Нет прав менять настройки компании: ${forbidden.join(', ')}. Настройки доступны только создателю компании.` });
    }

    // Guard against a no-op request. Without this, ANY company member could
    // send `PATCH /api/companies/:id {}`: the forbidden check above passes (no
    // keys requested), `allowed` is `[]` for a moderator, and the UPDATE below
    // then binds `undefined` → SQL NULL for ~12 columns — wiping the company.
    const applicable = requestedKeys.filter((k) => allowed.includes(k));
    if (applicable.length === 0) {
      return res.status(403).json({
        error: isOwner
          ? 'Не передано ни одного поля для изменения'
          : 'Настройки компании доступны только создателю компании',
      });
    }

    const updates = {};
    for (const key of allowed) {
      // Always fall back to the persisted value — never leave `undefined`,
      // which node-postgres sends as NULL and would blank the column.
      updates[key] = b[key] !== undefined ? b[key] : (company[key] ?? null);
    }
    // SQL всегда пишет is_active=$12; если поле не разрешено, сохраняем текущее.
    if (updates.is_active === undefined) updates.is_active = company.is_active;

    let status = company.status ?? 'active';
    if (b.status !== undefined) {
      const valid = new Set(['pending', 'active', 'rejected']);
      if (!valid.has(b.status)) {
        return res.status(400).json({ error: 'Недопустимый статус компании' });
      }
      if (isAdmin) status = b.status;
      else if (b.status === 'pending' && company.status === 'rejected') status = 'pending';
      else return res.status(403).json({ error: 'Нельзя изменить статус компании' });
    }

    const { rows } = await pool.query(
      `UPDATE companies SET
         name=$1, logo=$2, cover_image=$3, description=$4, phone=$5, email=$6,
         website=$7, social_links=$8, address=$9, working_hours=$10,
         is_verified=$11, is_active=$12, inn=$13, status=$14,
         ogrn=$16, kpp=$17, legal_address=$18, bank_details=$19, contact_person=$20,
         city=$21, region=$22
       WHERE id=$15 RETURNING *`,
      [
        updates.name, updates.logo, updates.cover_image, updates.description,
        updates.phone, updates.email, updates.website,
        JSON.stringify(updates.social_links || []), updates.address,
        JSON.stringify(updates.working_hours || {}),
        updates.is_verified ?? company.is_verified, updates.is_active,
        updates.inn, status,
        req.params.id,
        updates.ogrn || '', updates.kpp || '', updates.legal_address || '',
        JSON.stringify(updates.bank_details || {}), updates.contact_person || '',
        updates.city || '', updates.region || '',
      ]
    );
    res.json({ company: rows[0] });
  })
);

// DELETE /api/companies/:id — только owner/admin (модератор не может).
router.delete(
  '/:id',
  auth,
  asyncHandler(async (req, res) => {
    const company = await getCompany(req.params.id);
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });
    if (!(await isOwnerViaMembers(company.id, req.user.id, req.user.role === 'admin'))) {
      return res.status(403).json({ error: 'Нет прав на удаление' });
    }
    await pool.query('DELETE FROM companies WHERE id = $1', [req.params.id]);
    res.json({ message: 'Компания удалена' });
  })
);

// ============================================================
// Магазин компании: внутренние категории и публичная витрина.
// ============================================================

/** Подпись категории: латиница/цифры/дефис, уникальна в рамках компании. */
export function normalizeCategorySlug(raw, fallback = '') {
  let slug = slugify(String(raw ?? ''));
  if (!slug && fallback) slug = slugify(String(fallback));
  if (!slug) slug = 'category';
  return slug.slice(0, 80).replace(/-+$/g, '') || 'category';
}

function normalizeCategoryName(raw) {
  const name = String(raw ?? '').trim();
  return name && name.length <= 120 ? name : null;
}

function normalizeCategoryDescription(raw) {
  return String(raw ?? '').trim().slice(0, 2000);
}

function normalizeSortOrder(raw, fallback = 0) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

/**
 * Владелец (user_id), участник owner/moderator или админ — управление витриной.
 * permission — конкретное право модератора (например 'can_manage_products'):
 * владелец и админ проходят всегда, модератор — только с этим флагом.
 * Без permission проходит любой участник компании (просмотр).
 */
const SHOP_MEMBER_PERMISSIONS = new Set([
  'can_manage_products',
  'can_manage_listings',
  'can_manage_orders',
  'can_manage_stories',
  'can_respond_reviews',
]);

export async function canManageCompanyShop(
  company,
  userId,
  isAdmin,
  db = pool,
  permission = null
) {
  if (isAdmin) return true;
  if (!company || !userId) return false;
  if (company.user_id === userId) return true;
  const { rows } = await db.query(
    permission
      ? `SELECT 1 FROM company_members
          WHERE company_id = $1 AND user_id = $2
            AND (role = 'owner' OR (role = 'moderator' AND ${SHOP_MEMBER_PERMISSIONS.has(permission) ? permission : 'false'}))`
      : `SELECT 1 FROM company_members
          WHERE company_id = $1 AND user_id = $2 AND role IN ('owner', 'moderator')`,
    [company.id, userId]
  );
  return rows.length > 0;
}

function shopCategoryNotFound(res) {
  return res.status(404).json({ error: 'Категория не найдена' });
}

async function getShopCategory(companyId, categoryId, db = pool) {
  if (!isUuid(String(categoryId))) return null;
  const { rows } = await db.query(
    'SELECT * FROM company_categories WHERE id = $1 AND company_id = $2',
    [categoryId, companyId]
  );
  return rows[0] || null;
}

/** Категории с числом публичных товаров — общий запрос для /categories и /shop. */
async function listShopCategories(companyId, includeInactive = false) {
  const { rows } = await pool.query(
    `SELECT cc.*,
            (SELECT count(*)::int FROM listings l
              WHERE l.company_category_id = cc.id
                AND l.is_shop_product = false
                AND l.status IN ('active', 'boosted')) AS products_count
       FROM company_categories cc
      WHERE cc.company_id = $1 AND ($2::boolean OR cc.is_active = true)
      ORDER BY cc.sort_order ASC, cc.name ASC, cc.created_at ASC`,
    [companyId, includeInactive === true]
  );
  return rows;
}

/**
 * Фильтры витрины. Переиспользуем LISTING_SELECT и те же публичные/status-
 * условия, что и общий каталог: шопс-товары и неодобренные компании в
 * витрину не попадают. category — slug ИЛИ id внутренней категории.
 */
function buildShopProductsQuery(companyId, q = {}) {
  const params = [companyId];
  const where = [
    'l.company_id = $1',
    'l.is_shop_product = false',
    "l.status IN ('active', 'boosted')",
    `EXISTS (SELECT 1 FROM companies sc
              WHERE sc.id = l.company_id AND sc.is_active = true AND sc.status = 'active')`,
  ];

  const category = String(q.category ?? '').trim();
  if (category) {
    params.push(category);
    where.push(`l.company_category_id IN (
      SELECT cc.id FROM company_categories cc
       WHERE cc.company_id = $1 AND cc.is_active = true
         AND (cc.slug = $${params.length} OR cc.id::text = $${params.length})
    )`);
  }

  const search = String(q.search ?? '').trim();
  if (search) {
    params.push(`%${search}%`);
    where.push(`(l.title ILIKE $${params.length} OR l.description ILIKE $${params.length})`);
  }

  const ORDER_BY = {
    new: 'l.created_at DESC, l.id DESC',
    price_asc: 'l.price ASC, l.id DESC',
    price_desc: 'l.price DESC, l.id DESC',
    popular: 'l.views_count DESC, l.created_at DESC, l.id DESC',
    name: 'l.title ASC, l.id DESC',
  };
  const orderBy = ORDER_BY[String(q.sort ?? 'new')] || ORDER_BY.new;

  const limit = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 20));
  const offset = Math.max(0, parseInt(q.offset, 10) || 0);
  const whereSql = `WHERE ${where.join(' AND ')}`;
  params.push(limit, offset);

  return {
    sql: `${whereSql} ORDER BY ${orderBy} LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
    countSql: `SELECT count(*)::int AS total FROM listings l ${whereSql}`,
    countParams: params.slice(0, -2),
    limit,
    offset,
  };
}

async function listShopProducts(companyId, q = {}) {
  const { sql, params, countSql, countParams, limit, offset } = buildShopProductsQuery(companyId, q);
  const [result, countResult] = await Promise.all([
    pool.query(`${LISTING_SELECT} ${sql}`, params),
    pool.query(countSql, countParams),
  ]);
  maskListingPhones(result.rows);
  await attachListingFilters(result.rows);
  return {
    listings: result.rows,
    total: countResult.rows[0]?.total ?? 0,
    limit,
    offset,
  };
}

function respondCategoryWriteError(err, res) {
  if (err?.code === '23505') {
    return res.status(409).json({ error: 'Категория с таким slug уже существует' });
  }
  if (err?.code === '23514') {
    return res.status(400).json({ error: 'Недопустимое значение поля категории' });
  }
  throw err;
}

// GET /api/companies/:id/categories — публичный список категорий магазина.
// Владелец/модератор может добавить ?all=true и увидеть неактивные категории.
router.get(
  '/:id/categories',
  optionalAuth,
  asyncHandler(async (req, res) => {
    if (!isUuid(String(req.params.id))) {
      return res.status(404).json({ error: 'Компания не найдена' });
    }
    const company = await getCompany(req.params.id);
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });
    const canManage = req.user
      ? await canManageCompanyShop(company, req.user.id, req.user.role === 'admin')
      : false;
    if ((company.status !== 'active' || !company.is_active) && !canManage) {
      return res.status(404).json({ error: 'Компания не найдена' });
    }
    const categories = await listShopCategories(company.id, canManage && req.query.all === 'true');
    res.json({ categories, company_id: company.id });
  })
);

// POST /api/companies/:id/categories — создать категорию (owner/moderator с правом «Товары»/admin).
router.post(
  '/:id/categories',
  auth,
  asyncHandler(async (req, res) => {
    if (!isUuid(String(req.params.id))) {
      return res.status(404).json({ error: 'Компания не найдена' });
    }
    const company = await getCompany(req.params.id);
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });
    const canEdit = await canManageCompanyShop(
      company, req.user.id, req.user.role === 'admin', pool, 'can_manage_products'
    );
    if (!canEdit) {
      return res.status(403).json({ error: 'Нет прав на управление категориями (нужно право «Товары»)' });
    }

    const b = req.body || {};
    const name = normalizeCategoryName(b.name);
    if (!name) {
      return res.status(400).json({ error: 'Название категории обязательно (до 120 символов)' });
    }
    try {
      const { rows } = await pool.query(
        `INSERT INTO company_categories
           (company_id, name, slug, description, sort_order, is_active)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [
          company.id,
          name,
          normalizeCategorySlug(b.slug, name),
          normalizeCategoryDescription(b.description),
          normalizeSortOrder(b.sort_order, 0),
          b.is_active === undefined ? true : b.is_active === true,
        ]
      );
      res.status(201).json({ category: rows[0] });
    } catch (err) {
      respondCategoryWriteError(err, res);
    }
  })
);

// PATCH /api/companies/:id/categories/:categoryId — обновить категорию.
router.patch(
  '/:id/categories/:categoryId',
  auth,
  asyncHandler(async (req, res) => {
    if (!isUuid(String(req.params.id))) {
      return res.status(404).json({ error: 'Компания не найдена' });
    }
    const company = await getCompany(req.params.id);
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });
    const canEdit = await canManageCompanyShop(
      company, req.user.id, req.user.role === 'admin', pool, 'can_manage_products'
    );
    if (!canEdit) {
      return res.status(403).json({ error: 'Нет прав на управление категориями (нужно право «Товары»)' });
    }
    const category = await getShopCategory(company.id, req.params.categoryId);
    if (!category) return shopCategoryNotFound(res);

    const b = req.body || {};
    const fields = ['name', 'slug', 'description', 'sort_order', 'is_active'];
    if (!fields.some((k) => b[k] !== undefined)) {
      return res.status(400).json({ error: 'Не передано ни одного поля для изменения' });
    }
    const name = b.name === undefined ? category.name : normalizeCategoryName(b.name);
    if (!name) {
      return res.status(400).json({ error: 'Название категории обязательно (до 120 символов)' });
    }
    try {
      const { rows } = await pool.query(
        `UPDATE company_categories
            SET name = $1, slug = $2, description = $3,
                sort_order = $4, is_active = $5, updated_at = now()
          WHERE id = $6 AND company_id = $7
          RETURNING *`,
        [
          name,
          b.slug === undefined ? category.slug : normalizeCategorySlug(b.slug, name),
          b.description === undefined
            ? category.description
            : normalizeCategoryDescription(b.description),
          normalizeSortOrder(b.sort_order, category.sort_order),
          b.is_active === undefined ? category.is_active : b.is_active === true,
          category.id,
          company.id,
        ]
      );
      res.json({ category: rows[0] });
    } catch (err) {
      respondCategoryWriteError(err, res);
    }
  })
);

// DELETE /api/companies/:id/categories/:categoryId — товары остаются,
// привязка к удалённой категории снимается FK ON DELETE SET NULL.
router.delete(
  '/:id/categories/:categoryId',
  auth,
  asyncHandler(async (req, res) => {
    if (!isUuid(String(req.params.id))) {
      return res.status(404).json({ error: 'Компания не найдена' });
    }
    const company = await getCompany(req.params.id);
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });
    const canEdit = await canManageCompanyShop(
      company, req.user.id, req.user.role === 'admin', pool, 'can_manage_products'
    );
    if (!canEdit) {
      return res.status(403).json({ error: 'Нет прав на управление категориями (нужно право «Товары»)' });
    }
    const category = await getShopCategory(company.id, req.params.categoryId);
    if (!category) return shopCategoryNotFound(res);

    await pool.query(
      'DELETE FROM company_categories WHERE id = $1 AND company_id = $2',
      [category.id, company.id]
    );
    res.json({ message: 'Категория удалена', category_id: category.id });
  })
);

// GET /api/companies/:id/products?category=&search=&sort=&limit=&offset=
// Публичная выдача товаров компании с фильтром по внутренней категории.
router.get(
  '/:id/products',
  optionalAuth,
  asyncHandler(async (req, res) => {
    if (!isUuid(String(req.params.id))) {
      return res.json({ listings: [], total: 0, limit: 20, offset: 0 });
    }
    const company = await getCompany(req.params.id);
    if (!company || company.status !== 'active' || !company.is_active) {
      return res.status(404).json({ error: 'Компания не найдена' });
    }
    res.json({ company_id: company.id, ...(await listShopProducts(company.id, req.query)) });
  })
);

// GET /api/companies/:id/shop — агрегированная витрина одним запросом-набором:
// компания + категории + статистика + контакты + первая страница товаров.
router.get(
  '/:id/shop',
  optionalAuth,
  asyncHandler(async (req, res) => {
    if (!isUuid(String(req.params.id))) {
      return res.status(404).json({ error: 'Компания не найдена' });
    }
    const company = await getCompany(req.params.id);
    if (!company || company.status !== 'active' || !company.is_active) {
      return res.status(404).json({ error: 'Компания не найдена' });
    }
    const isAdmin = req.user?.role === 'admin';
    const canManage = req.user
      ? await canManageCompanyShop(company, req.user.id, isAdmin)
      : false;

    const [categories, products, subscribers, owner] = await Promise.all([
      listShopCategories(company.id, canManage && req.query.all === 'true'),
      listShopProducts(company.id, {
        category: req.query.category,
        search: req.query.search,
        sort: req.query.sort,
        limit: req.query.limit ?? 12,
        offset: req.query.offset,
      }),
      pool.query(
        'SELECT count(*)::int AS count FROM company_subscribers WHERE company_id = $1',
        [company.id]
      ),
      pool.query('SELECT name AS owner_name FROM profiles WHERE id = $1', [company.user_id]),
    ]);

    res.json({
      company: serializePublicCompanyVerification({
        ...company,
        owner_name: owner.rows[0]?.owner_name ?? null,
        subscribers_count: subscribers.rows[0]?.count ?? 0,
        listings_count: products.total,
      }),
      categories,
      stats: {
        products_count: products.total,
        categories_count: categories.length,
        subscribers_count: subscribers.rows[0]?.count ?? 0,
      },
      contacts: {
        phone: company.phone || '',
        email: company.email || '',
        website: company.website || '',
        address: company.address || '',
        working_hours: company.working_hours ?? {},
        social_links: company.social_links ?? [],
      },
      products: products.listings,
      total: products.total,
      limit: products.limit,
      offset: products.offset,
    });
  })
);

// --- Подключение роута участников (модераторы) ---
// Монтируется здесь, чтобы маршруты /:id/members работали под /api/companies.
router.use('/:id/members', companyMembersRouter);

// --- Платные услуги компании ---
// GET /api/companies/:id/paid-services — активные услуги компании (owner).
router.get(
  '/:id/paid-services',
  auth,
  asyncHandler(listCompanyPaidServices)
);

// --- Subscriptions ---

// GET /api/companies/:id/subscribers/count
router.get(
  '/:id/subscribers/count',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS count FROM company_subscribers WHERE company_id = $1`,
      [req.params.id]
    );
    res.json({ count: rows[0].count });
  })
);

// GET /api/companies/:id/subscribe/check (auth)
router.get(
  '/:id/subscribe/check',
  auth,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT 1 FROM company_subscribers WHERE company_id = $1 AND user_id = $2`,
      [req.params.id, req.user.id]
    );
    res.json({ subscribed: rows.length > 0 });
  })
);

// POST /api/companies/:id/subscribe (auth)
router.post(
  '/:id/subscribe',
  auth,
  asyncHandler(async (req, res) => {
    const { rowCount } = await pool.query(
      `INSERT INTO company_subscribers (user_id, company_id)
       SELECT $1, c.id FROM companies c
        WHERE c.id = $2 AND c.is_active = true AND c.status = 'active'
       ON CONFLICT (user_id, company_id) DO NOTHING`,
      [req.user.id, req.params.id]
    );
    if (!rowCount) return res.status(404).json({ error: 'Компания не найдена' });
    res.status(201).json({ message: 'Подписка оформлена' });
  })
);

// DELETE /api/companies/:id/subscribe (auth)
router.delete(
  '/:id/subscribe',
  auth,
  asyncHandler(async (req, res) => {
    await pool.query(
      `DELETE FROM company_subscribers WHERE user_id = $1 AND company_id = $2`,
      [req.user.id, req.params.id]
    );
    res.json({ message: 'Подписка отменена' });
  })
);

// --- Invitations ---

// POST /api/companies/:id/invites (owner) — создать приглашение по email.
// Возвращает ссылку вида /company/<id>/join/<code> — ей и делятся с сотрудником.
router.post(
  '/:id/invites',
  auth,
  asyncHandler(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const rawRole = req.body?.role;
    if (rawRole !== undefined && rawRole !== null && rawRole !== '' && rawRole !== 'owner' && rawRole !== 'moderator') {
      return res.status(400).json({ error: 'Недопустимая роль приглашения' });
    }
    const role = rawRole === 'owner' ? 'owner' : 'moderator';
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return res.status(400).json({ error: 'Укажите корректный email' });
    }

    const company = (await pool.query('SELECT * FROM companies WHERE id = $1', [req.params.id])).rows[0];
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });

    // Только владелец может приглашать.
    const membership = (await pool.query(
      `SELECT 1 FROM company_members WHERE company_id = $1 AND user_id = $2 AND role = 'owner'`,
      [company.id, req.user.id]
    )).rows;
    if (req.user.role !== 'admin' && membership.length === 0) {
      return res.status(403).json({ error: 'Приглашать может только владелец' });
    }

    // Ищем пользователя по email.
    const target = (await pool.query('SELECT id FROM profiles WHERE lower(email) = $1', [email])).rows[0];
    if (!target) return res.status(404).json({ error: 'Пользователь с таким email не найден' });

    // Уже в компании?
    const existing = (await pool.query(
      `SELECT 1 FROM company_members WHERE company_id = $1 AND user_id = $2`,
      [company.id, target.id]
    )).rows;
    if (existing.length > 0) {
      return res.status(409).json({ error: 'Пользователь уже в компании' });
    }

    // Есть ли активное приглашение на этот email?
    const active = (await pool.query(
      `SELECT id FROM company_invites
        WHERE company_id = $1 AND email = $2 AND used_at IS NULL AND expires_at > now()
        ORDER BY created_at DESC LIMIT 1`,
      [company.id, email]
    )).rows;
    if (active.length > 0) {
      return res.status(409).json({ error: 'Приглашение на этот email уже отправлено' });
    }

    let code = '';
    let unique = false;
    for (let i = 0; i < 20 && !unique; i++) {
      code = generateInviteCode();
      const clash = (await pool.query('SELECT 1 FROM company_invites WHERE code = $1', [code])).rows;
      unique = clash.length === 0;
    }
    if (!unique) return res.status(500).json({ error: 'Не удалось создать код приглашения' });

    const { rows } = await pool.query(
      `INSERT INTO company_invites (company_id, email, user_id, code, role, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [company.id, email, target.id, code, role, req.user.id]
    );
    res.status(201).json({
      invite: rows[0],
      link: `/company/${company.id}/join/${code}`,
    });
  })
);

// GET /api/companies/:id/invites (owner) — список приглашений.
router.get(
  '/:id/invites',
  auth,
  asyncHandler(async (req, res) => {
    const company = (await pool.query('SELECT * FROM companies WHERE id = $1', [req.params.id])).rows[0];
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });

    const membership = (await pool.query(
      `SELECT 1 FROM company_members WHERE company_id = $1 AND user_id = $2 AND role = 'owner'`,
      [company.id, req.user.id]
    )).rows;
    if (req.user.role !== 'admin' && membership.length === 0) {
      return res.status(403).json({ error: 'Нет прав' });
    }

    const { rows } = await pool.query(
      `SELECT i.*, p.name AS user_name, p.email AS user_email
         FROM company_invites i
         LEFT JOIN profiles p ON p.id = i.user_id
        WHERE i.company_id = $1
        ORDER BY i.created_at DESC
        LIMIT 50`,
      [company.id]
    );
    res.json({ invites: rows });
  })
);

// POST /api/companies/:id/invites (owner) — отозвать приглашение.
router.delete(
  '/:id/invites/:inviteId',
  auth,
  asyncHandler(async (req, res) => {
    const company = (await pool.query('SELECT * FROM companies WHERE id = $1', [req.params.id])).rows[0];
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });

    const membership = (await pool.query(
      `SELECT 1 FROM company_members WHERE company_id = $1 AND user_id = $2 AND role = 'owner'`,
      [company.id, req.user.id]
    )).rows;
    if (req.user.role !== 'admin' && membership.length === 0) {
      return res.status(403).json({ error: 'Нет прав' });
    }

    await pool.query('DELETE FROM company_invites WHERE id = $1 AND company_id = $2', [
      req.params.inviteId,
      req.params.id,
    ]);
    res.json({ message: 'Приглашение отозвано' });
  })
);

// POST /api/companies/join/:code (auth) — вступить в компанию по ссылке.
// Приглашение с ролью owner — это передача владения: при вступлении прежний
// владелец становится модератором, companies.user_id обновляется, а новый
// владелец получает запись owner. Всё в одной транзакции, чтобы не оставить
// компанию с двумя владельцами или без владельца.
router.post(
  '/join/:code',
  auth,
  asyncHandler(async (req, res) => {
    const code = String(req.params.code || '');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // FOR UPDATE: одно и то же приглашение нельзя принять дважды.
      const invite = (await client.query(
        `SELECT * FROM company_invites WHERE code = $1 AND used_at IS NULL AND expires_at > now() FOR UPDATE`,
        [code]
      )).rows[0];

      if (!invite) {
        await client.query('ROLLBACK');
        return res.status(410).json({ error: 'Приглашение недействительно или истекло' });
      }
      if (invite.user_id !== req.user.id) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'Это приглашение не для вас' });
      }

      // Уже в компании?
      const existing = (await client.query(
        `SELECT 1 FROM company_members WHERE company_id = $1 AND user_id = $2`,
        [invite.company_id, req.user.id]
      )).rows;
      if (existing.length > 0) {
        await client.query('UPDATE company_invites SET used_at = now(), used_by = $1 WHERE id = $2', [
          req.user.id,
          invite.id,
        ]);
        await client.query('COMMIT');
        return res.json({ message: 'Вы уже в компании' });
      }

      if (invite.role === 'owner') {
        // Блокируем компанию и передаём владение.
        await client.query('SELECT id FROM companies WHERE id = $1 FOR UPDATE', [invite.company_id]);
        await client.query(
          `UPDATE company_members
              SET role = 'moderator', updated_at = now()
            WHERE company_id = $1 AND role = 'owner' AND user_id <> $2`,
          [invite.company_id, req.user.id]
        );
        await client.query(
          'UPDATE companies SET user_id = $2 WHERE id = $1',
          [invite.company_id, req.user.id]
        );
        await client.query(
          `INSERT INTO company_members
             (company_id, user_id, role, can_manage_products, can_manage_listings,
              can_manage_orders, can_manage_stories, can_respond_reviews)
           VALUES ($1, $2, 'owner', true, true, true, true, true)
           ON CONFLICT (company_id, user_id) DO UPDATE SET
             role = 'owner',
             can_manage_products = true,
             can_manage_listings = true,
             can_manage_orders = true,
             can_manage_stories = true,
             can_respond_reviews = true,
             updated_at = now()`,
          [invite.company_id, req.user.id]
        );
      } else {
        await client.query(
          `INSERT INTO company_members (company_id, user_id, role)
           VALUES ($1, $2, 'moderator')
           ON CONFLICT (company_id, user_id) DO UPDATE SET role = 'moderator', updated_at = now()`,
          [invite.company_id, req.user.id]
        );
      }

      await client.query('UPDATE company_invites SET used_at = now(), used_by = $1 WHERE id = $2', [
        req.user.id,
        invite.id,
      ]);
      await client.query('COMMIT');
      res.json({
        message: invite.role === 'owner'
          ? 'Вы вступили в компанию как владелец'
          : 'Вы вступили в компанию',
        role: invite.role,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// GET /api/companies/:id/activity — лента активности компании.
// Объединяет объявления, шопсы и посты в одном потоке по дате —
// владелец видит, что и когда публиковал кто из команды.
router.get(
  '/:id/activity',
  auth,
  asyncHandler(async (req, res) => {
    const company = await getCompany(req.params.id);
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });

    const membership = (await pool.query(
      `SELECT 1 FROM company_members WHERE company_id = $1 AND user_id = $2`,
      [company.id, req.user.id]
    )).rows;
    if (req.user.role !== 'admin' && membership.length === 0) {
      return res.status(403).json({ error: 'Нет прав' });
    }

    const events = [];

    const { rows: listings } = await pool.query(
      `SELECT id, title, created_at, status, user_id
         FROM listings WHERE company_id = $1 AND is_shop_product = true
        ORDER BY created_at DESC LIMIT 30`,
      [company.id]
    );
    for (const l of listings) {
      events.push({
        kind: 'listing',
        id: l.id,
        title: l.title,
        status: l.status,
        created_at: l.created_at,
        author_id: l.user_id,
      });
    }

    const { rows: stories } = await pool.query(
      `SELECT s.id, s.caption, s.created_at, c.user_id
         FROM company_stories s
         JOIN companies c ON c.id = s.company_id
        WHERE s.company_id = $1
        ORDER BY s.created_at DESC LIMIT 30`,
      [company.id]
    );
    for (const s of stories) {
      events.push({
        kind: 'story',
        id: s.id,
        title: s.caption || 'Шопс',
        created_at: s.created_at,
        author_id: s.user_id,
      });
    }

    const { rows: posts } = await pool.query(
      `SELECT p.id, p.title, p.created_at, c.user_id
         FROM company_posts p
         JOIN companies c ON c.id = p.company_id
        WHERE p.company_id = $1
        ORDER BY p.created_at DESC LIMIT 30`,
      [company.id]
    );
    for (const p of posts) {
      events.push({
        kind: 'post',
        id: p.id,
        title: p.title,
        created_at: p.created_at,
        author_id: p.user_id,
      });
    }

    // Подписчики — тоже активность: компания растёт.
    const { rows: subs } = await pool.query(
      `SELECT id, user_id, created_at
         FROM company_subscribers WHERE company_id = $1
        ORDER BY created_at DESC LIMIT 20`,
      [company.id]
    );
    for (const s of subs) {
      events.push({ kind: 'subscriber', id: s.id, created_at: s.created_at, author_id: s.user_id });
    }

    // Сотрудники: вступления в команду.
    const { rows: members } = await pool.query(
      `SELECT id, user_id, created_at FROM company_members
        WHERE company_id = $1 AND role = 'moderator'
        ORDER BY created_at DESC LIMIT 20`,
      [company.id]
    );
    for (const m of members) {
      events.push({ kind: 'member', id: m.id, created_at: m.created_at, author_id: m.user_id });
    }

    events.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    // Имена авторов — одним запросом.
    const authorIds = [...new Set(events.map((e) => e.author_id).filter(Boolean))];
    const authors = new Map();
    if (authorIds.length) {
      const { rows: profiles } = await pool.query(
        'SELECT id, name, business_logo FROM profiles WHERE id = ANY($1)',
        [authorIds]
      );
      for (const p of profiles) authors.set(p.id, p);
    }

    res.json({
      events: events.slice(0, 50).map((e) => ({
        ...e,
        author: e.author_id ? authors.get(e.author_id)?.name ?? 'Участник' : null,
      })),
    });
  })
);

// ============================================================
// Реальная верификация компании (заявка + решение админа)
//
// Бейдж НЕ покупается: paid-услуга co_verified может дать только
// «ускоренную проверку» (отметку в заказе/уведомление), но не
// is_verified. Единственный источник истины — verification_status
// компании, который меняют только админские эндпоинты ниже.
// ============================================================

const VERIFICATION_INN_RE = /^\d{10}$|^\d{12}$/;
const VERIFICATION_OGRN_RE = /^\d{13}$|^\d{15}$/;
const VERIFICATION_KPP_RE = /^\d{9}$/;

function cleanVerificationText(raw) {
  return typeof raw === 'string' ? raw.trim() : (raw == null ? '' : String(raw).trim());
}

/** Нормализация документов: массив строк или объектов {name,url}, 1..20 шт. */
export function normalizeVerificationDocuments(raw) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 20) return null;
  const out = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      const s = item.trim();
      if (!s || s.length > 2000) return null;
      out.push(s);
    } else if (item && typeof item === 'object' && !Array.isArray(item)) {
      const doc = {};
      for (const [key, value] of Object.entries(item)) {
        if (typeof value === 'string') doc[key] = value.trim().slice(0, 2000);
      }
      if (!doc.url && !doc.name) return null;
      out.push(doc);
    } else {
      return null;
    }
  }
  return out;
}

/**
 * Валидация заявки. Возвращает { value } либо { error } — без исключений,
 * чтобы роут мог ответить 400 с конкретным текстом.
 */
export function validateVerificationRequest(body) {
  const b = body && typeof body === 'object' ? body : {};
  const inn = cleanVerificationText(b.inn);
  if (!inn) return { error: 'ИНН обязателен' };
  if (!VERIFICATION_INN_RE.test(inn)) return { error: 'ИНН должен содержать 10 или 12 цифр' };

  const ogrn = cleanVerificationText(b.ogrn);
  if (!ogrn) return { error: 'ОГРН обязателен' };
  if (!VERIFICATION_OGRN_RE.test(ogrn)) return { error: 'ОГРН должен содержать 13 или 15 цифр' };

  const kpp = cleanVerificationText(b.kpp);
  if (!kpp) return { error: 'КПП обязателен' };
  if (!VERIFICATION_KPP_RE.test(kpp)) return { error: 'КПП должен содержать 9 цифр' };

  const legal_address = cleanVerificationText(b.legal_address);
  if (!legal_address || legal_address.length > 1000) {
    return { error: 'Юридический адрес обязателен (до 1000 символов)' };
  }
  const contact_person = cleanVerificationText(b.contact_person);
  if (!contact_person || contact_person.length > 200) {
    return { error: 'Контактное лицо обязательно (до 200 символов)' };
  }
  const website = cleanVerificationText(b.website).slice(0, 500);
  const documents = normalizeVerificationDocuments(b.documents);
  if (!documents) {
    return { error: 'Приложите от 1 до 20 подтверждающих документов' };
  }
  return { value: { inn, ogrn, kpp, legal_address, website, contact_person, documents } };
}

/**
 * Право подавать заявку: создатель компании (user_id), участник
 * owner/moderator либо отдельная роль администратора.
 */
export async function canSubmitVerificationRequest(company, userId, isAdmin, db = pool) {
  if (!company || !userId) return false;
  if (isAdmin || company.user_id === userId) return true;
  const { rows } = await db.query(
    `SELECT 1 FROM company_members
      WHERE company_id = $1 AND user_id = $2 AND role IN ('owner', 'moderator')`,
    [company.id, userId]
  );
  return rows.length > 0;
}

/**
 * Публичная сериализация компании: только безопасные поля для публичных/общих ответов.
 * Бейдж проверен = true ТОЛЬКО при verification_status='approved'.
 * Чувствительные/служебные поля (реквизиты, банк, контактное лицо, причины блокировки,
 * verified_by и т.п.) не отдаём.
 */
export function serializePublicCompanyVerification(row) {
  if (!row || typeof row !== 'object') return row;

  const verificationStatus = row.verification_status ?? 'none';
  const isVerified = verificationStatus === 'approved';

  const publicRow = {
    id: row.id,
    name: row.name,
    slug: row.slug,
    logo: row.logo ?? '',
    cover_image: row.cover_image ?? '',
    description: row.description ?? '',
    phone: row.phone ?? '',
    email: row.email ?? '',
    website: row.website ?? '',
    social_links: Array.isArray(row.social_links) ? row.social_links : (row.social_links ?? []),
    address: row.address ?? '',
    // Город и регион — публичные данные (по ним фильтруются магазины),
    // без них кабинет показывал «Город не указан» при заполненном поле.
    city: row.city ?? '',
    region: row.region ?? '',
    working_hours: row.working_hours ?? {},
    rating: row.rating ?? 0,
    reviews_count: row.reviews_count ?? 0,
    is_verified: isVerified,
    is_active: row.is_active ?? true,
    created_at: row.created_at,
    updated_at: row.updated_at,
    lat: row.lat ?? null,
    lng: row.lng ?? null,
    status: row.status,
    is_premium: row.is_premium ?? false,
    is_recommended: row.is_recommended ?? false,
    verification_status: verificationStatus,
    verified_at: row.verified_at ?? null,
  };

  // Дополнительные безопасные агрегаты, которые добавляют отдельные запросы.
  for (const key of [
    'owner_name',
    'subscribers_count',
    'subscriber_count',
    'listings_count',
    'listing_count',
    'posts_count',
  ]) {
    if (Object.prototype.hasOwnProperty.call(row, key)) publicRow[key] = row[key];
  }

  return publicRow;
}

// POST /api/companies/:id/verification/request (auth)
router.post(
  '/:id/verification/request',
  auth,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный company_id' });
    const company = await getCompany(req.params.id);
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });

    const isAdmin = req.user.role === 'admin';
    if (!(await canSubmitVerificationRequest(company, req.user.id, isAdmin))) {
      return res.status(403).json({ error: 'Заявку может подать только владелец или модератор компании' });
    }

    const { value, error } = validateVerificationRequest(req.body);
    if (error) return res.status(400).json({ error });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const active = (await client.query(
        `SELECT id, status FROM company_verification_requests
          WHERE company_id = $1 AND status IN ('pending','approved') FOR UPDATE`,
        [company.id]
      )).rows[0];
      if (active) {
        throw new HttpError(409, active.status === 'approved'
          ? 'Компания уже проверена'
          : 'Заявка уже на рассмотрении');
      }

      const { rows } = await client.query(
        `INSERT INTO company_verification_requests
           (company_id, user_id, status, inn, ogrn, kpp, legal_address,
            website, contact_person, documents, submitted_at)
         VALUES ($1,$2,'pending',$3,$4,$5,$6,$7,$8,$9,now())
         RETURNING *`,
        [
          company.id, req.user.id, value.inn, value.ogrn, value.kpp,
          value.legal_address, value.website, value.contact_person,
          JSON.stringify(value.documents),
        ]
      );
      await client.query(
        `UPDATE companies
            SET verification_status = 'pending', is_verified = false,
                verified_at = NULL, verified_by = NULL, updated_at = now()
          WHERE id = $1`,
        [company.id]
      );
      await client.query('COMMIT');

      sendAdminNotifications({
        type: 'moderation_needed',
        title: 'Новая заявка на проверку компании',
        message: `«${company.name}» ожидает проверки реквизитов`,
        link: '/admin/verification',
      }).catch(() => {});

      return res.status(201).json({ request: rows[0], verification_status: 'pending' });
    } catch (err) {
      await client.query('ROLLBACK');
      if (err instanceof HttpError) return res.status(err.status).json({ error: err.publicMessage });
      if (err?.code === '23505') {
        return res.status(409).json({ error: 'Активная заявка уже существует' });
      }
      throw err;
    } finally {
      client.release();
    }
  })
);

// GET /api/companies/:id/verification — владельцу/модератору/админу полная
// заявка, остальным только публичный статус (без реквизитов и причин отказа).
router.get(
  '/:id/verification',
  optionalAuth,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный company_id' });
    const company = await getCompany(req.params.id);
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });
    const status = company.verification_status || 'none';
    const payload = {
      company_id: company.id,
      verification_status: status,
      is_verified: status === 'approved',
      verified_at: company.verified_at || null,
    };
    const isAdmin = req.user?.role === 'admin';
    const canSeeDetails = req.user
      ? await canSubmitVerificationRequest(company, req.user.id, isAdmin)
      : false;
    if (!canSeeDetails) return res.json(payload);

    const { rows } = await pool.query(
      `SELECT * FROM company_verification_requests
        WHERE company_id = $1 ORDER BY submitted_at DESC, created_at DESC LIMIT 1`,
      [company.id]
    );
    const request = rows[0]
      ? { ...rows[0], documents: signDocumentList(rows[0].documents) }
      : null;
    return res.json({ ...payload, request });
  })
);

// AI-помощник магазина в чате: настройки и тест владельцем компании.
router.use('/:id/ai-bot', aiBotRouter);

export default router;