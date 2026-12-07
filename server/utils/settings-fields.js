/**
 * Белые списки полей site_settings.
 *
 * Публичный endpoint отдаёт только PUBLIC_SETTINGS_FIELDS: раньше был
 * SELECT * с удалением секретов по чёрному списку, из-за чего любое новое
 * поле автоматически утекало наружу.
 */
export const PUBLIC_SETTINGS_FIELDS = [
  'id',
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
  'updated_at',
];

/**
 * Поля для админ-панели: публичные + несекретные настройки интеграций.
 * Секреты (smtp_pass, telegram_bot_token, max_bot_token) не отдаются никогда;
 * админ-форма присылает для них пустую строку, что означает «не менять».
 */
export const ADMIN_SETTINGS_FIELDS = [
  ...PUBLIC_SETTINGS_FIELDS,
  'sms_provider',
  'delivery_provider',
  'telegram_admin_chat_id',
  'max_admin_chat_id',
  'smtp_host',
  'smtp_port',
  'smtp_secure',
  'smtp_user',
  'smtp_from_email',
  'smtp_from_name',
  'mail_enabled',
  'merchant_fee_percent',
  'platform_margin_percent',
];

export function pickSettings(row, fields) {
  const out = {};
  if (!row) return out;
  for (const key of fields) {
    if (row[key] !== undefined) out[key] = row[key];
  }
  return out;
}
