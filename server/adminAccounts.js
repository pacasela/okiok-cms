/**
 * Быстрое создание аккаунтов из веб-админки (только администратор).
 *
 * Валидация вынесена отдельно, чтобы её можно было покрыть unit-тестами и
 * использовать в POST /api/admin/users без дублирования правил регистрации.
 */

export const CREATABLE_ROLES = [
  'user',
  'business',
  'operator',
  'senior_operator',
  'admin',
];

/** Имя по умолчанию, если администратор не заполнил поле. */
export const ROLE_DEFAULT_NAMES = {
  user: 'Пользователь',
  business: 'Компания',
  operator: 'Оператор поддержки',
  senior_operator: 'Старший оператор',
  admin: 'Администратор',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_PASSWORD_BYTES = 72; // bcrypt обрезает пароль после 72 байт
const MAX_NAME_LENGTH = 120;
const MAX_PHONE_LENGTH = 40;

/**
 * Нормализует и проверяет данные нового аккаунта.
 * Возвращает { value } при успехе или { error } с понятным текстом для UI.
 */
export function normalizeNewAccountInput(body) {
  const src = body && typeof body === 'object' ? body : {};

  const email = String(src.email ?? '').trim().toLowerCase();
  const password = String(src.password ?? '');
  const role = String(src.role ?? 'user').trim();
  const rawName = String(src.name ?? '').trim();
  const phone = String(src.phone ?? '').trim();

  if (!EMAIL_RE.test(email)) {
    return { error: 'Некорректный формат email' };
  }
  if (password.length < 8) {
    return { error: 'Пароль должен быть не короче 8 символов' };
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    return { error: 'Пароль слишком длинный (максимум 72 байта)' };
  }
  if (!CREATABLE_ROLES.includes(role)) {
    return { error: 'Недопустимая роль' };
  }

  const name = rawName || ROLE_DEFAULT_NAMES[role] || 'Пользователь';
  if (name.length > MAX_NAME_LENGTH) {
    return { error: `Имя не должно быть длиннее ${MAX_NAME_LENGTH} символов` };
  }
  if (phone.length > MAX_PHONE_LENGTH) {
    return { error: `Телефон не должен быть длиннее ${MAX_PHONE_LENGTH} символов` };
  }

  return { value: { email, password, role, name, phone } };
}
