import express from 'express';
import pool from '../db.js';
import { auth, optionalAuth, asyncHandler } from '../auth.js';

// Helper: компанию может вести создатель, админ и участник с правом контента.
// Владелец проходит всегда; модератор — только с флагом can_manage_stories
// (он же «Шопсы и посты»). Раньше любой модератор проходил по role IN (...)
// и флаг для постов не работал.
async function isOwner(companyId, userId, isAdmin) {
  const { rows } = await pool.query(
    `SELECT c.*,
            EXISTS (SELECT 1 FROM company_members m
                     WHERE m.company_id = c.id AND m.user_id = $2
                       AND (m.role = 'owner' OR (m.role = 'moderator' AND m.can_manage_stories = true))) AS is_member
       FROM companies c WHERE c.id = $1`,
    [companyId, userId]
  );
  const company = rows[0];
  if (!company) return { company: null };
  return { company, allowed: isAdmin || company.user_id === userId || company.is_member };
}

// Mounted at /api/companies/:companyId/posts
const router = express.Router({ mergeParams: true });

// GET /api/companies/:companyId/posts
router.get(
  '/',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const { company, allowed } = await isOwner(
      req.params.companyId,
      req.user?.id,
      req.user?.role === 'admin'
    );
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });
    // Публикация постов неодобренной компании недопустима; владелец/админ
    // видит свои черновики в том числе до модерации.
    const visibility = allowed
      ? ''
      : 'AND c.is_active = true AND c.status = $2';
    const params = allowed ? [req.params.companyId] : [req.params.companyId, 'active'];
    const { rows } = await pool.query(
      `SELECT p.* FROM company_posts p
       JOIN companies c ON c.id = p.company_id
       WHERE p.company_id = $1 ${visibility}
       ORDER BY p.is_pinned DESC, p.created_at DESC`,
      params
    );
    res.json({ posts: rows });
  })
);

// POST /api/companies/:companyId/posts (owner)
router.post(
  '/',
  auth,
  asyncHandler(async (req, res) => {
    const { company, allowed } = await isOwner(
      req.params.companyId,
      req.user.id,
      req.user.role === 'admin'
    );
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });
    if (!allowed) return res.status(403).json({ error: 'Нет прав' });

    const b = req.body || {};
    const { rows } = await pool.query(
      `INSERT INTO company_posts (company_id, title, content, media_urls, is_pinned)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [
        req.params.companyId,
        b.title || '',
        b.content || '',
        JSON.stringify(b.media_urls || []),
        b.is_pinned || false,
      ]
    );
    res.status(201).json({ post: rows[0] });
  })
);

// PATCH /api/companies/:companyId/posts/:postId (owner/admin)
router.patch(
  '/:postId',
  auth,
  asyncHandler(async (req, res) => {
    const postRes = await pool.query('SELECT * FROM company_posts WHERE id = $1', [
      req.params.postId,
    ]);
    const post = postRes.rows[0];
    if (!post) return res.status(404).json({ error: 'Пост не найден' });

    const { allowed } = await isOwner(post.company_id, req.user.id, req.user.role === 'admin');
    if (!allowed) return res.status(403).json({ error: 'Нет прав' });

    const b = req.body || {};
    const { rows } = await pool.query(
      `UPDATE company_posts SET
         title = $1, content = $2, media_urls = $3, is_pinned = $4
       WHERE id = $5 RETURNING *`,
      [
        b.title ?? post.title,
        b.content ?? post.content,
        b.media_urls ? JSON.stringify(b.media_urls) : post.media_urls,
        b.is_pinned ?? post.is_pinned,
        req.params.postId,
      ]
    );
    res.json({ post: rows[0] });
  })
);

// PATCH /api/companies/:companyId/posts/:postId/pin — toggle pin
router.patch(
  '/:postId/pin',
  auth,
  asyncHandler(async (req, res) => {
    const postRes = await pool.query('SELECT * FROM company_posts WHERE id = $1', [
      req.params.postId,
    ]);
    const post = postRes.rows[0];
    if (!post) return res.status(404).json({ error: 'Пост не найден' });

    const { allowed } = await isOwner(post.company_id, req.user.id, req.user.role === 'admin');
    if (!allowed) return res.status(403).json({ error: 'Нет прав' });

    const { rows } = await pool.query(
      `UPDATE company_posts SET is_pinned = $1 WHERE id = $2 RETURNING *`,
      [!post.is_pinned, req.params.postId]
    );
    res.json({ post: rows[0] });
  })
);

// DELETE /api/companies/:companyId/posts/:postId (owner/admin)
router.delete(
  '/:postId',
  auth,
  asyncHandler(async (req, res) => {
    const postRes = await pool.query('SELECT * FROM company_posts WHERE id = $1', [
      req.params.postId,
    ]);
    const post = postRes.rows[0];
    if (!post) return res.status(404).json({ error: 'Пост не найден' });

    const { allowed } = await isOwner(post.company_id, req.user.id, req.user.role === 'admin');
    if (!allowed) return res.status(403).json({ error: 'Нет прав' });

    await pool.query('DELETE FROM company_posts WHERE id = $1', [req.params.postId]);
    res.json({ message: 'Пост удалён' });
  })
);

export default router;