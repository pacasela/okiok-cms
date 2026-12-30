import { Router } from 'express';
import pool from '../db.js';
import cache, { TTL } from '../cache.js';

const router = Router();
const SITE = String(process.env.PUBLIC_SITE_URL || 'https://okiok.ru').replace(/\/+$/, '');

// Приватные разделы не должны попадать в индекс. Список синхронизирован с
// NOINDEX_PREFIXES в server/html-meta.js.
const DISALLOW = [
  '/admin',
  '/dashboard',
  '/operator',
  '/messages',
  '/support',
  '/wallet',
  '/notifications',
  '/create',
  '/edit/',
  '/promote/',
  '/signin',
  '/signup',
  '/forgot',
  '/reset-password',
  '/verify-email',
  '/payment-success',
  '/payment-error',
  '/company/join/',
  '/company/edit',
  '/forum/topic/',
  '/search',
  '/api/',
];

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Slug -> безопасный сегмент URL (кириллица и пробелы кодируются). */
function slugPath(prefix, slug) {
  try {
    return `${prefix}/${encodeURIComponent(String(slug))}`;
  } catch {
    return `${prefix}/${encodeURIComponent('item')}`;
  }
}

function urlEntry(loc, { changefreq = 'weekly', priority = '0.6', lastmod } = {}) {
  const lastmodTag = lastmod ? `\n    <lastmod>${escapeXml(String(lastmod).slice(0, 10))}</lastmod>` : '';
  return `
  <url>
    <loc>${escapeXml(loc)}</loc>${lastmodTag}
    <changefreq>${changefreq}</changefreq>
    <priority>${priority}</priority>
  </url>`;
}

// robots.txt
router.get('/robots.txt', (_req, res) => {
  const disallow = DISALLOW.map((path) => `Disallow: ${path}`).join('\n');
  res.type('text/plain').send(
`User-agent: *
Allow: /
${disallow}

Sitemap: ${SITE}/sitemap.xml
`
  );
});

// sitemap.xml
router.get('/sitemap.xml', async (_req, res) => {
  const cached = cache.get('seo:sitemap');
  if (cached) {
    return res.type('application/xml').send(cached);
  }
  try {
    const [{ rows: listings }, { rows: categories }, { rows: companies }, { rows: landings }] = await Promise.all([
      pool.query(
        `SELECT slug, updated_at, images FROM listings
         WHERE status IN ('active','boosted') AND type = 'regular' AND is_shop_product = false
         ORDER BY updated_at DESC LIMIT 5000`
      ),
      pool.query(
        `SELECT slug FROM categories WHERE is_active = true ORDER BY name`
      ),
      pool.query(
        `SELECT slug, updated_at FROM companies
         WHERE is_active = true AND status = 'active'
         ORDER BY updated_at DESC LIMIT 5000`
      ),
      // SEO-лендинги (/l/:slug): регионы, города, категории, «купить/продать».
      pool.query(
        `SELECT slug, updated_at FROM seo_landings
         WHERE is_active = true
         ORDER BY updated_at DESC LIMIT 2000`
      ),
    ]);

    const staticPages = [
      ['/', '1.0'],
      ['/catalog', '0.8'],
      ['/shops', '0.7'],
      ['/stores', '0.7'],
      ['/pricing', '0.6'],
      ['/rules', '0.4'],
      ['/contacts', '0.4'],
      ['/offer', '0.3'],
      ['/privacy', '0.3'],
      ['/user-agreement', '0.3'],
    ];

    let xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`;

    for (const [path, priority] of staticPages) {
      xml += urlEntry(`${SITE}${path}`, { changefreq: 'daily', priority });
    }

    for (const l of landings) {
      xml += urlEntry(`${SITE}/l/${encodeURIComponent(l.slug)}`, {
        changefreq: 'daily',
        priority: '0.9',
        lastmod: l.updated_at ? new Date(l.updated_at).toISOString() : undefined,
      });
    }

    for (const c of categories) {
      xml += urlEntry(`${SITE}${slugPath('/category', c.slug)}`, { changefreq: 'daily', priority: '0.6' });
    }

    for (const c of companies) {
      xml += urlEntry(`${SITE}${slugPath('/company', c.slug)}`, {
        changefreq: 'weekly',
        priority: '0.6',
        lastmod: c.updated_at ? new Date(c.updated_at).toISOString() : undefined,
      });
    }

    for (const l of listings) {
      xml += urlEntry(`${SITE}${slugPath('/product', l.slug)}`, {
        changefreq: 'weekly',
        priority: '0.7',
        lastmod: l.updated_at ? new Date(l.updated_at).toISOString() : undefined,
      });
    }

    xml += '\n</urlset>';
    cache.set('seo:sitemap', xml, TTL.MEDIUM);
    res.type('application/xml').send(xml);
  } catch (e) {
    res.status(500).type('text/plain').send('Error generating sitemap');
  }
});

export default router;
