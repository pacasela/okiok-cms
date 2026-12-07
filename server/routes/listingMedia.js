import express from 'express';
import pool from '../db.js';
import { auth, optionalAuth, asyncHandler } from '../auth.js';

const router = express.Router();

const VIDEO_HOSTS = [
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be',
  'vk.com', 'vk.ru', 'm.vk.com', 'rutube.ru', 'ok.ru', 't.me',
];

function isValidUrl(value, kind) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  // Локально загруженный файл через существующий /api/upload.
  if (/^\/uploads\/[A-Za-z0-9._-]+\.(jpe?g|png|webp|gif|mp4|webm|mov|m4v)$/i.test(raw)) return raw;
  try {
    const u = new URL(raw);
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    if (kind === 'video' && !VIDEO_HOSTS.includes(u.hostname.toLowerCase())) return null;
    if (raw.length > 2000) return null;
    return raw;
  } catch {
    return null;
  }
}

async function canModify(req, listingId) {
  const { rows } = await pool.query('SELECT user_id FROM listings WHERE id = $1', [listingId]);
  if (!rows[0]) return false;
  return rows[0].user_id === req.user.id || req.user.role === 'admin';
}

router.get('/:id/media', optionalAuth, asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, listing_id, kind, url, provider, poster, mime_type, duration, sort_order
     FROM listing_media WHERE listing_id = $1 ORDER BY kind, sort_order, created_at`,
    [req.params.id]
  );
  // Защищённые поля никогда не попадают в публичный медиа-ответ.
  res.json({ media: rows });
}));

router.post('/:id/media', auth, asyncHandler(async (req, res) => {
  if (!(await canModify(req, req.params.id))) {
    return res.status(403).json({ error: 'Нет доступа к объявлению' });
  }
  const b = req.body || {};
  const kind = b.kind === 'video' ? 'video' : 'image';
  const url = isValidUrl(b.url, kind);
  if (!url) {
    return res.status(400).json({ error: kind === 'video'
      ? 'Разрешены ссылки на YouTube, VK, Rutube, OK, Telegram или загруженное видео'
      : 'Недопустимый URL изображения' });
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO listing_media
         (listing_id, kind, url, provider, poster, mime_type, size_bytes, duration, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (listing_id, url) DO UPDATE SET sort_order = EXCLUDED.sort_order
       RETURNING *`,
      [req.params.id, kind, url, b.provider || '', b.poster || '', b.mime_type || '',
       b.size_bytes || null, b.duration || null, Number(b.sort_order) || 0]
    );
    res.status(201).json({ media: rows[0] });
  } catch (e) {
    if (e.code === '23503') return res.status(404).json({ error: 'Объявление не найдено' });
    throw e;
  }
}));

router.delete('/:id/media/:mediaId', auth, asyncHandler(async (req, res) => {
  if (!(await canModify(req, req.params.id))) {
    return res.status(403).json({ error: 'Нет доступа к объявлению' });
  }
  await pool.query('DELETE FROM listing_media WHERE id = $1 AND listing_id = $2',
    [req.params.mediaId, req.params.id]);
  res.json({ ok: true });
}));

export default router;
