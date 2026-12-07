import pool from './db.js';
import { badRequest } from './errors.js';

/**
 * Promo campaigns engine.
 *
 * Campaign types:
 *  - balance: give N rubles to user balance
 *  - discount_service: discount on paid services
 *  - discount_commission: reduced platform commission
 *
 * Filters:
 *  - all: everyone
 *  - birthday: only users whose birthday is today
 *  - new_users: registered within N days
 */

/** Validate and apply a promo code for a user. */
export async function applyPromoCode({ code, userId }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: campaigns } = await client.query(
      `SELECT * FROM promo_campaigns WHERE code = $1 AND is_active = true FOR UPDATE`,
      [code.trim().toUpperCase()]
    );
    const campaign = campaigns[0];
    if (!campaign) throw badRequest('Промокод не найден');

    // Check validity period
    const now = new Date();
    if (campaign.starts_at && new Date(campaign.starts_at) > now) {
      throw badRequest('Промокод ещё не активен');
    }
    if (campaign.ends_at && new Date(campaign.ends_at) < now) {
      throw badRequest('Срок действия промокода истёк');
    }

    // Check total uses
    if (campaign.max_uses_total != null) {
      const { rows: [{ count }] } = await client.query(
        `SELECT COUNT(*)::int AS count FROM promo_redemptions WHERE campaign_id = $1`,
        [campaign.id]
      );
      if (count >= campaign.max_uses_total) {
        throw badRequest('Промокод полностью использован');
      }
    }

    // Check per-user uses
    if (campaign.max_uses_per_user != null) {
      const { rows: [{ count }] } = await client.query(
        `SELECT COUNT(*)::int AS count FROM promo_redemptions WHERE campaign_id = $1 AND user_id = $2`,
        [campaign.id, userId]
      );
      if (count >= campaign.max_uses_per_user) {
        throw badRequest('Вы уже использовали этот промокод');
      }
    }

    // Check filter eligibility
    const { rows: userRows } = await client.query(
      `SELECT id, birthday, created_at FROM profiles WHERE id = $1`,
      [userId]
    );
    const user = userRows[0];
    if (!user) throw badRequest('Пользователь не найден');

    if (campaign.filter_type === 'birthday') {
      if (!user.birthday) {
        throw badRequest('Этот промокод доступен только именинникам. Укажите дату рождения в профиле.');
      }
      const today = new Date();
      const bday = new Date(user.birthday);
      // Check if today is user's birthday (month+day match)
      if (today.getMonth() !== bday.getMonth() || today.getDate() !== bday.getDate()) {
        throw badRequest('Этот промокод доступен только в ваш день рождения');
      }
    }

    if (campaign.filter_type === 'new_users') {
      // new_users = зарегистрированы НЕДАВНО (внутри последних N дней).
      // Раньше условие было инвертировано и промо получали «старые» аккаунты.
      const days = Number(campaign.filter_new_users_days) || 7;
      const cutoff = new Date(now.getTime() - days * 86400000);
      if (new Date(user.created_at) < cutoff) {
        throw badRequest(`Этот промокод доступен только новым пользователям (зарегистрированным за последние ${days} дней)`);
      }
    }

    // Минимальная сумма пополнений: промо выдаётся только тем, кто уже
    // пополнил баланс хотя бы на min_balance_topup (0 — без требования).
    const minTopup = Number(campaign.min_balance_topup) || 0;
    if (minTopup > 0) {
      const { rows: [{ total }] } = await client.query(
        `SELECT COALESCE(SUM(amount), 0)::numeric AS total
           FROM order_transactions
          WHERE to_user_id = $1 AND type = 'topup' AND status = 'completed'`,
        [userId]
      );
      if (Number(total) < minTopup) {
        throw badRequest(`Для этого промокода нужно пополнить баланс минимум на ${minTopup} ₽`);
      }
    }

    // Apply the promo based on type
    let appliedAmount = 0;
    if (campaign.type === 'balance') {
      appliedAmount = Number(campaign.value);
    }

    // Для скидочных промокодов redemption создаётся ТОЛЬКО внутри транзакции
    // покупки (consumePromoDiscountTx). Иначе apply-запрос сжигал use, а покупка
    // списывала полную цену — промокод фактически не работал.
    if (campaign.type === 'balance') {
      try {
        await client.query(
          `INSERT INTO promo_redemptions (campaign_id, user_id, amount)
           VALUES ($1, $2, $3)
           RETURNING id`,
          [campaign.id, userId, appliedAmount]
        );
      } catch (e) {
        if (e && e.code === '23505') throw badRequest('Вы уже использовали этот промокод');
        throw e;
      }

      await client.query(
        `UPDATE profiles SET balance = balance + $1 WHERE id = $2`,
        [appliedAmount, userId]
      );
      await client.query(
        `INSERT INTO payment_transactions (user_id, type, amount, description, status, paid_at)
         VALUES ($1, 'promo_bonus', $2, $3, 'paid', now())`,
        [userId, appliedAmount, `Промокод ${campaign.code}: ${campaign.name}`]
      );
    }
    // discount_service and discount_commission are validated at checkout time,
    // not applied immediately.

    await client.query('COMMIT');

    return {
      success: true,
      campaign: {
        id: campaign.id,
        name: campaign.name,
        code: campaign.code,
        type: campaign.type,
        value: Number(campaign.value),
      },
      amount: appliedAmount,
      message: campaign.type === 'balance'
        ? `На ваш баланс зачислено ${appliedAmount} ₽`
        : 'Промокод применён. Скидка будет учтена при оформлении.',
    };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Списать скидочный промокод при оформлении услуги.
 * Возвращает итоговую сумму к оплате. Повторное применение того же кода
 * сверх max_uses_per_user невозможно: счётчик и INSERT идут в одной
 * транзакции под FOR UPDATE на строке кампании.
 */
