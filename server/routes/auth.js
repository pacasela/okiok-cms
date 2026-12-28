import '../env.js';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomBytes, randomInt, createHash, timingSafeEqual } from 'node:crypto';
import pool from '../db.js';
import {
  auth,
  signToken,
  verifyToken,
  asyncHandler,
  createSession,
  revokeSession,
  extractToken,
  cookieOptions,
} from '../auth.js';
import {
  sendVerificationCode,
  sendPasswordResetEmail,
  isSmtpConfigured,
  isMailEnabled,
} from '../mailer.js';
import { sendAdminNotifications } from '../notifications.js';
import { knownPushProject } from '../rustorePush.js';
import {
  vkIdConfigured,
  vkIdAuthorizeUrl,
  vkIdRedirectUri,
  vkIdClientId,
  exchangeCodeForToken,
  fetchVkProfile,
  resolveVkProfile,
} from '../vkId.js';

const router = express.Router();

// Реальный bcrypt-хэш для выравнивания времени ответа при несуществующем email.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('no-such-user-placeholder', 10);

// Fail-closed JWT secret for verification/reset tokens: never fall back to a
// known default. The server refuses to start without a secret (thrown above),
// reaching this line guarantees JWT_SECRET is set.
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('[SECURITY] JWT_SECRET is not set in the environment');
}
// Code validity window (15 minutes) and max attempts before a new code is forced.
const CODE_TTL_MINUTES = 15;
const MAX_VERIFY_ATTEMPTS = 5;
// Minimum delay (ms) between verification code attempts
const CODE_ATTEMPT_DELAY_MS = 2000;

// Extra limiter for /verify-email only. app.js applies its generic 120/min
// budget to this path, which is far too lax for code guessing and for walking
// a list of emails. Keep two independent counters: one per source IP and one
// per (IP, email) pair. In-memory is intentional — no DB migration needed and
// a restart only resets the counters (the per-profile attempt limit in the DB
// still applies).
const VERIFY_RATE_WINDOW_MS = 15 * 60 * 1000;
const VERIFY_MAX_PER_IP = 30;
const VERIFY_MAX_PER_IP_EMAIL = 10;
const verifyRateBuckets = new Map();

function clientIp(req) {
  // app.js sets `trust proxy = loopback`, so req.ip already accounts for
  // X-Forwarded-Proto/For from our own nginx.
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function verifyRateLimitOk(req, email) {
  const now = Date.now();
  for (const [key, bucket] of verifyRateBuckets) {
    if (bucket.resetAt <= now) verifyRateBuckets.delete(key);
  }
  const ip = clientIp(req);
  const ipKey = `ip:${ip}`;
  let ipBucket = verifyRateBuckets.get(ipKey);
  if (!ipBucket || ipBucket.resetAt <= now) {
    ipBucket = { count: 0, resetAt: now + VERIFY_RATE_WINDOW_MS };
  }
  ipBucket.count += 1;
  verifyRateBuckets.set(ipKey, ipBucket);
  // Reject early: don't allocate a new (IP, email) bucket for an IP that is
  // already over budget — that would let an attacker grow the map forever.
  if (ipBucket.count > VERIFY_MAX_PER_IP) return false;

  const normalizedEmail = String(email || '').trim().toLowerCase();
  const pairKey = `pair:${ip}:${normalizedEmail}`;
  let pairBucket = verifyRateBuckets.get(pairKey);
  if (!pairBucket || pairBucket.resetAt <= now) {
    pairBucket = { count: 0, resetAt: now + VERIFY_RATE_WINDOW_MS };
  }
  pairBucket.count += 1;
  verifyRateBuckets.set(pairKey, pairBucket);
  return pairBucket.count <= VERIFY_MAX_PER_IP_EMAIL;
}

// Simple email format check
function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// Serializes a profile row into a safe user object.
function toUser(row) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    phone: row.phone,
    role: row.role,
    business_name: row.business_name,
    business_logo: row.business_logo,
    business_description: row.business_description,
    is_blocked: row.is_blocked,
    email_verified: !!row.email_verified,
    birthday: row.birthday || null,
    created_at: row.created_at,
  };
}

