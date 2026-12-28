import pool from './db.js';
import { sendRuStorePush } from './rustorePush.js';

/**
 * Рассылки из админки.
 *
 * Модуль намеренно не знает про Telegram: раньше рассылка жила внутри
 * telegramNotificationService.js и ходила только в Telegram, из-за чего
 * отключение Telegram уносило и рассылку. Каналы задаются в
 * broadcasts.channels; отправка идёт через выбранные.
 *
 * Уважает настройки пользователя: общий переключатель `site` — это тот же
 * тумблер, что показывает уведомления в приложении, и категория marketing.
 */

/** Подстановка {name}, {id} и т.п. в текст рассылки. */
export function renderTemplate(body, variables = {}) {
  return String(body || '').replace(/\{(\w+)\}/g, (m, key) =>
    Object.prototype.hasOwnProperty.call(variables, key) ? String(variables[key]) : m
  );
}

async function getUserSettings(profileId) {
  const { rows } = await pool.query(
    `SELECT site, categories FROM notification_settings WHERE user_id = $1`,
    [profileId]
  );
  const s = rows[0] || {};
  return {
    site: s.site === true,
    categories: s.categories || {},
  };
}

/**
 * Расшифровка audience-фильтра.
 * hasTelegram остался в коде как фильтр по наличию ЛЮБОГО канала: старые
 * рассылки в базе могли быть отфильтрованы так, а переименовывать их руками
 * никто не будет. Пустое значение означает «всем».
 */
function audienceMatches(user, audience = {}) {
  if (!audience || Object.keys(audience).length === 0) return true;
  if (audience.roles && Array.isArray(audience.roles) && !audience.roles.includes(user.role)) {
    return false;
  }
  if (audience.cities && Array.isArray(audience.cities) && user.city) {
    if (!audience.cities.includes(user.city)) return false;
  }
  if (audience.hasTelegram === true) {
    return Boolean(user.has_push);
  }
  return true;
}

/**
 * Кандидаты в рассылку: все активные пользователи, у которых есть хотя бы
 * один токен RuStore. Раньше выборка ограничивалась наличием Telegram, и
 * пользователи без него в рассылку просто не попадали.
 */
async function collectCandidates() {
  // В profiles нет колонки city (город хранится только у объявлений),
  // поэтому фильтр audience.cities в audienceMatches для старых рассылок
  // просто не применяется, а не роняет выборку.
  const { rows } = await pool.query(
    `SELECT p.id AS profile_id, p.role, p.name,
            (ns.site = true) AS site_enabled,
            (ns.categories->>'marketing') AS marketing_cat,
            (SELECT count(*)::int FROM push_tokens pt
              WHERE pt.user_id = p.id AND pt.platform IN ('android','rustore')) AS push_count
       FROM profiles p
       LEFT JOIN notification_settings ns ON ns.user_id = p.id
       WHERE p.is_blocked = false`
  );
  return rows;
}

async function tokensFor(profileId) {
  const { rows } = await pool.query(
    `SELECT token FROM push_tokens
      WHERE user_id = $1 AND platform IN ('android','rustore')`,
    [profileId]
  );
  return rows.map((r) => r.token);
}

/** Сколько человек попадёт в рассылку — для предпросмотра из админки. */
export async function estimateRecipients(broadcastId) {
  const { rows: bRows } = await pool.query(
    `SELECT * FROM broadcasts WHERE id = $1`,
    [broadcastId]
  );
  const broadcast = bRows[0];
  if (!broadcast) return { count: 0, missing: true };

  const candidates = await collectCandidates();
  let count = 0;
  for (const c of candidates) {
    if (c.push_count === 0) continue;
    if (!audienceMatches(c, broadcast.audience)) continue;
    if (c.site_enabled !== true && c.marketing_cat === undefined) continue;
    if (c.marketing_cat === 'false') continue;
    count++;
  }
  return { count, missing: false };
}

/** Пробная отправка — одному получателю, без смены статуса рассылки. */
export async function sendTestToProfile(broadcastId, profileId) {
  const { rows } = await pool.query(`SELECT * FROM broadcasts WHERE id = $1`, [broadcastId]);
  const broadcast = rows[0];
  if (!broadcast) return { status: 'not_found' };

  const tokens = await tokensFor(profileId);
  if (!tokens.length) return { status: 'no_tokens' };

  await sendRuStorePush(
    profileId,
    broadcast.title || 'Проверка рассылки',
    broadcast.message || 'Это тестовая отправка из админки.',
    { type: 'info', link: '' }
  );
  return { status: 'sent', tokens: tokens.length };
}

/** Текущий статус рассылки в БД — отмена из админки видна сразу. */
async function getBroadcastStatus(broadcastId) {
  const { rows } = await pool.query('SELECT status FROM broadcasts WHERE id = $1', [broadcastId]);
  return rows[0]?.status ?? null;
}

async function isBroadcastSending(broadcastId) {
  return (await getBroadcastStatus(broadcastId)) === 'sending';
}

/**
 * Фоновая рассылка. draft → sending атомарно: повторный клик «Отправить»
 * не должен запустить вторую волну. Каждый шаг сверяет статус в БД:
 * отмена (status='cancelled') останавливает цикл, а финальный UPDATE
 * с WHERE status='sending' не перезаписывает решение админа.
 */