/**
 * Тело списания скидки в уже открытой транзакции вызывающего.
 * Возвращает payable — сумму, которую реально нужно списать.
 */
export async function consumePromoDiscountTx({ code, userId, serviceCode, baseAmount }, client) {
  const amount = Number(baseAmount);
  if (!Number.isFinite(amount) || amount < 0) throw badRequest('Некорректная сумма услуги');

    const { rows: campaigns } = await client.query(
      `SELECT * FROM promo_campaigns
        WHERE code = $1 AND is_active = true
          AND type IN ('discount_service', 'discount_commission')
          AND (starts_at IS NULL OR starts_at <= now())
          AND (ends_at IS NULL OR ends_at >= now())
      FOR UPDATE`,
      [String(code || '').trim().toUpperCase()]
    );
    const campaign = campaigns[0];
    if (!campaign) throw badRequest('Промокод не найден или не даёт скидку на услугу');

    const services = Array.isArray(campaign.applicable_services) ? campaign.applicable_services : [];
    if (services.length > 0 && !services.includes(serviceCode)) {
      throw badRequest('Промокод не действует на эту услугу');
    }

    if (campaign.max_uses_total != null) {
      const { rows: [{ count }] } = await client.query(
        `SELECT COUNT(*)::int AS count FROM promo_redemptions WHERE campaign_id = $1`,
        [campaign.id]
      );
      if (count >= campaign.max_uses_total) throw badRequest('Промокод полностью использован');
    }
    if (campaign.max_uses_per_user != null) {
      const { rows: [{ count }] } = await client.query(
        `SELECT COUNT(*)::int AS count FROM promo_redemptions WHERE campaign_id = $1 AND user_id = $2`,
        [campaign.id, userId]
      );
      if (count >= campaign.max_uses_per_user) {
        throw badRequest('Вы уже использовали этот промокод');
      }
    }

    const { rows: userRows } = await client.query(
      'SELECT id, created_at, birthday FROM profiles WHERE id = $1',
      [userId]
    );
    const user = userRows[0];
    if (!user) throw badRequest('Пользователь не найден');
    const now = new Date();
    if (campaign.filter_type === 'birthday') {
      if (!user.birthday) throw badRequest('Промокод доступен только именинникам');
      const bday = new Date(user.birthday);
      if (now.getMonth() !== bday.getMonth() || now.getDate() !== bday.getDate()) {
        throw badRequest('Промокод доступен только в день рождения');
      }
    }
    if (campaign.filter_type === 'new_users') {
      const days = Number(campaign.filter_new_users_days) || 7;
      if (new Date(user.created_at) < new Date(now.getTime() - days * 86400000)) {
        throw badRequest('Промокод доступен только новым пользователям');
      }
    }
    const minTopup = Number(campaign.min_balance_topup) || 0;
    if (minTopup > 0) {
      const { rows: [{ total }] } = await client.query(
        `SELECT COALESCE(SUM(amount), 0)::numeric AS total
           FROM order_transactions
          WHERE to_user_id = $1 AND type = 'topup' AND status = 'completed'`,
        [userId]
      );
      if (Number(total) < minTopup) {
        throw badRequest(`Для этого промокода нужно пополнить баланс минимум на ${minTopup} ₽`);
      }
    }

    // value трактуем как абсолютную скидку в рублях; сумма не уходит в минус.
    const discount = Math.min(amount, Math.max(0, Number(campaign.value) || 0));
    const payable = Math.round((amount - discount) * 100) / 100;

    try {
      await client.query(
        `INSERT INTO promo_redemptions (campaign_id, user_id, amount)
         VALUES ($1, $2, $3) RETURNING id`,
        [campaign.id, userId, discount]
      );
    } catch (e) {
      if (e && e.code === '23505') throw badRequest('Вы уже использовали этот промокод');
      throw e;
    }

    return {
      success: true,
      code: campaign.code,
      type: campaign.type,
      discount,
      payable,
      base_amount: amount,
    };
}

