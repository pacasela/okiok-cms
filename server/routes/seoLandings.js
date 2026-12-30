import express from 'express';
import pool from '../db.js';
import { auth, adminOnly, asyncHandler } from '../auth.js';
import { isUuid } from '../errors.js';
import { slugify, uniqueSlug } from '../utils/slugify.js';
import cache from '../cache.js';
import { syncAutoSeoLandings } from '../seoLandingsAuto.js';
import { pingIndexNow } from '../seoIndexNow.js';

/**
 * SEO-посадочные страницы: /l/:slug
 *
 * Публично:
 *   GET  /api/seo-landings/:slug        — данные лендинга
 *   POST /api/seo-landings/:slug/view   — счётчик просмотров
 * Админка:
 *   GET/POST/PATCH/DELETE /api/seo-landings[/:id]
 *
 * Сама выдача объявлений не дублируется: страница во фронте вызывает
 * обычный /api/listings с категорией/городом/фильтром лендинга.
 */
const router = express.Router();

function cleanText(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

function cleanFilterKey(value) {
  const key = String(value ?? '').trim().toLowerCase();
  return /^[a-z0-9_]{1,60}$/.test(key) ? key : null;
}

/** Валидация и нормализация тела админского запроса. */
async function normalizeBody(b, existing = null) {
  const out = {};
  if (b.category_id !== undefined || !existing) {
    const raw = b.category_id;
    if (raw && isUuid(String(raw))) {
      const { rows } = await pool.query('SELECT id FROM categories WHERE id = $1', [raw]);
      if (!rows.length) throw new Error('Категория не найдена');
      out.category_id = raw;
    } else {
      out.category_id = null;
    }
  }
  if (b.city !== undefined || !existing) out.city = cleanText(b.city, 120);
  if (b.filter_key !== undefined || !existing) {
    const key = cleanFilterKey(b.filter_key);
    if (b.filter_key && !key) throw new Error('Некорректный ключ фильтра');
    out.filter_key = key;
  }
  if (b.filter_value !== undefined || !existing) {
    out.filter_value = cleanText(b.filter_value, 120) || null;
  }
  if (b.h1 !== undefined || !existing) out.h1 = cleanText(b.h1, 200);
  if (b.title !== undefined || !existing) out.title = cleanText(b.title, 200) || null;
  if (b.description !== undefined || !existing) out.description = cleanText(b.description, 400) || null;
  if (b.text_body !== undefined || !existing) out.text_body = cleanText(b.text_body, 20000) || null;
  if (b.is_active !== undefined) out.is_active = b.is_active !== false;
  return out;
}

/** Человекочитаемый заголовок по умолчанию: категория · город · фильтр. */
async function defaultH1({ category_id, city, filter_key, filter_value }) {
  const parts = [];
  if (category_id) {
    const { rows } = await pool.query('SELECT name FROM categories WHERE id = $1', [category_id]);
    if (rows[0]) parts.push(rows[0].name);
  }
  if (filter_value) parts.push(filter_value);
  if (city) parts.push(`в ${city}`);
  return parts.join(' ') || 'Подборка объявлений';
}

/* ------------------------------ публично ------------------------------ */

// POST /api/seo-landings/admin/sync — пересобрать авто-кластер SEO-страниц
// (ДНР/ЛНР/Крым/новые регионы, города, категории) и сбросить кэш sitemap.
router.post(
  '/admin/sync',
  auth,
  adminOnly,
  asyncHandler(async (_req, res) => {
    const count = await syncAutoSeoLandings(pool);
    cache.del('seo:sitemap');
    const { rows: all } = await pool.query('SELECT slug FROM seo_landings WHERE is_active = true LIMIT 1000');
    void pingIndexNow(['/', '/sitemap.xml', ...all.map((r) => `/l/${r.slug}`)]);
    res.json({ ok: true, count, indexed: all.length });
  })
);

// GET /api/seo-landings/:slug
router.get(
  '/:slug',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT s.id, s.slug, s.category_id, s.city, s.filter_key, s.filter_value,
              s.h1, s.title, s.description, s.text_body, s.views_count,
              c.name AS category_name, c.slug AS category_slug
         FROM seo_landings s
         LEFT JOIN categories c ON c.id = s.category_id
        WHERE s.slug = $1 AND s.is_active = true`,
      [req.params.slug]
    );
    if (!rows.length) return res.status(404).json({ error: 'Страница не найдена' });
    const { rows: related } = await pool.query(
      `SELECT slug, h1 FROM seo_landings
        WHERE is_active = true AND slug <> $1
        ORDER BY views_count DESC, updated_at DESC
        LIMIT 10`,
      [req.params.slug]
    );
    res.json({ landing: rows[0], related });
  })
);

// POST /api/seo-landings/:slug/view
router.post(
  '/:slug/view',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `UPDATE seo_landings SET views_count = views_count + 1
        WHERE slug = $1 AND is_active = true
        RETURNING views_count`,
      [req.params.slug]
    );
    res.json({ views_count: rows[0]?.views_count ?? 0 });
  })
);

/* ------------------------------- админка ------------------------------ */

// GET /api/seo-landings (admin) — список
router.get(
  '/',
  auth,
  adminOnly,
  asyncHandler(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT s.*, c.name AS category_name, c.slug AS category_slug
         FROM seo_landings s
         LEFT JOIN categories c ON c.id = s.category_id
        ORDER BY s.created_at DESC
        LIMIT 500`
    );
    res.json({ landings: rows });
  })
);

