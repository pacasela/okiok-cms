import express from 'express';
import pool from '../db.js';
import { auth, asyncHandler } from '../auth.js';

const router = express.Router();

// UUID-валидация на уровне приложения: некорректный id не должен долетать
// до PostgreSQL и превращаться в "invalid input syntax for type uuid" (500).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value) => typeof value === 'string' && UUID_RE.test(value);

function asPermissions(value) {
  if (Array.isArray(value)) return value.filter((p) => typeof p === 'string');
  return [];
}

// Роли из team_members + встроенные роли из profiles.role.
// Возвращает один и тот же контракт и в /api/forum/me, и в /api/team/me.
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

// Модерация форума: admin/operator из profiles.role либо обладатель
// права forum.moderate (или '*') через гибкую систему ролей команды.
async function isModerator(user) {
  if (!user) return false;
  if (user.role === 'admin' || user.role === 'operator') return true;
  const { rows } = await pool.query(
    `SELECT 1
       FROM team_members tm
       JOIN team_roles tr ON tr.id = tm.role_id
      WHERE tm.user_id = $1
        AND (tr.slug = 'admin' OR tr.permissions ?| array['forum.moderate', '*'])
      LIMIT 1`,
    [user.id]
  );
  return rows.length > 0;
}

async function requireModerator(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Требуется авторизация' });
  }
  if (await isModerator(req.user)) return next();
  return res.status(403).json({ error: 'Недостаточно прав для модерации' });
}

// GET /api/forum/categories — активные разделы со счётчиками.
router.get(
  '/categories',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT c.*,
              (SELECT COUNT(*)::int FROM forum_topics t
                WHERE t.category_id = c.id) AS topics_count,
              (SELECT COUNT(*)::int
                 FROM forum_posts p
                 JOIN forum_topics t ON t.id = p.topic_id
                WHERE t.category_id = c.id) AS posts_count
         FROM forum_categories c
        WHERE c.is_active = true
        ORDER BY c.sort_order, c.name`
    );
    res.json({ categories: rows });
  })
);

// GET /api/forum/topics — лента тем с пагинацией и данными автора.
router.get(
  '/topics',
  asyncHandler(async (req, res) => {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 5), 50);
    const categoryId = isUuid(req.query.categoryId) ? req.query.categoryId : null;
    const offset = (page - 1) * limit;

    const where = `WHERE ($1::uuid IS NULL OR t.category_id = $1::uuid)`;
    const [list, count] = await Promise.all([
      pool.query(
        `SELECT t.*,
                p.name AS author_name, p.avatar AS author_avatar,
                p.business_name AS author_business_name,
                c.name AS category_name, c.slug AS category_slug,
                (SELECT COUNT(*)::int FROM forum_posts fp
                  WHERE fp.topic_id = t.id) AS posts_count,
                (SELECT MAX(fp.created_at) FROM forum_posts fp
                  WHERE fp.topic_id = t.id) AS last_post_at
           FROM forum_topics t
           JOIN forum_categories c ON c.id = t.category_id
           LEFT JOIN profiles p ON p.id = t.author_id
           ${where}
          ORDER BY t.is_pinned DESC, last_post_at DESC, t.created_at DESC
          LIMIT $2 OFFSET $3`,
        [categoryId, limit, offset]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS total
           FROM forum_topics t
           ${where}`,
        [categoryId]
      ),
    ]);

    res.json({
      topics: list.rows,
      total: count.rows[0]?.total ?? 0,
      page,
      limit,
    });
  })
);

// GET /api/forum/topics/:id — тема, категория и все сообщения.
router.get(
  '/topics/:id',
  asyncHandler(async (req, res) => {
    const id = req.params.id;
    if (!isUuid(id)) return res.status(404).json({ error: 'Тема не найдена' });

    // Счётчик просмотров увеличиваем одной операцией и одновременно
    // проверяем существование темы.
    const { rows } = await pool.query(
      `UPDATE forum_topics SET views = views + 1
        WHERE id = $1 RETURNING *`,
      [id]
    );
    const topicRow = rows[0];
    if (!topicRow) return res.status(404).json({ error: 'Тема не найдена' });

    const [cat, posts] = await Promise.all([
      pool.query(
        `SELECT id, slug, name, icon FROM forum_categories WHERE id = $1`,
        [topicRow.category_id]
      ),
      pool.query(
        `SELECT p.*,
                pr.name AS author_name, pr.avatar AS author_avatar,
                pr.business_name AS author_business_name
           FROM forum_posts p
           LEFT JOIN profiles pr ON pr.id = p.author_id
          WHERE p.topic_id = $1
          ORDER BY p.created_at ASC, p.id ASC`,
        [id]
      ),
    ]);

    const category = cat.rows[0] || null;
    const topic = {
      ...topicRow,
      category,
      category_name: category?.name ?? null,
      category_slug: category?.slug ?? null,
    };
    res.json({ topic, posts: posts.rows });
  })
);

