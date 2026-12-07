import express from 'express';
import pool from '../db.js';
import { auth, optionalAuth, asyncHandler } from '../auth.js';
// resetFreeStoriesIfNeeded нужен для GET /stories/quota: он сбрасывает
// месячный счётчик бесплатных публикаций. Без этого импорта эндпоинт
// падал с ReferenceError и отдавал 500 — экран публикации шопса не
// показывал остаток бесплатных размещений.
import { chargeForStory, chargeForStoryExtension, resetFreeStoriesIfNeeded } from '../balance.js';
import { isUuid } from '../errors.js';

// Helper: company ownership check
async function isOwner(companyId, userId, isAdmin) {
  const { rows } = await pool.query('SELECT * FROM companies WHERE id = $1', [companyId]);
  const company = rows[0];
  if (!company) return { company: null };
  // Этап 2: модератор с правом can_manage_stories тоже может публиковать шопсы.
  if (isAdmin || company.user_id === userId) {
    return { company, allowed: true };
  }
  const mod = await pool.query(
    `SELECT 1 FROM company_members WHERE company_id = $1 AND user_id = $2 AND can_manage_stories = true`,
    [companyId, userId]
  );
  return { company, allowed: mod.rows.length > 0 };
}

// Лимиты видео для шопсов (из env или по умолчанию).
const STORY_VIDEO_MAX_SECONDS = parseInt(process.env.STORY_VIDEO_MAX_SECONDS, 10) || 180;
const STORY_VIDEO_MAX_MB = parseInt(process.env.STORY_VIDEO_MAX_MB, 10) || 500;

/**
 * Срок жизни личного шопса — 14 дней.
 *
 * Раньше было 24 часа, и товар успевал устареть раньше, чем его
 * начинали смотреть. За 3 дня до конца приходит напоминание с
 * предложением продлить; если продавец не продлил, обход в index.js
 * удаляет шопс вместе с его товаром.
 */
const USER_SHOP_TTL_DAYS = 14;
const USER_SHOP_TTL_MS = USER_SHOP_TTL_DAYS * 24 * 60 * 60 * 1000;
// Экспортируем для compat-слоя (/stories/upload): срок жизни шопса должен
// определяться здесь, а не копироваться в uniboard.js.
export { USER_SHOP_TTL_MS };
/** Напоминание приходит, когда до конца осталось не больше этого. */
export const USER_SHOP_REMINDER_DAYS = 3;

/** Товар шопса — только если он действительно создан вместе с ним. */
const SHOP_PRODUCT_DELETE_SQL = `
  DELETE FROM listings WHERE id = $1 AND is_shop_product = true`;

function isVideoMedia(mediaType, url) {
  if (mediaType === 'video') return true;
  // Проверка, что это действительно видео, а не только .mp4 по расширению.
  const lower = (url || '').toLowerCase();
  return /\.(mp4|webm|mov|ogg)$/.test(lower);
}

// Проверка, что объявление существует и принадлежит пользователю (или его компании).
async function canAttachListing(userId, listingId) {
  if (!isUuid(listingId)) return false;
  const { rows } = await pool.query(
    `SELECT id FROM listings WHERE id = $1
       AND status IN ('active', 'pending', 'draft')
       AND (user_id = $2 OR company_id IN (SELECT id FROM companies WHERE user_id = $2))`,
    [listingId, userId]
  );
  return rows.length > 0;
}

// Mounted at /api/stories
const storiesRouter = express.Router();

