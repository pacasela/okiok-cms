import './env.js';
import nodemailer from 'nodemailer';
import NodeCache from 'node-cache';
import pool from './db.js';

// Кэш настроек SMTP из БД (60s TTL), чтобы не читать site_settings при каждом письме.
const settingsCache = new NodeCache({ stdTTL: 60, checkperiod: 120 });

const DEFAULT_FROM = 'OkiOk <no-reply@okiok.ru>';

async function getSmtpSettings(forceRefresh = false) {
  const cacheKey = 'smtp_settings';
  if (!forceRefresh) {
    const cached = settingsCache.get(cacheKey);
    if (cached) return cached;
  }
  const { rows } = await pool.query('SELECT * FROM site_settings WHERE id = 1');
  const s = rows[0] || {};
  const settings = {
    smtp_host: s.smtp_host || '',
    smtp_port: s.smtp_port ? Number(s.smtp_port) : 587,
    smtp_secure: (s.smtp_secure || 'STARTTLS').toUpperCase(),
    smtp_user: s.smtp_user || '',
    smtp_pass: s.smtp_pass || '',
    smtp_from_email: s.smtp_from_email || '',
    smtp_from_name: s.smtp_from_name || 'OkiOk',
    mail_enabled: !!s.mail_enabled,
  };
  settingsCache.set(cacheKey, settings);
  return settings;
}

export function invalidateMailCache() {
  settingsCache.del('smtp_settings');
}

// Полностью ли сконфигурирован SMTP (хост+логин+пароль).
export async function isSmtpConfigured() {
  const s = await getSmtpSettings();
  // Локальный Postfix принимает письма с 127.0.0.1 без авторизации.
  const localRelay = ['127.0.0.1', 'localhost', '::1'].includes(String(s.smtp_host));
  return Boolean(s.smtp_host && ((s.smtp_user && s.smtp_pass) || localRelay));
}

// Включена ли отправка писем (mail_enabled).
export async function isMailEnabled() {
  const s = await getSmtpSettings();
  return s.mail_enabled === true;
}

// Строит из настроек nodemailer-транспортер (пересоздаётся при смене настроек).
let transporterCache = null;
let transporterSignature = '';
async function getTransporter() {
  const s = await getSmtpSettings();
  const signature = JSON.stringify([
    s.smtp_host, s.smtp_port, s.smtp_secure, s.smtp_user, s.smtp_pass,
  ]);
  if (!transporterCache || signature !== transporterSignature) {
    const secure =
      s.smtp_secure === 'SSL' || s.smtp_secure === 'TLS' || s.smtp_secure === 'SSL/TLS';
    const opts = {
      host: s.smtp_host,
      port: s.smtp_port,
      secure,
    };
    // Локальный relay: трафик не покидает loopback, STARTTLS с сертификатом
    // okiok.ru не нужен (иначе nodemailer проверяет altname для 127.0.0.1).
    if (['127.0.0.1', 'localhost', '::1'].includes(String(s.smtp_host))) {
      opts.ignoreTLS = true;
    }
    // auth только если заданы логин и пароль (локальному relay он не нужен).
    if (s.smtp_user && s.smtp_pass) {
      opts.auth = { user: s.smtp_user, pass: s.smtp_pass };
    }
    // STARTTLS — не secure-порт, но принудительно включаем STARTTLS.
    if (s.smtp_secure === 'STARTTLS' || s.smtp_secure === 'TLS') {
      opts.requireTLS = true;
    }
    transporterCache = nodemailer.createTransport(opts);
    transporterSignature = signature;
  }
  return transporterCache;
}

function mailFrom(s) {
  const email = s.smtp_from_email || 'no-reply@okiok.ru';
  const name = s.smtp_from_name || 'OkiOk';
  return name ? `"${name}" <${email}>` : email;
}

// ===================== HTML-шаблоны (цвета OkiOk) =====================
const GRADIENT = 'linear-gradient(135deg, #4f46e5 0%, #34d399 50%, #ec4899 100%)';