/** Standalone-обёртка для обратной совместимости (своя транзакция). */
export async function consumePromoDiscount(opts) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await consumePromoDiscountTx(opts, client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  } finally {
    client.release();
  }
}

/** Get active promos for a user (filtered by their eligibility). */
export async function getActivePromos(userId) {
  const { rows: userRows } = await pool.query(
    `SELECT id, birthday, created_at FROM profiles WHERE id = $1`,
    [userId]
  );
  const user = userRows[0];
  if (!user) return [];

  const now = new Date();
  const { rows } = await pool.query(
    `SELECT * FROM promo_campaigns
     WHERE is_active = true
       AND (starts_at IS NULL OR starts_at <= now())
       AND (ends_at IS NULL OR ends_at >= now())
     ORDER BY created_at DESC`
  );

  return rows.filter((c) => {
    if (c.filter_type === 'birthday') {
      if (!user.birthday) return false;
      const bday = new Date(user.birthday);
      return now.getMonth() === bday.getMonth() && now.getDate() === bday.getDate();
    }
    if (c.filter_type === 'new_users') {
      // Только недавно зарегистрированные пользователи.
      const days = Number(c.filter_new_users_days) || 7;
      const cutoff = new Date(now.getTime() - days * 86400000);
      return new Date(user.created_at) >= cutoff;
    }
    return true;
  }).map((c) => ({
    id: c.id,
    name: c.name,
    code: c.code,
    type: c.type,
    value: Number(c.value),
    filter_type: c.filter_type,
    applicable_services: c.applicable_services,
    starts_at: c.starts_at,
    ends_at: c.ends_at,
    birthday_bonus_amount: Number(c.birthday_bonus_amount),
  }));
}

/** Check if a promo code gives a discount on a specific service. */
export async function getPromoDiscountForService({ code, serviceCode }) {
  const { rows } = await pool.query(
    `SELECT * FROM promo_campaigns
     WHERE code = $1 AND is_active = true
       AND type IN ('discount_service', 'discount_commission')
       AND (starts_at IS NULL OR starts_at <= now())
       AND (ends_at IS NULL OR ends_at >= now())`,
    [code?.trim()?.toUpperCase()]
  );
  const campaign = rows[0];
  if (!campaign) return null;

  // Check if service is applicable
  const services = Array.isArray(campaign.applicable_services) ? campaign.applicable_services : [];
  if (services.length > 0 && !services.includes(serviceCode)) return null;

  return {
    campaign_id: campaign.id,
    type: campaign.type,
    value: Number(campaign.value),
    code: campaign.code,
  };
}