// Reads the singleton site_settings row to determine whether email
// verification is required. Absent/disabled => treat as not required.
export async function requireEmailVerification() {
  const { rows } = await pool.query('SELECT require_email_verification FROM site_settings WHERE id = 1');
  const val = rows[0]?.require_email_verification;
  return val === true;
}

function generateCode() {
  // Криптостойкий ГПСЧ: код подтверждает владение email и участвует в выдаче
  // сессии, Math.random для этого не подходит.
  return String(randomInt(100000, 1000000)); // 6-digit
}

async function storeVerificationCode(userId, code) {
  await pool.query(
    `UPDATE profiles
     SET verification_code = $1,
         verification_code_expires_at = now() + ($2 || ' minutes')::interval,
         verification_attempts = 0
     WHERE id = $3`,
    [code, String(CODE_TTL_MINUTES), userId]
  );
}

// Registers a fresh session + httpOnly cookie for a verified user.
async function issueSession(res, req, user) {
  const token = signToken(user);
  await createSession(user.id, token);
  res.cookie('token', token, cookieOptions(req));
  return token;
}

function frontendOrigin() {
  const orig =
    process.env.FRONTEND_URL ||
    process.env.APP_URL ||
    process.env.PUBLIC_URL ||
    '';
  if (orig) return orig.replace(/\/$/, '');
  return 'https://okiok.ru';
}

// Email links (verification and password reset) use the SAME secret as
// sessions, so they must carry an explicit non-session audience/type. They are
// verified via verifyToken(token, 'email'), never via the default 'api'.
function generateEmailToken(userId, purpose, expiresIn) {
  return jwt.sign(
    { id: userId, purpose, type: 'email', aud: 'email' },
    JWT_SECRET,
    { expiresIn, algorithm: 'HS256' }
  );
}

// Valid for 24h, purpose "verify" to avoid confusion with reset tokens.
function generateVerifyToken(userId) {
  return generateEmailToken(userId, 'verify', '24h');
}

// Sends the verification email containing BOTH the 6-digit code and a
// clickable link carrying a signed token: /verify-email?token=...
async function sendVerification(user) {
  const code = generateCode();
  await storeVerificationCode(user.id, code);
  const token = generateVerifyToken(user.id);
  const verifyLink = `${frontendOrigin()}/#/verify-email?token=${encodeURIComponent(token)}`;
  await sendVerificationCode(user.email, code, verifyLink);
}

