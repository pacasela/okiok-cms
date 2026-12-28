/**
 * Бусты компании: перенос эффекта на флаги объявления.
 *
 * Заказ в company_boosts сам по себе ничего не показывал: ни бейджа, ни
 * поднятия. Поэтому при покупке дублируем буст на существующие колонки
 * объявления, которые уже умеют отображать и сортировать:
 *   top       → promoted_until (поднятие в выдаче);
 *   highlight → highlighted_until + is_highlighted (яркая рамка);
 *   featured  → featured_until + is_featured (VIP-блок).
 * Сроки не сокращаются: GREATEST(текущий, новый) — как в company_boosts.
 */
export async function applyCompanyBoostToListing(client, { listingId, boostType, expiresAt }) {
  if (!listingId || !expiresAt) return;
  const updates = {
    top: 'promoted_until = GREATEST(COALESCE(promoted_until, now()), $2)',
    highlight: 'highlighted_until = GREATEST(COALESCE(highlighted_until, now()), $2), is_highlighted = true',
    featured: 'featured_until = GREATEST(COALESCE(featured_until, now()), $2), is_featured = true',
  };
  const set = updates[boostType];
  if (!set) return;
  await client.query(`UPDATE listings SET ${set} WHERE id = $1`, [listingId, expiresAt]);
}