// GET /api/stories — all active, non-expired company stories with company info
storiesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT s.*, c.name AS company_name, c.slug AS company_slug, c.logo AS company_logo
       FROM company_stories s
       JOIN companies c ON c.id = s.company_id
       WHERE s.is_active = true AND s.expires_at > now() AND c.is_active = true AND c.status = 'active'
           AND (s.listing_id IS NULL OR EXISTS (SELECT 1 FROM listings l WHERE l.id = s.listing_id AND l.status IN ('active', 'boosted')))
       ORDER BY s.created_at DESC`
    );
    res.json({ stories: rows });
  })
);

// DELETE /api/stories/:id (owner/admin)
storiesRouter.delete(
  '/:id',
  auth,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM company_stories WHERE id = $1', [
      req.params.id,
    ]);
    const story = rows[0];
    if (!story) return res.status(404).json({ error: 'Шопс не найден' });

    const owner = await isOwner(story.company_id, req.user.id, req.user.role === 'admin');
    if (!owner.allowed) return res.status(403).json({ error: 'Нет прав' });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM company_stories WHERE id = $1', [req.params.id]);
      // Товар шопса живёт только рядом с ним: он создан вместе со
      // шопсом и скрыт из поиска и лент флагом is_shop_product.
      // Удалив шопс и оставив товар, мы получили бы запись, которую
      // не видит ни один интерфейс и нельзя почистить руками.
      // Флаг в условии обязателен: обычное объявление, привязанное
      // к шопсу, удалять нельзя.
      if (story.listing_id) {
        await client.query(
          `DELETE FROM listings WHERE id = $1 AND is_shop_product = true`,
          [story.listing_id]
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    res.json({ message: 'Шопс удалён' });
  })
);

// POST /api/stories/:id/views — increment story views
storiesRouter.post(
  '/:id/views',
  asyncHandler(async (req, res) => {
    await pool.query('SELECT increment_story_views($1)', [req.params.id]);
    const { rows } = await pool.query('SELECT views FROM company_stories WHERE id = $1', [
      req.params.id,
    ]);
    res.json({ views: rows[0]?.views ?? 0 });
  })
);

// ============================================================
// Личные шопсы пользователей (Этап 2)
// ============================================================

// GET /api/stories/users — активные личные шопсы.
storiesRouter.get(
  '/users',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const search = (req.query.search || '').trim();
    // include_all — админский режим (показывает неактивные/просроченные).
    // Без проверки роли любой аноним обходил фильтр активности через
    // ?include_all=true и видел снятые с публикации шопсы.
    const includeAll = req.query.include_all === 'true' && req.user?.role === 'admin';

    const params = [];
    let where = "WHERE 1=1";
    if (!includeAll) {
      where += " AND s.is_active = true AND s.expires_at > now()";
    }
    if (search) {
      params.push('%' + search + '%');
      where += " AND (p.name ILIKE $" + params.length + " OR l.title ILIKE $" + params.length + " OR s.caption ILIKE $" + params.length + ")";
    }

    params.push(limit + 1);
    params.push(offset);

    const { rows } = await pool.query(
      `SELECT s.*, p.name AS user_name, p.business_logo AS avatar,
              l.title AS listing_title, l.status AS listing_status, l.slug AS listing_slug,
              l.description AS listing_description, l.price AS listing_price, l.currency AS listing_currency,
              l.images AS listing_images, l.city AS listing_city, l.category_id AS listing_category_id
       FROM user_stories s
       LEFT JOIN profiles p ON p.id = s.user_id
       LEFT JOIN listings l ON l.id = s.listing_id AND l.status IN ('active', 'boosted')
       ${where}
       ORDER BY s.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    const hasMore = rows.length > limit;
    const stories = hasMore ? rows.slice(0, limit) : rows;
    res.json({ stories, has_more: hasMore, next_offset: offset + stories.length });
  })
);

// ============================================================
// Лента шопсов для вертикального просмотра
// ============================================================

/**
 * Догружает метаданные для ленты: лайки, счётчик ответов и подписки.
 * Три мелких агрегирующих запроса вместо одного гигантского JOIN —
 * индексы по company_story_id / user_story_id отрабатывают полностью.
 */
async function attachShopMeta(viewerId, items) {
  const vid = viewerId ?? '00000000-0000-0000-0000-000000000000';
  if (items.length === 0) return;

  // Лайки/ответы хранятся в разных колонках для магазинных и личных
  // шопсов. Агрегируем оба типа, иначе у личных шопсов счётчики всегда
  // были бы нулевыми. id — уникальные UUID в обеих таблицах, поэтому
  // одного ключа sid достаточно.
  const companyStoryIds = items.filter((i) => i.kind === 'company').map((i) => i.id);
  const userStoryIds = items.filter((i) => i.kind === 'user').map((i) => i.id);
  // В ленте владелец лежит во вложенном поле owner: {id,...}, отдельного
  // owner_id в объекте нет. Используем owner.id, иначе подписка магазина
  // всегда определяется как "не подписан".
  const companyIds = items.filter((i) => i.kind === 'company').map((i) => i.owner.id);

  const [likeR, replyR, subR] = await Promise.all([
    pool.query(
      `SELECT sid, count(*)::int AS cnt, bool_or(user_id = $3) AS liked
         FROM (
           SELECT company_story_id AS sid, user_id FROM story_likes WHERE company_story_id = ANY($1)
           UNION ALL
           SELECT user_story_id AS sid, user_id FROM story_likes WHERE user_story_id = ANY($2)
         ) t GROUP BY sid`,
      [companyStoryIds, userStoryIds, vid]
    ),
    pool.query(
      `SELECT sid, count(*)::int AS cnt
         FROM (
           SELECT company_story_id AS sid FROM story_replies WHERE company_story_id = ANY($1)
           UNION ALL
           SELECT user_story_id AS sid FROM story_replies WHERE user_story_id = ANY($2)
         ) t GROUP BY sid`,
      [companyStoryIds, userStoryIds]
    ),
    viewerId
      ? pool.query(
          `SELECT company_id FROM company_subscribers
            WHERE user_id = $1 AND company_id = ANY($2)`,
          [viewerId, companyIds]
        )
      : pool.query('SELECT 1 WHERE false'),
  ]);

  const likes = {};
  for (const r of likeR.rows) likes[r.sid] = { count: r.cnt, liked: !!r.liked };

  const replies = {};
  for (const r of replyR.rows) replies[r.sid] = r.cnt;

  const subscribed = new Set(subR.rows.map((r) => r.company_id));

  for (const item of items) {
    item.likes = likes[item.id] ?? { count: 0, liked: false };
    item.replies_count = replies[item.id] ?? 0;
    item.subscribed = item.kind === 'company' ? subscribed.has(item.owner.id) : null;
  }
}