// POST /api/forum/topics — новая тема вместе с первым сообщением.
router.post(
  '/topics',
  auth,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const categoryId = b.categoryId;
    const title = typeof b.title === 'string' ? b.title.trim() : '';
    const body = typeof b.body === 'string' ? b.body.trim() : '';

    if (!isUuid(categoryId)) {
      return res.status(400).json({ error: 'Некорректная категория' });
    }
    if (title.length < 3 || title.length > 200) {
      return res.status(400).json({ error: 'Заголовок должен быть от 3 до 200 символов' });
    }
    if (body.length < 1 || body.length > 10000) {
      return res.status(400).json({ error: 'Сообщение должно быть от 1 до 10000 символов' });
    }

    const client = await pool.connect();
    let topic = null;
    try {
      await client.query('BEGIN');

      const { rows: cats } = await client.query(
        `SELECT id FROM forum_categories WHERE id = $1 AND is_active = true`,
        [categoryId]
      );
      if (!cats.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Категория не найдена' });
      }

      const { rows: topics } = await client.query(
        `INSERT INTO forum_topics (category_id, author_id, title)
         VALUES ($1, $2, $3) RETURNING *`,
        [categoryId, req.user.id, title]
      );
      topic = topics[0];

      await client.query(
        `INSERT INTO forum_posts (topic_id, author_id, body, is_first)
         VALUES ($1, $2, $3, true)`,
        [topic.id, req.user.id, body]
      );

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    res.status(201).json({ topic });
  })
);

// POST /api/forum/topics/:id/posts — ответ в теме.
router.post(
  '/topics/:id/posts',
  auth,
  asyncHandler(async (req, res) => {
    const id = req.params.id;
    if (!isUuid(id)) return res.status(404).json({ error: 'Тема не найдена' });

    const body = typeof (req.body || {}).body === 'string' ? req.body.body.trim() : '';
    if (body.length < 1 || body.length > 10000) {
      return res.status(400).json({ error: 'Сообщение должно быть от 1 до 10000 символов' });
    }

    const { rows: topics } = await pool.query(
      `SELECT id, is_closed FROM forum_topics WHERE id = $1`,
      [id]
    );
    const topic = topics[0];
    if (!topic) return res.status(404).json({ error: 'Тема не найдена' });
    if (topic.is_closed) return res.status(400).json({ error: 'Тема закрыта' });

    const { rows } = await pool.query(
      `INSERT INTO forum_posts (topic_id, author_id, body, is_first)
       VALUES ($1, $2, $3, false) RETURNING *`,
      [id, req.user.id, body]
    );
    res.status(201).json({ post: rows[0] });
  })
);

// PATCH /api/forum/topics/:id — модерация темы (закреп/закрытие).
router.patch(
  '/topics/:id',
  auth,
  asyncHandler(requireModerator),
  asyncHandler(async (req, res) => {
    const id = req.params.id;
    if (!isUuid(id)) return res.status(404).json({ error: 'Тема не найдена' });

    const b = req.body || {};
    if (b.isPinned !== undefined && typeof b.isPinned !== 'boolean') {
      return res.status(400).json({ error: 'isPinned должен быть boolean' });
    }
    if (b.isClosed !== undefined && typeof b.isClosed !== 'boolean') {
      return res.status(400).json({ error: 'isClosed должен быть boolean' });
    }

    const { rows: current } = await pool.query(
      `SELECT is_pinned, is_closed FROM forum_topics WHERE id = $1`,
      [id]
    );
    const topic = current[0];
    if (!topic) return res.status(404).json({ error: 'Тема не найдена' });

    const { rows } = await pool.query(
      `UPDATE forum_topics SET is_pinned = $1, is_closed = $2
        WHERE id = $3 RETURNING *`,
      [
        b.isPinned ?? topic.is_pinned,
        b.isClosed ?? topic.is_closed,
        id,
      ]
    );
    res.json({ topic: rows[0] });
  })
);

// PATCH /api/forum/posts/:id — редактирование своего ответа.
router.patch(
  '/posts/:id',
  auth,
  asyncHandler(async (req, res) => {
    const id = req.params.id;
    if (!isUuid(id)) return res.status(404).json({ error: 'Пост не найден' });

    const body = String((req.body || {}).body ?? '').trim();
    if (body.length < 1 || body.length > 10000) {
      return res.status(400).json({ error: 'Ответ должен содержать от 1 до 10000 символов' });
    }

    const { rows } = await pool.query(
      `SELECT id, author_id FROM forum_posts WHERE id = $1`,
      [id]
    );
    const post = rows[0];
    if (!post) return res.status(404).json({ error: 'Пост не найден' });
    if (post.author_id !== req.user.id) {
      return res.status(403).json({ error: 'Можно редактировать только свой ответ' });
    }

    const upd = await pool.query(
      `UPDATE forum_posts SET body = $2, updated_at = now() WHERE id = $1 RETURNING *`,
      [id, body]
    );
    res.json({ post: upd.rows[0] });
  })
);

// DELETE /api/forum/posts/:id — автор удаляет свой ответ, модератор — любой.
router.delete(
  '/posts/:id',
  auth,
  asyncHandler(async (req, res) => {
    const id = req.params.id;
    if (!isUuid(id)) return res.status(404).json({ error: 'Пост не найден' });

    const { rows } = await pool.query(
      `SELECT id, author_id, is_first FROM forum_posts WHERE id = $1`,
      [id]
    );
    const post = rows[0];
    if (!post) return res.status(404).json({ error: 'Пост не найден' });
    if (post.is_first) {
      return res.status(400).json({ error: 'Нельзя удалить первое сообщение темы' });
    }
    if (post.author_id !== req.user.id && !(await isModerator(req.user))) {
      return res.status(403).json({ error: 'Недостаточно прав для удаления' });
    }

    await pool.query('DELETE FROM forum_posts WHERE id = $1', [id]);
    res.json({ ok: true });
  })
);

// GET /api/forum/me — роли и разрешения текущего пользователя.
router.get(
  '/me',
  auth,
  asyncHandler(async (req, res) => {
    res.json(await myAccess(req.user));
  })
);

export default router;
