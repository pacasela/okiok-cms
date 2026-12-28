import express from 'express';
import pool from '../db.js';
import { auth, adminOnly, asyncHandler } from '../auth.js';
import cache, { TTL } from '../cache.js';
import { invalidateMailCache, sendTestEmail, isSmtpConfigured } from '../mailer.js';
import { invalidateShopDomainsEnabled } from '../shopDomainsEnabled.js';
import { invalidateSafeDealsEnabled } from '../safeDealsEnabled.js';

const router = express.Router();

// GET /api/settings — кэшируется на 5 минут. Настройки меняются редко,
// а вызываются при каждом рендере страницы (главная, шапка, футер).
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const cached = cache.get('settings:singleton');
    if (cached) return res.json({ settings: cached });

    const { rows } = await pool.query('SELECT * FROM site_settings WHERE id = 1');
    const settings = rows[0] || null;
    // Публичный endpoint: секреты (SMTP, токены ботов) никогда не должны
    // уходить клиенту — раньше здесь был SELECT * и они отдавались всем.
    if (settings) {
      delete settings.smtp_pass;
      delete settings.telegram_bot_token;
      delete settings.max_bot_token;
      delete settings.smtp_user;
    }
    cache.set('settings:singleton', settings, TTL.MEDIUM);
    res.json({ settings });
  })
);

// PATCH /api/settings (admin)
router.patch(
  '/',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    const allowed = [
      'site_name',
      'logo',
      'contact_name',
      'contact_inn',
      'contact_email',
      'contact_phone',
      'rules',
      'hero_title',
      'hero_subtitle',
      'require_email_verification',
      'map_provider',
      'analytics_head',
      'analytics_body',
      'online_consultant_code',
      'telegram_bot_token',
      'telegram_admin_chat_id',
      'max_bot_token',
      'max_admin_chat_id',
      'sms_provider',
      'delivery_provider',
      // SMTP / почтовые настройки
      'smtp_host',
      'smtp_port',
      'smtp_secure',
      'smtp_user',
      'smtp_pass',
      'smtp_from_email',
      'smtp_from_name',
      'mail_enabled',
      'shop_domains_enabled',
      // Безопасные сделки / escrow (миграция 132)
      'safe_deals_enabled',
      // Умный поиск (миграция 107)
      'search_smart_enabled',
      'search_typo_tolerance',
      'search_min_query_length',
      'search_synonyms',
    ];
    const current = await pool.query('SELECT * FROM site_settings WHERE id = 1');
    const row = current.rows[0] || {};

    const updates = {};
    // Нормализуем числовые настройки поиска до записи в БД (CHECK 1..10).
    if (req.body && req.body.search_min_query_length !== undefined) {
      const n = Number.parseInt(req.body.search_min_query_length, 10);
      req.body.search_min_query_length = Number.isFinite(n) ? Math.min(10, Math.max(1, n)) : 2;
    }
    // Секретные поля не отдаются публичным GET /api/settings, поэтому админ-форма
    // при сохранении присылает им пустую строку — такое значение означает
    // «не менять», чтобы не затереть сохранённый токен/пароль.
    const secretKeys = new Set(['smtp_pass', 'smtp_user', 'telegram_bot_token', 'max_bot_token']);
    for (const key of allowed) {
      if (req.body && req.body[key] !== undefined) {
        if (secretKeys.has(key) && req.body[key] === '' && row[key]) continue;
        updates[key] = req.body[key];
      } else if (row[key] !== undefined) updates[key] = row[key];
    }

    // Upsert the singleton row.
    const cols = Object.keys(updates);
    if (cols.length === 0) {
      return res.status(400).json({ error: 'Нет полей для обновления' });
    }

    const setClause = cols.map((c, i) => `${c} = $${i + 1}`).join(', ');
    // В VALUES id зашит литералом (1), поэтому отдельный параметр не нужен.
    // Добавление лишнего значения здесь вызывало «bind message supplies 8
    // parameters, but prepared statement requires 7» → 500 на сохранении.
    const values = Object.values(updates);

    const { rows } = await pool.query(
      `INSERT INTO site_settings (id, ${cols.join(', ')}, updated_at)
       VALUES (1, ${cols.map((_, i) => `$${i + 1}`).join(', ')}, now())
       ON CONFLICT (id) DO UPDATE SET ${setClause}, updated_at = now()
       RETURNING *`,
      values
    );
    // Инвалидируем кэш настроек — чтобы клиент сразу получил свежие значения.
    cache.del('settings:singleton');
    // Настройки поиска кэшируются отдельно в listings.js.
    cache.del('search:settings');
    // Сбрасываем кэш флага поддоменов —否则 выключение не подхватится сразу.
    invalidateShopDomainsEnabled();
    // Кэш выключателя безопасных сделок (миграция 132).
    invalidateSafeDealsEnabled();
    // Сбрасываем кэш SMTP-настроек в mailer, если менялись почтовые ключи.
    invalidateMailCache();
    res.json({ settings: rows[0] });
  })
);

// POST /api/settings/test-mail (admin) — отправка тестового письма.
// Использует текущие (сохранённые) SMTP-настройки из site_settings.
router.post(
  '/test-mail',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    const { email } = req.body || {};
    if (!email) {
      return res.status(400).json({ error: 'Email обязателен' });
    }

    const configured = await isSmtpConfigured();
    if (!configured) {
      return res.status(400).json({ error: 'SMTP не настроен: укажите хост, логин и пароль' });
    }

    try {
      await sendTestEmail(String(email).trim());
      return res.json({ message: 'Тестовое письмо отправлено' });
    } catch (err) {
      console.error('[test-mail] send failed:', err.message);
      return res.status(500).json({ error: 'Ошибка отправки письма' });
    }
  })
);

export default router;