// POST /api/seo-landings (admin)
router.post(
  '/',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const data = await normalizeBody(b);
    if (!data.h1) data.h1 = await defaultH1(data);
    if (!data.h1) return res.status(400).json({ error: 'Заполните H1 или категорию' });

    const base = cleanText(b.slug, 120) || data.h1;
    const slug = await uniqueSlug(pool, 'seo_landings', slugify(base) || 'page');
    const { rows } = await pool.query(
      `INSERT INTO seo_landings
         (slug, category_id, city, filter_key, filter_value, h1, title, description, text_body, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING *`,
      [slug, data.category_id, data.city, data.filter_key, data.filter_value,
        data.h1, data.title, data.description, data.text_body, data.is_active ?? true]
    );
    cache.del('seo:sitemap');
    void pingIndexNow([`/l/${rows[0].slug}`]);
    res.status(201).json({ landing: rows[0] });
  })
);

// PATCH /api/seo-landings/:id (admin)
router.patch(
  '/:id',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const { rows: current } = await pool.query('SELECT * FROM seo_landings WHERE id = $1', [req.params.id]);
    if (!current.length) return res.status(404).json({ error: 'Страница не найдена' });
    const data = { ...current[0], ...(await normalizeBody(req.body || {}, current[0])) };
    const { rows } = await pool.query(
      `UPDATE seo_landings SET
         category_id = $1, city = $2, filter_key = $3, filter_value = $4,
         h1 = $5, title = $6, description = $7, text_body = $8,
         is_active = $9, updated_at = now()
       WHERE id = $10 RETURNING *`,
      [data.category_id, data.city, data.filter_key, data.filter_value,
        data.h1, data.title, data.description, data.text_body,
        data.is_active, req.params.id]
    );
    cache.del('seo:sitemap');
    if (rows[0]?.is_active) void pingIndexNow([`/l/${rows[0].slug}`]);
    res.json({ landing: rows[0] });
  })
);

// DELETE /api/seo-landings/:id (admin)
router.delete(
  '/:id',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Некорректный id' });
    const { rowCount } = await pool.query('DELETE FROM seo_landings WHERE id = $1', [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'Страница не найдена' });
    cache.del('seo:sitemap');
    res.json({ message: 'Страница удалена' });
  })
);

export default router;