function layoutLegacy(innerHtml) {
  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <style>
    body { margin:0; padding:0; background:#0b0f1a; background-image:radial-gradient(900px 420px at 50% -10%, #1d2747 0%, #0b0f1a 60%); font-family:'Inter','Segoe UI',Arial,sans-serif; }
    .wrap { max-width:520px; margin:0 auto; padding:32px 16px; }
    .card { background:linear-gradient(180deg,#171e34 0%,#12182a 100%); border-radius:22px; padding:38px 32px 30px; border:1px solid rgba(255,255,255,0.09); box-shadow:0 24px 60px rgba(0,0,0,0.38); }
    .logo { display:flex; align-items:center; justify-content:center; gap:8px; margin-bottom:24px; }
    .logo-badge { width:40px; height:40px; border-radius:12px; background:${GRADIENT}; display:flex; align-items:center; justify-content:center; color:#fff; font-weight:800; font-size:20px; }
    .logo-text { color:#fff; font-weight:800; font-size:22px; letter-spacing:0.5px; }
    h1 { color:#fff; font-size:22px; text-align:center; margin:0 0 12px; font-weight:700; }
    p { color:#b6c0d4; font-size:15px; line-height:1.6; text-align:center; margin:0 0 24px; }
    .code-box { background:${GRADIENT}; border-radius:14px; padding:20px; text-align:center; margin-bottom:24px; }
    .code { color:#fff; font-size:36px; font-weight:800; letter-spacing:10px; }
    .btn { display:inline-block; background:${GRADIENT}; color:#fff; text-decoration:none; font-weight:700; font-size:15px; padding:14px 28px; border-radius:12px; }
    .btn-wrap { text-align:center; margin-bottom:24px; }
    .note { font-size:13px; color:#7c86a1; text-align:center; margin:0; }
.footer { margin-top:26px; }
.footer-line { height:1px; background:rgba(255,255,255,0.08); margin:0 0 16px; }
.footer-text { font-size:12px; line-height:1.6; color:#6f7a96; text-align:center; margin:0 0 6px; }
.footer-brand { font-size:12px; color:#8b96b3; text-align:center; margin:0; font-weight:600; letter-spacing:0.3px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="logo">
        <div class="logo-badge">OK</div>
        <div class="logo-text">OkiOk</div>
      </div>
      ${innerHtml}
      <div class="footer">
        <div class="footer-line"></div>
        <p class="footer-text">Это письмо отправлено автоматически. Если у вас есть вопросы — ответьте на него или напишите в поддержку.</p>
        <p class="footer-brand">OkiOk · доска объявлений</p>
      </div>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Общий layout письма: светлый фон, белая карточка, брендовый синий,
 * левое выравнивание и компактный футер. Читается и на телефоне, и в вебе.
 */
function layout(innerHtml) {
  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  body { margin:0; padding:0; background:#f2f4f8; font-family:'Inter','Segoe UI',Arial,sans-serif; color:#1b2333; }
  .wrap { max-width:560px; margin:0 auto; padding:28px 16px 36px; }
  .card { background:#ffffff; border-radius:18px; padding:32px 30px 26px; border:1px solid #e4e8f0; box-shadow:0 10px 30px rgba(20,30,60,0.06); }
  .logo { display:flex; align-items:center; gap:10px; margin-bottom:26px; }
  .logo-badge { width:36px; height:36px; border-radius:11px; background:#415f91; display:flex; align-items:center; justify-content:center; color:#fff; font-weight:800; font-size:16px; letter-spacing:0.3px; object-fit:cover; }
  .logo-text { color:#1b2333; font-weight:800; font-size:19px; letter-spacing:-0.2px; }
  h1 { color:#141a26; font-size:21px; line-height:1.3; text-align:left; margin:0 0 12px; font-weight:750; letter-spacing:-0.3px; }
  p { color:#4a5568; font-size:15px; line-height:1.65; text-align:left; margin:0 0 20px; }
  .code-box { background:#f3f6fc; border:1px solid #dbe4f3; border-radius:12px; padding:18px; text-align:center; margin-bottom:22px; }
  .code { color:#1d3a63; font-size:34px; font-weight:800; letter-spacing:9px; }
  .btn { display:inline-block; background:#415f91; color:#ffffff !important; text-decoration:none; font-weight:700; font-size:15px; padding:13px 26px; border-radius:11px; }
  .btn-wrap { text-align:left; margin-bottom:22px; }
  .note { font-size:13px; color:#7b8699; text-align:left; margin:0; }
  .footer { margin-top:24px; padding-top:16px; border-top:1px solid #e8ecf3; }
  .footer-text { font-size:12px; line-height:1.6; color:#8a94a6; text-align:left; margin:0 0 4px; }
  .footer-brand { font-size:12px; color:#5d6b82; text-align:left; margin:0; font-weight:600; }
</style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="logo">
        <img class="logo-badge" src="${getFrontendOrigin()}/pwa-192x192.png" width="36" height="36" alt="OkiOk" />
        <div class="logo-text">OkiOk</div>
      </div>
      ${innerHtml}
      <div class="footer">
        <p class="footer-text">Это письмо отправлено автоматически. Ответьте на него, если нужна помощь.</p>
        <p class="footer-brand">OkiOk · доска объявлений</p>
      </div>
    </div>
  </div>
</body>
</html>`;
}

/** Общий layout письма — для тестов и внешних вызовов. */
export function renderEmailLayout(innerHtml) {
  return layout(innerHtml);
}

export function renderVerificationHtml(code, verifyLink) {
  const content = `
    <h1>Подтвердите ваш email</h1>
    <p>Спасибо за регистрацию на OkiOk! Введите этот код, чтобы подтвердить ваш адрес электронной почты:</p>
    <div class="code-box"><div class="code">${code}</div></div>
    <div class="btn-wrap"><a class="btn" href="${verifyLink}">Подтвердить email</a></div>
    <p class="note">Код и ссылка действительны в течение 15 минут. Если вы не регистрировались — просто проигнорируйте это письмо.</p>`;
  return layout(content);
}

export function renderResetHtml(resetLink) {
  const content = `
    <h1>Восстановление пароля</h1>
    <p>Мы получили запрос на сброс пароля для вашего аккаунта OkiOk. Нажмите кнопку ниже, чтобы задать новый пароль:</p>
    <div class="btn-wrap"><a class="btn" href="${resetLink}">Сбросить пароль</a></div>
    <p class="note">Ссылка действительна в течение 1 часа. Если вы не запрашивали сброс — просто проигнорируйте это письмо.</p>`;
  return layout(content);
}

export function renderTestHtml() {
  const content = `
    <h1>Тестовое письмо</h1>
    <p>Если вы видите это письмо, значит SMTP-настройки OkiOk настроены корректно и отправка писем работает.</p>
    <p class="note">Это автоматическое тестовое письмо, отправленное из админ-панели.</p>`;
  return layout(content);
}

// ===================== Отправка =====================
export async function sendMail({ to, subject, html }) {
  const s = await getSmtpSettings();
  const transporter = await getTransporter();
  const info = await transporter.sendMail({
    from: mailFrom(s),
    to,
    subject,
    html,
  });
  return { sent: true, messageId: info.messageId };
}

function getFrontendOrigin() {
  const orig =
    process.env.FRONTEND_URL ||
    process.env.APP_URL ||
    process.env.PUBLIC_URL ||
    '';
  if (orig) return orig.replace(/\/$/, '');
  return 'https://okiok.ru';
}

// Подтверждение регистрации (код + ссылка).
export async function sendVerificationEmail(to, code, verifyLink) {
  return sendMail({
    to,
    subject: 'Подтверждение email — OkiOk',
    html: renderVerificationHtml(code, verifyLink),
  });
}

// Совместимость со старым вызовом sendVerificationCode(to, code).
// If a verifyLink is provided (preferred), it is used verbatim — it already
// points to /verify-email?token=... so the clickable button resolves the
// account by the signed token instead of relying on email+code in the URL.
export async function sendVerificationCode(to, code, verifyLink) {
  const link =
    verifyLink ||
    `${getFrontendOrigin()}/#/verify-email?email=${encodeURIComponent(to)}&code=${encodeURIComponent(code)}`;
  return sendVerificationEmail(to, code, link);
}

// Восстановление пароля.
export async function sendPasswordResetEmail(to, resetLink) {
  return sendMail({
    to,
    subject: 'Восстановление пароля — OkiOk',
    html: renderResetHtml(resetLink),
  });
}

// Тестовое письмо.
export async function sendTestEmail(to) {
  return sendMail({ to, subject: 'Тест — OkiOk', html: renderTestHtml() });
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

// Письмо администратору о событии на сайте (дублирует in-app уведомление).
export async function sendAdminNotificationEmail(to, { title = '', message = '', link = '' } = {}) {
  const subject = title || 'Уведомление OkiOk';
  const body = escapeHtml(message).replace(/\n/g, '<br>');
  let url = String(link || '').trim();
  if (url.startsWith('/')) url = `${getFrontendOrigin()}${url}`;
  const safeUrl = /^https?:\/\//i.test(url) ? escapeHtml(url) : '';
  const content = `
    <h1>${escapeHtml(subject)}</h1>
    <p>${body}</p>
    ${safeUrl ? `<div class="btn-wrap"><a class="btn" href="${safeUrl}">Открыть в OkiOk</a></div>` : ''}
    <p class="note">Письмо отправлено администраторам OkiOk. Отключить рассылку можно в админ-панели: Настройки → Каналы уведомлений администратора.</p>`;
  return sendMail({ to, subject: `${subject} — OkiOk`, html: renderEmailLayout(content) });
}

export default {
  sendVerificationEmail,
  sendVerificationCode,
  sendPasswordResetEmail,
  sendTestEmail,
  sendAdminNotificationEmail,
  isSmtpConfigured,
  isMailEnabled,
  invalidateMailCache,
};