// GET /api/stories/shops/feed?tab=foryou|following&offset=&limit=&city=&category_id= — лента шопсов.
storiesRouter.get(
  '/shops/feed',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const tab = req.query.tab === 'following' ? 'following' : 'foryou';
    const viewerId = req.user?.id ?? null;
    const limit = Math.min(20, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    // Фильтры — по привязанному тому: город и категория объявления.
    const cityFilter = (req.query.city || '').trim();
    const categoryFilter = (req.query.category_id || '').trim();

    // Единый порядок параметров для обеих веток запроса:
    //   $1 = viewerId (для viewer_liked / «Подписок»), $2 = limit, $3 = offset,
    //   далее — необязательные город и категория. Раньше значения фильтров
    //   терялись через params.slice(2), а $1/$2 переиспользовались под Limit и
    //   viewerId — фильтр по городу/категории сравнивал колонку не с тем значением.
    const fetchLimit = limit + 1;
    const params = [viewerId, fetchLimit, offset];

    let followingFilter = '';
    if (tab === 'following') {
      // Неавторизованному «Подписки» не показываем — пустая лента.
      if (!viewerId) return res.json({ stories: [], has_more: false, next_offset: 0 });
      // В «Подписках» — только магазины, на которые подписан пользователь.
      // Личные шопсы сюда не попадают: на людей подписаться нельзя.
      followingFilter = `AND c.id IN (SELECT company_id FROM company_subscribers WHERE user_id = $1)`;
    }

    /**
     * Фильтр по товару: присоединяем listings и сверяем город/категорию.
     * Если у шопса нет товара, а фильтр задан — шопс не попадает в выдачу:
     * показывать «ничего» при активном фильтре бессмысленно.
     */
    let productFilter = '';
    let productJoin = '';
    if (cityFilter) {
      params.push(cityFilter);
      productJoin = 'LEFT JOIN listings pl ON pl.id = s.listing_id';
      productFilter += ` AND pl.city = $${params.length}`;
    }
    if (categoryFilter) {
      params.push(categoryFilter);
      productJoin = 'LEFT JOIN listings pl ON pl.id = s.listing_id';
      productFilter += ` AND pl.category_id = $${params.length}`;
    }

    /**
     * Выдача «Для вас» — одна объединённая выборка из магазинных и личных
     * шопсов с оценкой интереса, а не просто «свежие сверху».
     *
     * Оценка складывается из трёх слагаемых:
     *   - свежесть: экспоненциальное затухание с e-fold ~24 ч, чтобы новые
     *     шопсы всплывали, но старые не проваливались совсем;
     *   - лайки: логарифм, чтобы один вирусный шопс не вытеснил всё остальное
     *     (линейная сумма давала бы именно этот эффект);
     *   - просмотры: тот же логарифм, но с меньшим весом — это всё-таки
     *     пассивная метрика, а лайк выражает намерение.
     * Минус за уже поставленный лайк: повторно показывать то, что человек
     * и так отметил, незачем — это место лучше отдать новому.
     *
     * created_at и id в ORDER BY — не избыточность: без них порядок при
     * равной оценке плавал бы между страницами и при пагинации шопсы
     * могли бы дублироваться или пропускаться.
     */
    const scoredFeed = `
      WITH feed AS (
        SELECT s.id, s.media_url, s.media_type, s.caption, s.cover_image, s.views,
               s.created_at, s.listing_id, s.is_out_of_stock,
               'company'::text AS kind,
               s.company_id AS owner_id,
               c.name AS owner_name, c.slug AS owner_slug,
               c.logo AS owner_avatar, c.user_id AS owner_user_id,
               (SELECT count(*) FROM story_likes sl WHERE sl.company_story_id = s.id) AS like_count,
               EXISTS (SELECT 1 FROM story_likes sl
                        WHERE sl.company_story_id = s.id AND sl.user_id = $1) AS viewer_liked
          FROM company_stories s
          JOIN companies c ON c.id = s.company_id
          ${productJoin}
         WHERE s.is_active = true AND s.expires_at > now() AND c.is_active = true AND c.status = 'active'
           AND (s.listing_id IS NULL OR EXISTS (SELECT 1 FROM listings l WHERE l.id = s.listing_id AND l.status IN ('active', 'boosted')))
           ${productFilter}
        UNION ALL
        SELECT s.id, s.media_url, s.media_type, s.caption, s.cover_image, s.views,
               s.created_at, s.listing_id,
               -- У личных шопсов пометки «нет в наличии» нет: они живут
               -- 14 дней и по истечении удаляются целиком. Колонка в
               -- UNION ALL всё равно нужна — иначе ветви разойдутся по
               -- числу полей.
               false AS is_out_of_stock,
               'user'::text AS kind,
               s.user_id AS owner_id,
               p.name, NULL::text, p.business_logo, s.user_id,
               (SELECT count(*) FROM story_likes sl WHERE sl.user_story_id = s.id) AS like_count,
               EXISTS (SELECT 1 FROM story_likes sl
                        WHERE sl.user_story_id = s.id AND sl.user_id = $1) AS viewer_liked
          FROM user_stories s
          LEFT JOIN profiles p ON p.id = s.user_id
          ${productJoin}
         WHERE s.is_active = true AND s.expires_at > now()
           AND (s.listing_id IS NULL OR EXISTS (SELECT 1 FROM listings l WHERE l.id = s.listing_id AND l.status IN ('active', 'boosted')))
           ${productFilter}
      )
      SELECT * FROM feed
       ORDER BY (
              2.0 * exp(-extract(epoch FROM (now() - created_at)) / 86400.0 / 24.0)
            + 0.9 * ln(1 + like_count)
            + 0.35 * ln(1 + views)
            - CASE WHEN viewer_liked THEN 0.6 ELSE 0 END
       ) DESC, created_at DESC, id
       LIMIT $2 OFFSET $3`;

    const { rows } =
      tab === 'foryou'
        ? await pool.query(scoredFeed, params)
        : await pool.query(
            `SELECT s.id, s.media_url, s.media_type, s.caption, s.cover_image, s.views,
                    s.created_at, s.listing_id, s.is_out_of_stock,
                    'company'::text AS kind,
                    s.company_id AS owner_id,
                    c.name AS owner_name, c.slug AS owner_slug,
                    c.logo AS owner_avatar, c.user_id AS owner_user_id,
                    0::bigint AS like_count, false AS viewer_liked
               FROM company_stories s
               JOIN companies c ON c.id = s.company_id
               ${productJoin}
              WHERE s.is_active = true AND s.expires_at > now() AND c.is_active = true AND c.status = 'active'
           AND (s.listing_id IS NULL OR EXISTS (SELECT 1 FROM listings l WHERE l.id = s.listing_id AND l.status IN ('active', 'boosted')))
                ${productFilter}
                ${followingFilter}
              ORDER BY s.created_at DESC, s.id
              LIMIT $2 OFFSET $3`,
            params
          );

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;

    // Карточки товаров одним запросом по списку id.
    const listingIds = [...new Set(page.map((r) => r.listing_id).filter(Boolean))];
    const products = new Map();
    if (listingIds.length) {
      const { rows: lrows } = await pool.query(
        `SELECT l.id, l.title, l.price, l.slug, l.images,
                l.company_category_id, cc.name AS company_category_name
           FROM listings l
           LEFT JOIN company_categories cc ON cc.id = l.company_category_id
          WHERE l.id = ANY($1)`,
        [listingIds]
      );
      for (const l of lrows) products.set(l.id, l);
    }

    const items = page.map((r) => {
      const p = r.listing_id ? products.get(r.listing_id) : null;
      return {
        id: r.id,
        kind: r.kind,
        media_url: r.media_url,
        media_type: r.media_type,
        caption: r.caption,
        cover_image: r.cover_image,
        views: r.views,
        created_at: r.created_at,
        owner: {
          id: r.owner_id,
          name: r.owner_name ?? 'Пользователь',
          slug: r.owner_slug ?? null,
          avatar: r.owner_avatar ?? '',
          user_id: r.owner_user_id,
        },
        product: p
          ? {
              id: p.id,
              title: p.title,
              price: Number(p.price),
              slug: p.slug,
              image: Array.isArray(p.images) && p.images.length ? p.images[0] : null,
              // Категория витрины компании — та же подпись, что и в
              // LISTING_SELECT, чтобы сжатая карточка шопса не расходилась
              // с полным объявлением.
              company_category_id: p.company_category_id,
              company_category_name: p.company_category_name,
            }
          : null,
        // Здесь перечисляются поля поимённо, поэтому новое придётся
        // добавить руками: без него «нет в наличии» молча пропало бы
        // из ответа, и обе разметки показали бы обычную цену.
        is_out_of_stock: !!r.is_out_of_stock,
      };
    });

    await attachShopMeta(viewerId, items);
    res.json({
      stories: items,
      has_more: hasMore,
      next_offset: offset + items.length,
    });
  })
);