// POST /api/auth/register
// Optional account_type: 'individual' (default) or 'company'.
// When 'company' is chosen and a `company` object is provided, a company
// record is created in moderation (status='pending').
router.post(
  '/register',
  asyncHandler(async (req, res) => {
    const { email, password, name = '', phone = '', account_type = 'individual', company } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email и пароль обязательны' });
    }
    if (!isValidEmail(String(email).trim())) {
      return res.status(400).json({ error: 'Некорректный формат email' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Пароль должен быть не короче 8 символов' });
    }

    const isCompany = account_type === 'company';
    if (isCompany && (!company || !company.name)) {
      return res.status(400).json({ error: 'Укажите название компании' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const existing = await pool.query('SELECT id FROM profiles WHERE email = $1', [
      normalizedEmail,
    ]);
    if (existing.rowCount > 0) {
      return res.status(409).json({ error: 'Пользователь с таким email уже существует' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const needVerification = await requireEmailVerification();

    const client = await pool.connect();
    let user;
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `INSERT INTO profiles (email, password_hash, name, phone, email_verified, email_verified_at)
         VALUES ($1, $2, $3, $4, $5, CASE WHEN $5 THEN now() ELSE NULL END)
         RETURNING id, email, name, phone, role, business_name, business_logo,
                   business_description, is_blocked, email_verified, birthday, created_at`,
        [normalizedEmail, passwordHash, name, phone, !needVerification]
      );
      user = toUser(rows[0]);

      // If the user registered as a company, create the company (pending) in
      // the same transaction and promote profile role to business.
      if (isCompany) {
        const { uniqueSlug, slugify } = await import('../utils/slugify.js');
        const requestedSlug = company.slug ? slugify(String(company.slug)).slice(0, 80) : '';
        const slug = requestedSlug || (await uniqueSlug(client, 'companies', company.name));
        await client.query(
          `INSERT INTO companies (user_id, name, slug, logo, description, phone,
             email, website, address, inn, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending')
           RETURNING *`,
          [
            user.id,
            company.name,
            slug,
            company.logo || '',
            company.description || '',
            company.phone || '',
            company.email || '',
            company.website || '',
            company.address || '',
            company.inn || '',
          ]
        );
        await client.query(`UPDATE profiles SET role = 'business' WHERE id = $1`, [user.id]);
        user.role = 'business';
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    if (needVerification) {
      // Если подтверждение email требуется, но отправка писем выключена — нельзя
      // оставить аккаунт в «подвешенном» состоянии (письмо не уйдёт, а email не
      // подтвердится). Возвращаем ошибку и откатываем созданного пользователя.
      const mailEnabled = await isMailEnabled();
      const configured = await isSmtpConfigured();
      if (!mailEnabled || !configured) {
        await pool.query('DELETE FROM profiles WHERE id = $1', [user.id]);
        return res.status(503).json({ error: 'Функция временно недоступна' });
      }

      try {
        await sendVerification(user);
      } catch (err) {
        console.error('[mailer] register verification send failed:', err.message);
        await pool.query('DELETE FROM profiles WHERE id = $1', [user.id]);
        return res.status(503).json({ error: 'Функция временно недоступна' });
      }
      // Do NOT log in / hand out a cookie until the email is verified.
      return res.status(201).json({
        requiresVerification: true,
        message: 'Письмо с подтверждением отправлено на ваш email',
        email: user.email,
      });
    }

    // Verification disabled — behave as before: immediate login.
    // Notify admins about the new registration (system notification).
    sendAdminNotifications({
      type: 'new_registration',
      title: 'Новая регистрация',
      message: `Зарегистрирован новый пользователь: ${user.email}`,
      link: '/admin/users',
    });
    if (isCompany) {
      sendAdminNotifications({
        type: 'new_company',
        title: 'Новая компания на модерации',
        message: `Компания «${company.name}» ожидает одобрения`,
        link: '/admin/companies-mod',
      });
    }
    const token = await issueSession(res, req, user);
    res.status(201).json({ token, user, requiresVerification: false });
  })
);

// Marks a profile as verified and clears its verification state.
async function markVerified(profile) {
  await pool.query(
    `UPDATE profiles
     SET email_verified = true,
         email_verified_at = now(),
         verification_code = NULL,
         verification_code_expires_at = NULL,
         verification_attempts = 0
     WHERE id = $1`,
    [profile.id]
  );
}

// POST /api/auth/verify-email
// Supports BOTH verification methods:
//   1) token:  { token }            — from the email link /verify-email?token=...
//   2) code:   { email, code }      — manual entry of the 6-digit code
router.post(
  '/verify-email',
  asyncHandler(async (req, res) => {
    const { token, email, code } = req.body || {};

    // Applies to BOTH verification methods, including the "already verified"
    // branch: without this, knowing an email would be enough to probe accounts
    // at full speed. DB attempt counters only cover wrong codes.
    if (!verifyRateLimitOk(req, email || '')) {
      return res.status(429).json({
        error: 'Слишком много попыток подтверждения. Попробуйте позже',
      });
    }

    // --- Token-based (link) verification ---
    if (token) {
      let payload;
      try {
        // 'email' audience + type:'email' are enforced inside verifyToken:
        // a session JWT can never confirm an email here.
        payload = verifyToken(String(token), 'email');
      } catch {
        return res.status(400).json({ error: 'Ссылка недействительна или истекла' });
      }
      if (payload.purpose !== 'verify' || !payload.id) {
        return res.status(400).json({ error: 'Ссылка недействительна' });
      }
      const { rows } = await pool.query('SELECT * FROM profiles WHERE id = $1', [
        payload.id,
      ]);
      const profile = rows[0];
      if (!profile) {
        return res.status(404).json({ error: 'Пользователь не найден' });
      }
      if (profile.email_verified) {
        const user = toUser(profile);
        return res.json({ message: 'Email уже подтверждён', already: true, email: user.email });
      }
      await markVerified(profile);
      const user = toUser({ ...profile, email_verified: true });
      // Activate the account but do NOT auto-login from the email link (the
      // user then signs in normally on /login). Returning user info is harmless.
      return res.json({ message: 'Email подтверждён', email: user.email });
    }

    // --- Code-based verification ---
    if (!email || !code) {
      return res.status(400).json({ error: 'Email и код обязательны' });
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    const codeStr = String(code).trim();

    const { rows } = await pool.query('SELECT * FROM profiles WHERE email = $1', [
      normalizedEmail,
    ]);
    const profile = rows[0];
    if (!profile) {
      return res.status(404).json({ error: 'Пользователь не найден' });
    }
    if (profile.email_verified) {
      // SECURITY: knowing someone's email is NOT proof of ownership. Never
      // issue a session from this branch — behave like the token branch and
      // just report that the address is already verified.
      return res.json({ already: true, email: profile.email, message: 'Email уже подтверждён' });
    }

    if (!profile.verification_code) {
      return res.status(400).json({ error: 'Код не запрошен. Нажмите «Отправить повторно»' });
    }

    // Enforce attempt limit to prevent brute-forcing the code.
    if ((profile.verification_attempts || 0) >= MAX_VERIFY_ATTEMPTS) {
      return res.status(429).json({
        error: 'Слишком много попыток. Запросите новый код',
      });
    }

    // Enforce minimum delay between attempts
    if (profile.verification_last_attempt_at) {
      const elapsed = Date.now() - new Date(profile.verification_last_attempt_at).getTime();
      if (elapsed < CODE_ATTEMPT_DELAY_MS) {
        return res.status(429).json({
          error: 'Слишком частые попытки. Подождите несколько секунд',
        });
      }
    }

    const expired =
      !profile.verification_code_expires_at ||
      new Date(profile.verification_code_expires_at) < new Date();

    if (expired) {
      return res.status(400).json({ error: 'Код истёк. Нажмите «Отправить повторно»' });
    }

    if (profile.verification_code !== codeStr) {
      await pool.query(
        'UPDATE profiles SET verification_attempts = COALESCE(verification_attempts, 0) + 1, verification_last_attempt_at = now() WHERE id = $1',
        [profile.id]
      );
      return res.status(400).json({ error: 'Неверный код подтверждения' });
    }

    await markVerified(profile);

    const user = toUser({ ...profile, email_verified: true });
    const sessionToken = await issueSession(res, req, user);
    res.json({ token: sessionToken, user, message: 'Email подтверждён' });
  })
);

// POST /api/auth/resend-verification (alias: /resend-code)
// Re-sends the verification email (code + link) for an unverified account.
async function resendVerificationHandler(req, res) {
  const { email } = req.body || {};
  if (!email) {
    return res.status(400).json({ error: 'Email обязателен' });
  }
  if (!isValidEmail(String(email).trim())) {
    return res.status(400).json({ error: 'Некорректный формат email' });
  }
  const normalizedEmail = String(email).trim().toLowerCase();
  const { rows } = await pool.query('SELECT * FROM profiles WHERE email = $1', [
    normalizedEmail,
  ]);
  const profile = rows[0];

  // Avoid user enumeration — respond the same whether or not the account exists.
  if (!profile || profile.email_verified) {
    return res.json({
      message:
        'Если аккаунт существует и email не подтверждён, новое письмо будет отправлено.',
    });
  }

  // Нельзя отправить письмо повторно, если отправка выключена.
  const mailEnabled = await isMailEnabled();
  const configured = await isSmtpConfigured();
  if (!mailEnabled || !configured) {
    // Ранее 503 выдавал существующий неверифицированный аккаунт, тогда как
    // для отсутствия/верифицированного возвращался 200 — перечисление.
    return res.json({
      message:
        'Если аккаунт существует и email не подтверждён, новое письмо будет отправлено.',
    });
  }

  await sendVerification(profile);

  res.json({ message: 'Новое письмо отправлено на ваш email' });
}

router.post('/resend-verification', asyncHandler(resendVerificationHandler));
router.post('/resend-code', asyncHandler(resendVerificationHandler));

// POST /api/auth/login
router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email и пароль обязательны' });
    }
    if (!isValidEmail(String(email).trim())) {
      return res.status(400).json({ error: 'Некорректный формат email' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const { rows } = await pool.query(
      'SELECT * FROM profiles WHERE email = $1',
      [normalizedEmail]
    );

    const profile = rows[0];
    // Выравниваем время ответа: без этого по задержке можно перебирать email.
    const hashToCompare = profile?.password_hash || DUMMY_PASSWORD_HASH;
    const valid = await bcrypt.compare(password, hashToCompare);
    if (!profile) {
      return res.status(401).json({ error: 'Неверный email или пароль' });
    }

    if (!valid) {
      return res.status(401).json({ error: 'Неверный email или пароль' });
    }
    if (profile.is_blocked) {
      return res.status(403).json({ error: 'Аккаунт заблокирован' });
    }

    // If email verification is required and this account is not verified, do
    // not log in — tell the client it must enter the code.
    const needVerification = await requireEmailVerification();
    if (needVerification && !profile.email_verified) {
      const hasCode = Boolean(profile.verification_code);
      return res.status(403).json({
        error: 'Пожалуйста, подтвердите ваш email',
        requiresVerification: true,
        email: profile.email,
        // Avoid leaking that a code exists; the client can call resend-code.
        ...(hasCode ? { message: 'Введите код из письма или отправьте его повторно' } : {}),
      });
    }

    const user = toUser(profile);
    const token = await issueSession(res, req, user);
    res.json({ token, user });
  })
);

// POST /api/auth/logout
// Revokes the current session in the DB and clears the httpOnly cookie.
router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const token = extractToken(req);
    if (token) {
      await revokeSession(token);
      // Уже открытый WebSocket не перепроверяет сессию: без этого после
      // выхода сокет продолжал получать личные сообщения и уведомления.
      try {
        const payload = verifyToken(token);
        const { disconnectUser } = await import('../ws.js');
        disconnectUser(payload.id);
      } catch { /* токен уже невалиден — сокет закроется сам */ }
    }
    res.clearCookie('token', { path: '/' });
    res.json({ message: 'Вы вышли из системы' });
  })
);

// GET /api/auth/me
router.get(
  '/me',
  auth,
  asyncHandler(async (req, res) => {
    res.json({ user: req.user });
  })
);

// ─────────────────────────────────────────────────────────────────────────────
// VK ID
// ─────────────────────────────────────────────────────────────────────────────

// GET /api/auth/vk/config
// The web app needs client_id to build the authorize URL. The secret stays here.
router.get(
  '/vk/config',
  asyncHandler(async (req, res) => {
    if (!vkIdConfigured()) {
      return res.json({ enabled: false });
    }
    // CSRF-safe OAuth: state одноразовый, хранится в httpOnly-cookie и
    // проверяется на callback. Без этого можно "влогинить" жертву в чужой
    // аккаунт, подставив чужой code.
    const state = randomBytes(24).toString('hex');
    res.cookie('vk_oauth_state', state, {
      ...cookieOptions(req),
      maxAge: 10 * 60 * 1000,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      enabled: true,
      client_id: vkIdClientId(),
      redirect_uri: vkIdRedirectUri(),
      authorize_url: vkIdAuthorizeUrl(state),
      state,
    });
  })
);

// GET /api/auth/vk/callback
//
// This URL is what the VK console validates when you register the application:
// its scanner fetches the redirect path and refuses anything that does not
// answer, reporting it as "link leads to a malicious site". So it must respond
// 200 even before VK_ID_CLIENT_ID exists -- otherwise the application can never
// be created and the flow can never be configured. Hence the explicit,
// self-describing "still waiting for X" bodies instead of a 404.
router.get(
  '/vk/callback',
  asyncHandler(async (req, res) => {
    const { error: vkError, error_description, code, state } = req.query || {};

    if (!vkIdConfigured()) {
      return res.status(200).json({
        service: 'vk-id-callback',
        status: 'awaiting_configuration',
        hint: 'Set VK_ID_CLIENT_ID and VK_ID_CLIENT_SECRET on the server.',
      });
    }

    if (vkError) {
      return res.status(400).json({
        error: 'vk_authorization_denied',
        description: typeof error_description === 'string' ? error_description : String(vkError),
      });
    }

    if (typeof code !== 'string' || code.length === 0) {
      return res.status(200).json({
        service: 'vk-id-callback',
        status: 'awaiting_authorization_code',
      });
    }

    // Verify state strictly. The cookie is httpOnly/sameSite=lax, so a
    // cross-site attacker cannot set a matching pair.
    const expectedState = req.cookies?.vk_oauth_state;
    res.clearCookie('vk_oauth_state', { path: '/' });
    if (
      typeof state !== 'string' || !state ||
      typeof expectedState !== 'string' || !expectedState ||
      state !== expectedState
    ) {
      return res.status(400).json({ error: 'vk_invalid_state' });
    }

    let vkUser;
    try {
      const accessToken = await exchangeCodeForToken(code);
      vkUser = await fetchVkProfile(accessToken);
    } catch (err) {
      // Never echo VK's response body: it can contain the client secret in
      // some error shapes, and this string ends up in logs.
      console.error('[vk] token exchange failed:', err.message);
      return res.status(502).json({ error: 'vk_exchange_failed' });
    }

    let profile;
    try {
      profile = await resolveVkProfile(vkUser);
    } catch (err) {
      console.error('[vk] profile resolution failed:', err.message);
      return res.status(500).json({ error: 'vk_profile_failed' });
    }

    if (profile.is_blocked) {
      return res.status(403).json({ error: 'account_blocked' });
    }

    // The session rides in an httpOnly cookie, so nothing sensitive ever lands
    // in the address bar, browser history, or a Referer header on the next hop.
    await issueSession(res, req, profile);

    const target = new URL(frontendOrigin());
    target.searchParams.set('auth', 'vk');
    if (typeof state === 'string' && state) target.searchParams.set('state', state);
    return res.redirect(target.toString());
  })
);

// POST /api/auth/forgot-password
// Sends a password-reset email if the account exists and mail is enabled.
router.post(
  '/forgot-password',
  asyncHandler(async (req, res) => {
    const { email } = req.body || {};
    if (!email) {
      return res.status(400).json({ error: 'Email обязателен' });
    }
    if (!isValidEmail(String(email).trim())) {
      return res.status(400).json({ error: 'Некорректный формат email' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const { rows } = await pool.query('SELECT id, email FROM profiles WHERE email = $1', [
      normalizedEmail,
    ]);
    const profile = rows[0];

    // Если отправка писем выключена — возвращаем ошибку (письмо бы не ушло).
    const mailEnabled = await isMailEnabled();
    const configured = await isSmtpConfigured();
    if (!mailEnabled || !configured) {
      return res.status(503).json({ error: 'Функция временно недоступна' });
    }

    // Always respond the same to avoid user enumeration.
    if (!profile) {
      return res.json({
        message:
          'Если аккаунт существует, на указанный email будет отправлена ссылка для сброса пароля.',
      });
    }

// Token valid for 1 hour, scoped to the user. Store its hash for single-use enforcement.
    const resetToken = generateEmailToken(profile.id, 'reset', '1h');
    // SHA-256 полной длины: bcrypt обрезает вход до 72 байт, а у всех
    // reset-токенов одного пользователя одинаковый префикс (header + id).
    const tokenHash = createHash('sha256').update(resetToken).digest('hex');
    await pool.query(
      'UPDATE profiles SET password_reset_token_hash = $1 WHERE id = $2',
      [tokenHash, profile.id]
    );

    const resetLink = `${frontendOrigin()}/#/reset-password?token=${resetToken}`;
    try {
      await sendPasswordResetEmail(profile.email, resetLink);
    } catch (err) {
      console.error('[mailer] forgot-password send failed:', err.message);
      return res.status(503).json({ error: 'Функция временно недоступна' });
    }

    res.json({
      message:
        'Если аккаунт существует, на указанный email будет отправлена ссылка для сброса пароля.',
    });
  })
);

// POST /api/auth/reset-password
router.post(
  '/reset-password',
  asyncHandler(async (req, res) => {
    const { token, password } = req.body || {};
    if (!token || !password) {
      return res.status(400).json({ error: 'Токен и новый пароль обязательны' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Пароль должен быть не короче 8 символов' });
    }

    let payload;
    try {
      // Reset links are email tokens, not sessions (see signToken/verifyToken).
      payload = verifyToken(token, 'email');
    } catch {
      return res.status(400).json({ error: 'Недействительный или просроченный токен' });
    }
    if (payload.purpose !== 'reset' || !payload.id) {
      return res.status(400).json({ error: 'Недействительный токен' });
    }

    // Verify token matches stored hash (single-use enforcement)
    const { rows } = await pool.query(
      'SELECT password_reset_token_hash FROM profiles WHERE id = $1',
      [payload.id]
    );
    const storedHash = rows[0]?.password_reset_token_hash;
    if (!storedHash) {
      return res.status(400).json({ error: 'Токен уже использован или недействителен' });
    }
    // Сравниваем sha256 в постоянное время. Старые bcrypt-хэши не совпадут:
    // пользователь просто запросит новую ссылку.
    const tokenHash = createHash('sha256').update(String(token)).digest();
    let stored;
    try {
      stored = Buffer.from(String(storedHash), 'hex');
    } catch {
      stored = Buffer.alloc(0);
    }
    const match = stored.length === tokenHash.length && timingSafeEqual(stored, tokenHash);
    if (!match) {
      return res.status(400).json({ error: 'Недействительный или просроченный токен' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    // Change the password and revoke every active session in one transaction:
    // otherwise stolen/reused tokens keep working after a reset.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'UPDATE profiles SET password_hash = $1, password_reset_token_hash = NULL WHERE id = $2',
        [passwordHash, payload.id]
      );
      await client.query(
        `UPDATE sessions SET revoked_at = now()
         WHERE user_id = $1 AND revoked_at IS NULL`,
        [payload.id]
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    // Все сессии отозваны — закрываем и живые WebSocket-подключения.
    try {
      const { disconnectUser } = await import('../ws.js');
      disconnectUser(payload.id);
    } catch { /* сокет закроется при следующей проверке */ }

    res.json({ message: 'Пароль успешно изменён' });
  })
);

// POST /api/auth/push-token
// Register or update an Expo push notification token for the current user.
router.post(
  '/push-token',
  auth,
  asyncHandler(async (req, res) => {
    const { token: pushToken, platform, project } = req.body || {};
    if (!pushToken) {
      return res.status(400).json({ error: 'Push token is required' });
    }
    // Store in the push_tokens table (user may have multiple devices).
    // project — из какого проекта RuStore выдан токен. Без него нельзя
    // отправить: prod-ключами debug-токен не принимается, и наоборот.
    // Значение приходит из приложения (BuildConfig.RUSTORE_PUSH_PROJECT_ID)
    // и сверяется с тем, что сервер знает: иначе клиент подставил бы
    // чужой проект и увёл бы отправку не туда.
    await pool.query(
      `INSERT INTO push_tokens (user_id, token, platform, last_seen_at, project)
       VALUES ($1, $2, $3, now(), $4)
       ON CONFLICT (token) DO UPDATE SET
         last_seen_at = now(),
         -- Чужой push-токен нельзя переназначить на свой аккаунт: иначе
         -- уведомления прежнего владельца уходят новому.
         project = CASE WHEN push_tokens.user_id = $1 THEN $4 ELSE push_tokens.project END`,
      [
        req.user.id,
        String(pushToken).slice(0, 512),
        platform === 'ios' ? 'ios' : platform === 'web' ? 'web' : 'android',
        knownPushProject(project),
      ]
    );
    res.json({ ok: true });
  })
);

// DELETE /api/auth/push-token
// Remove a push token (e.g. on logout).
router.delete(
  '/push-token',
  auth,
  asyncHandler(async (req, res) => {
    const { token: pushToken } = req.body || {};
    if (pushToken) {
      await pool.query('DELETE FROM push_tokens WHERE token = $1 AND user_id = $2', [pushToken, req.user.id]);
    }
    res.json({ ok: true });
  })
);

export default router;
