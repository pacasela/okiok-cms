import pool from './db.js';
import { createNotification } from './notifications.js';

/**
 * Уведомляет авторов сохранённых поисков о новом активном объявлении.
 *
 * Критерии подписки (params): q, categoryId, city, priceMin, priceMax.
 * categoryId срабатывает и на подкатегории: объявление в «Смартфонах»
 * попадёт в подписку на «Электронику» (проверяем цепочку предков).
 *
 * Вызывается после модерации, когда объявление стало active/boosted.
 * Ошибки логируются и наружу не пробрасываются: уведомление не должно
 * ломать публикацию/модерацию.
 */
export async function notifySavedSearches(listing) {
  if (!listing || !['active', 'boosted'].includes(listing.status)) return;
  try {
    let ancestorIds = [];
    if (listing.category_id) {
      const { rows } = await pool.query(
        `WITH RECURSIVE up AS (
           SELECT id, parent_id FROM categories WHERE id = $1
           UNION ALL
           SELECT c.id, c.parent_id FROM categories c JOIN up ON c.id = up.parent_id
         )
         SELECT id FROM up`,
        [listing.category_id]
      );
      ancestorIds = rows.map((r) => r.id);
    }

    const { rows: searches } = await pool.query(
      `SELECT ss.id, ss.user_id, ss.params
         FROM saved_searches ss
         JOIN profiles p ON p.id = ss.user_id
        WHERE ss.notify = true
          AND p.is_blocked = false
          AND ss.user_id <> $1`,
      [listing.user_id]
    );

    const title = String(listing.title || '').toLowerCase();
    const description = String(listing.description || '').toLowerCase();
    const price = Number(listing.price) || 0;
    const city = String(listing.city || '').toLowerCase();

    for (const search of searches) {
      const p = search.params || {};
      if (p.categoryId && !ancestorIds.includes(p.categoryId)) continue;
      if (p.city && String(p.city).toLowerCase() !== city) continue;
      if (p.priceMin != null && price < Number(p.priceMin)) continue;
      if (p.priceMax != null && price > Number(p.priceMax)) continue;
      const q = String(p.q || '').trim().toLowerCase();
      if (q && !title.includes(q) && !description.includes(q)) continue;

      await createNotification({
        userId: search.user_id,
        type: 'saved_search',
        title: 'Новое объявление по вашему поиску',
        message: listing.title || 'Объявление',
        link: `/product/${listing.slug}`,
      });
      await pool.query('UPDATE saved_searches SET last_notified_at = now() WHERE id = $1', [
        search.id,
      ]);
    }
  } catch (err) {
    console.error('[saved-search] notify error:', err.message);
  }
}