// GET /api/stories/quota — сколько бесплатных шопсов осталось и цена далее.
storiesRouter.get(
  '/quota',
  auth,
  asyncHandler(async (req, res) => {
    await resetFreeStoriesIfNeeded(req.user.id, pool);
    const row = (await pool.query(
      'SELECT free_stories_used FROM profiles WHERE id = $1',
      [req.user.id]
    )).rows[0];
    const used = row?.free_stories_used ?? 0;
    const FREE_LIMIT = 3;
    res.json({
      free_limit: FREE_LIMIT,
      free_used: used,
      free_remaining: Math.max(0, FREE_LIMIT - used),
      price: 100,
    });
  })
);

// POST /api/stories/users (auth) — создать личный шопс (первые 3/мес бесплатно, потом 100₽).
storiesRouter.post(
  '/users',
  auth,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    if (!b.media_url) return res.status(400).json({ error: 'media_url обязателен' });

    // Карточка товара — опционально. Проверяем, что объявление существует
    // и принадлежит автору шопса, чтобы нельзя было привязать чужой товар.
    let listingId = null;
    if (b.listing_id) {
      if (!(await canAttachListing(req.user.id, b.listing_id))) {
        return res.status(400).json({ error: 'Товар не найден или не принадлежит вам' });
      }
      listingId = b.listing_id;
    }

    const mediaType = b.media_type || 'image';
    if (mediaType === 'video' || isVideoMedia(mediaType, b.media_url)) {
      const isVideo = isVideoMedia(mediaType, b.media_url);
      if (isVideo) {
        if (b.size_mb && b.size_mb > STORY_VIDEO_MAX_MB) {
          return res.status(400).json({ error: `Видео слишком большое. Максимум ${STORY_VIDEO_MAX_MB} МБ` });
        }
        if (b.duration_seconds && b.duration_seconds > STORY_VIDEO_MAX_SECONDS) {
          return res.status(400).json({ error: `Видео слишком длинное. Максимум ${STORY_VIDEO_MAX_SECONDS} сек` });
        }
        b.media_type = 'video';
      }
    } else if (mediaType !== 'image') {
      return res.status(400).json({ error: 'Недопустимый media_type' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const payment = await chargeForStory(req.user.id, client);

      const { rows } = await client.query(
        `INSERT INTO user_stories (user_id, media_url, media_type, caption, expires_at, cover_image, listing_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [
          req.user.id,
          b.media_url,
          b.media_type,
          b.caption || '',
          // Срок жизни задаёт только сервер. Клиентский expires_at позволял
          // выставить далёкое будущее и обойти платное продление.
          new Date(Date.now() + USER_SHOP_TTL_MS),
          b.cover_image || null,
          listingId,
        ]
      );
      await client.query('COMMIT');

      const updatedProfile = (await pool.query('SELECT balance FROM profiles WHERE id = $1', [req.user.id])).rows[0];
      res.status(201).json({ story: rows[0], balance: updatedProfile.balance, charged: payment.charged, free_remaining: payment.free_remaining });
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  })
);

// POST /api/stories/users/:id/extend (auth, только свой)
// Продление личного шопса: +14 дней от текущего срока.
storiesRouter.post(
  '/users/:id/extend',
  auth,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      'SELECT * FROM user_stories WHERE id = $1', [req.params.id]
    );
    const story = rows[0];
    if (!story) return res.status(404).json({ error: 'Шопс не найден' });
    if (story.user_id !== req.user.id) {
      return res.status(403).json({ error: 'Нет прав на продление' });
    }

    // Уже просроченный шопс удалён обходом до того, как сюда дойдёт
    // запрос: продлять нечего. Проверяем на всякий случай — вдруг
    // обход отстал, иначе человек заплатил бы за пустоту.
    if (new Date(story.expires_at) <= new Date()) {
      return res.status(410).json({ error: 'Срок шопса истёк' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const payment = await chargeForStoryExtension(req.user.id, client);

      // Отсчёт от текущего expires_at, а не от now(): если продлить
      // заранее, лишние дни не пропадут.
      const { rows: updated } = await client.query(
        `UPDATE user_stories
            SET expires_at = expires_at + ($2 || ' days')::interval,
                expiry_notified_at = NULL
          WHERE id = $1
          RETURNING *`,
        [req.params.id, String(USER_SHOP_TTL_DAYS)]
      );
      await client.query('COMMIT');

      const balance = (
        await client.query('SELECT balance FROM profiles WHERE id = $1', [req.user.id])
      ).rows[0].balance;

      res.json({
        story: updated[0],
        balance,
        charged: payment.charged,
        extended_days: USER_SHOP_TTL_DAYS,
      });
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  })
);

// DELETE /api/stories/users/:id (auth, только свой)
storiesRouter.delete(
  '/users/:id',
  auth,
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM user_stories WHERE id = $1', [req.params.id]);
    const story = rows[0];
    if (!story) return res.status(404).json({ error: 'Шопс не найден' });
    if (story.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Нет прав на удаление' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM user_stories WHERE id = $1', [req.params.id]);
      // Товар шопса создаётся вместе с ним и скрыт из поиска, лент и
      // категорий флагом is_shop_product. Оставив его после удаления
      // шопса, получили бы запись, невидимую ни в одном интерфейсе,
      // — её нельзя было бы ни найти, ни почистить. listing_filter_values
      // уходит по ON DELETE CASCADE.
      // Условие по флагу обязательно: обычное объявление, которое
      // пользователь привязал к шопсу, удалять нельзя.
      if (story.listing_id) {
        await client.query(
          `DELETE FROM listings WHERE id = $1 AND is_shop_product = true`,
          [story.listing_id]
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    res.json({ message: 'Шопс удалён' });
  })
);

// POST /api/stories/users/:id/views — запись просмотра + инкремент.
storiesRouter.post(
  '/users/:id/views',
  auth,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const story = await pool.query('SELECT * FROM user_stories WHERE id = $1', [id]);
    if (story.rowCount === 0) return res.status(404).json({ error: 'Шопс не найден' });
    // Записываем уникальный просмотр (только не автор).
    if (story.rows[0].user_id !== req.user.id) {
      await pool.query(
        `INSERT INTO story_views (user_story_id, viewer_id)
         VALUES ($1, $2)
         ON CONFLICT (user_story_id, viewer_id) DO NOTHING`,
        [id, req.user.id]
      );
    }
    await pool.query('SELECT increment_user_story_views($1)', [id]);
    const { rows } = await pool.query('SELECT views FROM user_stories WHERE id = $1', [id]);
    res.json({ views: rows[0]?.views ?? 0 });
  })
);

// Mounted at /api/companies/:companyId/stories
const companyStoriesRouter = express.Router({ mergeParams: true });

// GET /api/companies/:id/stories
companyStoriesRouter.get(
  '/',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const company = (await pool.query('SELECT * FROM companies WHERE id = $1', [req.params.companyId])).rows[0];
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });
    const isAdmin = req.user?.role === 'admin';
    const isMember = req.user
      ? (await pool.query(
          `SELECT 1 FROM company_members WHERE company_id = $1 AND user_id = $2`,
          [company.id, req.user.id]
        )).rowCount > 0 || company.user_id === req.user.id
      : false;
    if ((company.status !== 'active' || !company.is_active) && !isAdmin && !isMember) {
      return res.status(404).json({ error: 'Компания не найдена' });
    }
    const { rows } = await pool.query(
      `SELECT s.*, c.name AS company_name, c.slug AS company_slug, c.logo AS company_logo
       FROM company_stories s
       JOIN companies c ON c.id = s.company_id
       WHERE s.company_id = $1 AND s.is_active = true AND s.expires_at > now()
       ORDER BY s.created_at DESC`,
      [req.params.companyId]
    );
    res.json({ stories: rows });
  })
);

// PATCH /api/companies/:companyId/stories/:storyId/availability
// Пометить шопс «Нет в наличии» или вернуть товар в продажу.
companyStoriesRouter.patch(
  '/:storyId/availability',
  auth,
  asyncHandler(async (req, res) => {
    const { company, allowed } = await isOwner(
      req.params.companyId,
      req.user.id,
      req.user.role === 'admin'
    );
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });
    if (!allowed) return res.status(403).json({ error: 'Нет прав' });

    const outOfStock = (req.body || {}).is_out_of_stock === true;

    const { rows } = await pool.query(
      'SELECT * FROM company_stories WHERE id = $1 AND company_id = $2',
      [req.params.storyId, req.params.companyId]
    );
    const story = rows[0];
    if (!story) return res.status(404).json({ error: 'Шопс не найден' });

    // Пометка относится к карточке товара под роликом. У шопса без
    // товара её ставить не на что — иначе в ленте появилась бы плашка
    // «Нет в наличии» без того, что sold out.
    if (outOfStock && !story.listing_id) {
      return res.status(400).json({ error: 'У шопса нет товара' });
    }

    const updated = await pool.query(
      `UPDATE company_stories SET is_out_of_stock = $1
        WHERE id = $2 RETURNING *`,
      [outOfStock, req.params.storyId]
    );
    res.json({ story: updated.rows[0] });
  })
);

// POST /api/companies/:id/stories (owner/moderator) — платно: первые 3/мес бесплатно, далее 100₽
companyStoriesRouter.post(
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
    if (!b.media_url) return res.status(400).json({ error: 'media_url обязателен' });

    // Карточка товара — только из объявлений этой компании.
    let listingId = null;
    if (b.listing_id) {
      const { rows } = await pool.query(
        `SELECT id FROM listings WHERE id = $1 AND company_id = $2 AND status = 'active'`,
        [b.listing_id, company.id]
      );
      if (rows.length === 0) {
        return res.status(400).json({ error: 'Товар не найден или не принадлежит магазину' });
      }
      listingId = b.listing_id;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Списание за шопс (первые 3/мес бесплатно)
      const payment = await chargeForStory(req.user.id, client);

      const { rows } = await client.query(
        `INSERT INTO company_stories (company_id, media_url, media_type, caption, expires_at, cover_image, listing_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [
          req.params.companyId,
          b.media_url,
          b.media_type || 'image',
          b.caption || '',
          // Срок жизни задаёт только сервер (см. личный шопс выше).
          new Date(Date.now() + 24 * 60 * 60 * 1000),
          b.cover_image || null,
          listingId,
        ]
      );
      await client.query('COMMIT');

      const updatedProfile = (await pool.query('SELECT balance FROM profiles WHERE id = $1', [req.user.id])).rows[0];
      res.status(201).json({ story: rows[0], balance: updatedProfile.balance, charged: payment.charged, free_remaining: payment.free_remaining });
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  })
);

export { storiesRouter, companyStoriesRouter };

// ============================================================
// Story Likes & Replies (mounted at /api/stories)
// ============================================================

// POST /api/stories/:type/:id/like — toggle like (type = 'user' | 'company')
storiesRouter.post('/:type/:id/like', auth, asyncHandler(async (req, res) => {
  const { type, id } = req.params;
  const col = type === 'user' ? 'user_story_id' : (type === 'company' ? 'company_story_id' : null);
  if (!col) return res.status(400).json({ error: 'Некорректный тип (ожидается user или company)' });
  if (!isUuid(id)) return res.status(400).json({ error: 'Некорректный id' });
  const otherCol = type === 'user' ? 'company_story_id' : 'user_story_id';

  const existing = (await pool.query(
    `SELECT id FROM story_likes WHERE ${col} = $1 AND user_id = $2`,
    [id, req.user.id]
  )).rows[0];

  if (existing) {
    await pool.query('DELETE FROM story_likes WHERE id = $1', [existing.id]);
    res.json({ liked: false });
  } else {
    await pool.query(
      `INSERT INTO story_likes (${col}, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [id, req.user.id]
    );
    res.json({ liked: true });
  }
}));

// GET /api/stories/:type/:id/likes — get likes count + whether current user liked
storiesRouter.get('/:type/:id/likes', optionalAuth, asyncHandler(async (req, res) => {
  const { type, id } = req.params;
  const col = type === 'user' ? 'user_story_id' : (type === 'company' ? 'company_story_id' : null);
  if (!col) return res.status(400).json({ error: 'Некорректный тип (ожидается user или company)' });
  if (!isUuid(id)) return res.status(400).json({ error: 'Некорректный id' });

  const countR = await pool.query(`SELECT count(*)::int as cnt FROM story_likes WHERE ${col} = $1`, [id]);
  let liked = false;
  if (req.user) {
    const lr = await pool.query(`SELECT 1 FROM story_likes WHERE ${col} = $1 AND user_id = $2`, [id, req.user.id]);
    liked = lr.rows.length > 0;
  }
  res.json({ count: countR.rows[0].cnt, liked });
}));

// GET /api/stories/:type/:id/replies — list replies for a story
storiesRouter.get('/:type/:id/replies', asyncHandler(async (req, res) => {
  const { type, id } = req.params;
  const col = type === 'user' ? 'user_story_id' : (type === 'company' ? 'company_story_id' : null);
  if (!col) return res.status(400).json({ error: 'Некорректный тип (ожидается user или company)' });
  if (!isUuid(id)) return res.status(400).json({ error: 'Некорректный id' });

  const { rows } = await pool.query(
    `SELECT r.*, p.name AS user_name, p.business_logo AS avatar
     FROM story_replies r
     LEFT JOIN profiles p ON p.id = r.user_id
     WHERE r.${col} = $1
     ORDER BY r.created_at ASC
     LIMIT 50`,
    [id]
  );
  res.json({ replies: rows });
}));

// POST /api/stories/:type/:id/replies — send reply to a story
storiesRouter.post('/:type/:id/replies', auth, asyncHandler(async (req, res) => {
  const { type, id } = req.params;
  const col = type === 'user' ? 'user_story_id' : (type === 'company' ? 'company_story_id' : null);
  if (!col) return res.status(400).json({ error: 'Некорректный тип (ожидается user или company)' });
  if (!isUuid(id)) return res.status(400).json({ error: 'Некорректный id' });
  const msg = (req.body?.message || '').trim();
  if (!msg) return res.status(400).json({ error: 'Сообщение обязательно' });
  if (msg.length > 2000) return res.status(400).json({ error: 'Сообщение слишком длинное' });

  // Резолвим целевой шопс ДО записи: заодно узнаём автора и привязанный
  // товар и отсекаем ответы на снятые/просроченные шопсы. Раньше ответ
  // сохранялся, а создание диалога падало на несуществующих колонках
  // (participant1_id/content) — ответ оставался «сиротой», повтор плодил дубли.
  let targetUserId = null;
  let listingId = null;
  if (type === 'company') {
    const story = (await pool.query(
      `SELECT s.listing_id, c.user_id AS owner_id
         FROM company_stories s JOIN companies c ON c.id = s.company_id
        WHERE s.id = $1 AND s.is_active = true AND s.expires_at > now()`,
      [id]
    )).rows[0];
    if (!story) return res.status(404).json({ error: 'Шопс не найден' });
    targetUserId = story.owner_id;
    listingId = story.listing_id;
  } else {
    const story = (await pool.query(
      `SELECT user_id, listing_id FROM user_stories
        WHERE id = $1 AND is_active = true AND expires_at > now()`,
      [id]
    )).rows[0];
    if (!story) return res.status(404).json({ error: 'Шопс не найден' });
    targetUserId = story.user_id;
    listingId = story.listing_id;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO story_replies (${col}, user_id, message) VALUES ($1, $2, $3) RETURNING *`,
      [id, req.user.id, msg]
    );

    // Авто-диалог с автором шопса (если отвечаем не сами себе).
    let conversationId = null;
    if (targetUserId && targetUserId !== req.user.id) {
      let conv;
      if (listingId) {
        // Тот же диалог, что создаёт кнопка «Написать продавцу»:
        // дедуп по UNIQUE(listing_id, buyer_id).
        conv = (await client.query(
          `INSERT INTO conversations (listing_id, buyer_id, seller_id, conversation_type)
           VALUES ($1, $2, $3, 'personal')
           ON CONFLICT (listing_id, buyer_id) DO UPDATE SET listing_id = EXCLUDED.listing_id
           RETURNING id`,
          [listingId, req.user.id, targetUserId]
        )).rows[0];
      } else {
        conv = (await client.query(
          `SELECT id FROM conversations
            WHERE buyer_id = $1 AND seller_id = $2 AND listing_id IS NULL AND conversation_type = 'personal'
            LIMIT 1`,
          [req.user.id, targetUserId]
        )).rows[0];
        if (!conv) {
          conv = (await client.query(
            `INSERT INTO conversations (buyer_id, seller_id, conversation_type)
             VALUES ($1, $2, 'personal') RETURNING id`,
            [req.user.id, targetUserId]
          )).rows[0];
        }
      }
      conversationId = conv.id;
      await client.query(
        `INSERT INTO messages (conversation_id, sender_id, sender_type, body)
         VALUES ($1, $2, 'user', $3)`,
        [conversationId, req.user.id, `Ответ на шопс: "${msg}"`]
      );
    }
    await client.query('COMMIT');
    res.status(201).json({ reply: rows[0], conversation_id: conversationId });
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}));

export default storiesRouter;