import { Router } from 'express';
import { auth } from '../auth.js';
import pool from '../db.js';

const router = Router();

// GET /api/export/listings — export user's listings as CSV
router.get('/listings', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT l.title, l.price, l.currency, l.city, l.district, l.condition, l.status,
              l.views_count, l.created_at, c.name AS category_name, l.type
       FROM listings l
       LEFT JOIN categories c ON c.id = l.category_id
       WHERE l.user_id = $1
       ORDER BY l.created_at DESC`,
      [req.user.id]
    );

    if (!rows.length) {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename=listings.csv');
      return res.send('\uFEFFНазвание,Цена,Валюта,Город,Район,Состояние,Статус,Просмотры,Дата,Категория,Тип\n');
    }

    const headers = Object.keys(rows[0]);
    const csvHeader = '\uFEFF' + headers.join(',') + '\n';
    const csvRows = rows.map((r) =>
      headers.map((h) => {
        const v = r[h] ?? '';
        const s = String(v);
        return s.includes(',') || s.includes('"') || s.includes('\n')
          ? '"' + s.replace(/"/g, '""') + '"'
          : s;
      }).join(',')
    ).join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename=listings.csv');
    res.send(csvHeader + csvRows);
  } catch (e) {
    console.error('[export] listings:', e.message);
    res.status(500).json({ error: 'Не удалось выгрузить данные' });
  }
});

// GET /api/export/orders — export user's orders as CSV
router.get('/orders', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT o.title, o.price, o.currency, o.status, o.payment_status,
              o.merchant_fee, o.platform_fee, o.seller_received,
              o.created_at, o.completed_at,
              CASE WHEN o.buyer_id = $1 THEN 'Покупатель' ELSE 'Продавец' END AS role
       FROM orders o
       WHERE o.buyer_id = $1 OR o.seller_id = $1
       ORDER BY o.created_at DESC`,
      [req.user.id]
    );

    const headers = rows.length ? Object.keys(rows[0]) : ['Нет данных'];
    const csvHeader = '\uFEFF' + headers.join(',') + '\n';
    const csvRows = rows.map((r) =>
      headers.map((h) => {
        const v = r[h] ?? '';
        const s = String(v);
        return s.includes(',') || s.includes('"') || s.includes('\n')
          ? '"' + s.replace(/"/g, '""') + '"'
          : s;
      }).join(',')
    ).join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename=orders.csv');
    res.send(csvHeader + csvRows);
  } catch (e) {
    res.status(500).json({ error: 'Не удалось выгрузить данные' });
  }
});

export default router;