export async function sendBroadcast(broadcastId) {
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  let total = 0;

  const stopped = async () => {
    if (await isBroadcastSending(broadcastId)) return null;
    return {
      status: (await getBroadcastStatus(broadcastId)) ?? 'cancelled',
      total,
      sent,
      failed,
      skipped,
    };
  };

  try {
    const { rows } = await pool.query(`SELECT * FROM broadcasts WHERE id = $1`, [broadcastId]);
    const broadcast = rows[0];
    if (!broadcast) return { status: 'not_found' };

    const claim = await pool.query(
      `UPDATE broadcasts
          SET status = 'sending', started_at = now()
        WHERE id = $1 AND status = 'draft'
        RETURNING id`,
      [broadcastId]
    );
    if (claim.rowCount === 0) {
      return {
        status: broadcast.status === 'sending' ? 'already_sending' : broadcast.status,
      };
    }

    let halt = await stopped();
    if (halt) return halt;

    const candidates = await collectCandidates();

    halt = await stopped();
    if (halt) return halt;

    for (const c of candidates) {
      // Отмена во время обхода — сразу выходим, не создаём новых получателей.
      halt = await stopped();
      if (halt) return halt;
      if (c.push_count === 0) continue;
      if (!audienceMatches(c, broadcast.audience)) continue;

      await pool.query(
        `INSERT INTO broadcast_recipients (broadcast_id, profile_id, status, push_status)
         VALUES ($1, $2, 'skipped', 'pending')
         ON CONFLICT (broadcast_id, profile_id) DO NOTHING`,
        [broadcastId, c.profile_id]
      );
    }

    halt = await stopped();
    if (halt) return halt;

    const cnt = await pool.query(
      `SELECT count(*)::int AS n FROM broadcast_recipients
        WHERE broadcast_id = $1 AND push_status = 'pending'`,
      [broadcastId]
    );
    total = cnt.rows[0].n;
    await pool.query(`UPDATE broadcasts SET total_recipients = $2 WHERE id = $1`, [
      broadcastId,
      total,
    ]);

    halt = await stopped();
    if (halt) return halt;

    // Имя берём из profiles: раньше в текст подставлялся UUID profile_id.
    const { rows: pending } = await pool.query(
      `SELECT r.*, p.name AS profile_name
         FROM broadcast_recipients r
         LEFT JOIN profiles p ON p.id = r.profile_id
        WHERE r.broadcast_id = $1 AND r.push_status = 'pending'`,
      [broadcastId]
    );

    for (const rec of pending) {
      halt = await stopped();
      if (halt) return halt;

      const settings = await getUserSettings(rec.profile_id);
      const marketingOn = settings.categories?.marketing !== false;
      const tokens = await tokensFor(rec.profile_id);

      if (!settings.site || !marketingOn || !tokens.length) {
        skipped++;
        await pool.query(
          `UPDATE broadcast_recipients
              SET push_status = 'skipped',
                  push_error = $2
            WHERE id = $1`,
          [
            rec.id,
            !settings.site ? 'уведомления выключены' : !tokens.length ? 'нет токена' : '',
          ]
        );
        continue;
      }

      halt = await stopped();
      if (halt) return halt;

      const rendered = renderTemplate(broadcast.message || '', {
        name: rec.profile_name || 'пользователь',
      });

      // sendRuStorePush сам удалит токен, который RuStore признал недействительным.
      await sendRuStorePush(
        rec.profile_id,
        broadcast.title || 'Рассылка',
        rendered,
        { type: 'info', link: '' },
        (dead) =>
          pool.query(`DELETE FROM push_tokens WHERE token = $1`, [dead]).then(() => {})
      );

      sent++;
      await pool.query(
        `UPDATE broadcast_recipients
            SET push_status = 'sent', push_sent_at = now()
          WHERE id = $1`,
        [rec.id]
      );
    }

    halt = await stopped();
    if (halt) return halt;

    const finalStatus = failed > 0 && sent === 0 ? 'failed' : 'sent';
    const finalUpdate = await pool.query(
      `UPDATE broadcasts
          SET status = $2, finished_at = now(),
              sent_count = $3, failed_count = $4, push_sent_count = $5,
              error = $6
        WHERE id = $1 AND status = 'sending'
        RETURNING id`,
      [broadcastId, finalStatus, sent, failed, sent, '']
    );
    if (finalUpdate.rowCount === 0) return await stopped() ?? { status: 'cancelled' };

    return { status: finalStatus, total, sent, failed, skipped };
  } catch (err) {
    console.error('[broadcast] sendBroadcast error:', err.message);
    // Отменённую рассылку не перезаписываем в failed.
    if (!(await isBroadcastSending(broadcastId))) {
      return {
        status: (await getBroadcastStatus(broadcastId)) ?? 'cancelled',
        total,
        sent,
        failed,
        skipped,
        error: err.message,
      };
    }
    await pool
      .query(
        `UPDATE broadcasts SET status = 'failed', error = $2, finished_at = now()
          WHERE id = $1 AND status = 'sending'`,
        [broadcastId, String(err.message).slice(0, 200)]
      )
      .catch(() => {});
    return { status: 'failed', error: err.message };
  }
}