/** Process birthday bonuses (cron — runs daily). Grants balance bonus to birthday users. */
export async function processBirthdayBonuses() {
  const today = new Date();
  const month = today.getMonth();
  const day = today.getDate();
  const year = today.getFullYear();

  // Find birthday campaigns active today
  const { rows: campaigns } = await pool.query(
    `SELECT * FROM promo_campaigns
     WHERE is_active = true AND filter_type = 'birthday' AND type = 'balance'
       AND (starts_at IS NULL OR starts_at <= now())
       AND (ends_at IS NULL OR ends_at >= now())`
  );

  let granted = 0;
  for (const campaign of campaigns) {
    const bonusAmount = Number(campaign.birthday_bonus_amount || campaign.value);
    if (bonusAmount <= 0) continue;

    // Find users with today's birthday who haven't received this bonus this year
    const { rows: users } = await pool.query(
      `SELECT p.id, p.name, p.email FROM profiles p
       WHERE p.birthday IS NOT NULL
         AND EXTRACT(MONTH FROM p.birthday) = $1
         AND EXTRACT(DAY FROM p.birthday) = $2
         AND NOT EXISTS (
           SELECT 1 FROM birthday_bonuses bb
           WHERE bb.user_id = p.id AND bb.campaign_id = $3 AND bb.year = $4
         )`,
      [month + 1, day, campaign.id, year]
    );

    for (const user of users) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          `UPDATE profiles SET balance = balance + $1 WHERE id = $2`,
          [bonusAmount, user.id]
        );
        await client.query(
          `INSERT INTO payment_transactions (user_id, type, amount, description, status, paid_at)
           VALUES ($1, 'promo_bonus', $2, $3, 'paid', now())`,
          [user.id, bonusAmount, `День рождения — бонус от акции «${campaign.name}»`]
        );
        await client.query(
          `INSERT INTO birthday_bonuses (user_id, campaign_id, year, amount)
           VALUES ($1, $2, $3, $4)`,
          [user.id, campaign.id, year, bonusAmount]
        );
        await client.query('COMMIT');
        granted++;
      } catch (e) {
        await client.query('ROLLBACK');
        console.error(`[birthday] bonus error for ${user.id}:`, e.message);
      } finally {
        client.release();
      }
    }
  }
  return granted;
}

/** Admin: list all campaigns. */
export async function listCampaigns({ active } = {}) {
  const where = active !== undefined ? 'WHERE is_active = $1' : '';
  const params = active !== undefined ? [active] : [];
  const { rows } = await pool.query(
    `SELECT c.*,
       (SELECT COUNT(*)::int FROM promo_redemptions pr WHERE pr.campaign_id = c.id) AS used_count
     FROM promo_campaigns c ${where}
     ORDER BY c.created_at DESC`,
    params
  );
  return rows;
}

/** Admin: create a campaign. */
export async function createCampaign(data) {
  const { rows } = await pool.query(
    `INSERT INTO promo_campaigns (name, code, type, value, filter_type, filter_new_users_days,
       applicable_services, starts_at, ends_at, max_uses_total, max_uses_per_user,
       min_balance_topup, birthday_bonus_amount, is_active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     RETURNING *`,
    [
      data.name, (data.code || '').trim().toUpperCase(), data.type, data.value || 0,
      data.filter_type || 'all', data.filter_new_users_days || null,
      JSON.stringify(data.applicable_services || []),
      data.starts_at || null, data.ends_at || null,
      data.max_uses_total || null, data.max_uses_per_user ?? 1,
      data.min_balance_topup || 0, data.birthday_bonus_amount || 0,
      data.is_active !== false,
    ]
  );
  return rows[0];
}

/** Admin: update a campaign. */
const PROMO_ALLOWED_FIELDS = new Set([
  'name', 'code', 'type', 'value', 'filter_type', 'filter_new_users_days',
  'applicable_services', 'starts_at', 'ends_at', 'max_uses_total',
  'max_uses_per_user', 'min_balance_topup', 'birthday_bonus_amount', 'is_active',
]);
export async function updateCampaign(id, data) {
  const fields = [];
  const params = [];
  let p = 1;
  for (const [key, val] of Object.entries(data)) {
    if (!PROMO_ALLOWED_FIELDS.has(key)) continue;
    if (key === 'applicable_services') {
      fields.push(`${key} = $${p}`);
      params.push(JSON.stringify(val || []));
    } else if (key === 'code') {
      fields.push(`${key} = $${p}`);
      params.push((val || '').trim().toUpperCase());
    } else {
      fields.push(`${key} = $${p}`);
      params.push(val);
    }
    p++;
  }
  if (fields.length === 0) return null;
  params.push(id);
  const { rows } = await pool.query(
    `UPDATE promo_campaigns SET ${fields.join(', ')} WHERE id = $${p} RETURNING *`,
    params
  );
  return rows[0];
}

/** Admin: delete a campaign. */
export async function deleteCampaign(id) {
  await pool.query('DELETE FROM promo_campaigns WHERE id = $1', [id]);
  return { deleted: true };
}

export default {
  applyPromoCode,
  getActivePromos,
  getPromoDiscountForService,
  consumePromoDiscount,
  processBirthdayBonuses,
  listCampaigns,
  createCampaign,
  updateCampaign,
  deleteCampaign,
};
