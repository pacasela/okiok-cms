import { Router } from 'express';
import pool from '../db.js';

const router = Router();
const SITE = 'https://okiok.ru';

// robots.txt
router.get('/robots.txt', (_req, res) => {
  res.type('text/plain').send(
`User-agent: *
Allow: /
Disallow: /admin
Disallow: /dashboard
Disallow: /messages
Disallow: /wallet
Disallow: /checkout
Disallow: /orders
Disallow: /api/

Sitemap: ${SITE}/sitemap.xml
`);
});

// sitemap.xml
router.get('/sitemap.xml', async (_req, res) => {
  try {
    const { rows: listings } = await pool.query(
      `SELECT slug, updated_at, images FROM listings
       WHERE status IN ('active','boosted') AND type = 'regular'
       ORDER BY updated_at DESC LIMIT 5000`
    );
    const { rows: categories } = await pool.query(
      `SELECT slug, name FROM categories ORDER BY name`
    );
    const { rows: auctions } = await pool.query(
      `SELECT l.slug, a.updated_at FROM auctions a
       JOIN listings l ON l.id = a.ad_id
       WHERE a.status = 'active'
       ORDER BY a.updated_at DESC LIMIT 1000`
    );

    let xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${SITE}/</loc>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>${SITE}/search</loc>
    <changefreq>daily</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>${SITE}/auctions</loc>
    <changefreq>daily</changefreq>
    <priority>0.7</priority>
  </url>`;

    for (const c of categories) {
      xml += `
  <url>
    <loc>${SITE}/category/${c.slug}</loc>
    <changefreq>daily</changefreq>
    <priority>0.6</priority>
  </url>`;
    }

    for (const l of listings) {
      const img = l.images?.[0];
      xml += `
  <url>
    <loc>${SITE}/product/${l.slug}</loc>
    <lastmod>${new Date(l.updated_at).toISOString().split('T')[0]}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>
  </url>`;
    }

    for (const a of auctions) {
      xml += `
  <url>
    <loc>${SITE}/auction/${a.slug}</loc>
    <lastmod>${new Date(a.updated_at).toISOString().split('T')[0]}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.7</priority>
  </url>`;
    }

    xml += '\n</urlset>';
    res.type('application/xml').send(xml);
  } catch (e) {
    res.status(500).type('text/plain').send('Error generating sitemap');
  }
});

export default router;
