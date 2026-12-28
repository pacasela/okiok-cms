import './env.js';
import jwt from 'jsonwebtoken';
import pool from './db.js';

// Fail-closed: never fall back to an insecure secret. If JWT_SECRET is missing,
// the server refuses to sign/verify tokens instead of silently using a known
// default that would let anyone forge sessions.
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error(
    '[SECURITY] JWT_SECRET is not set in the environment. Refusing to start with an insecure secret.'
  );
}
const TOKEN_TTL = process.env.JWT_EXPIRES_IN || '7d';
// Session lifetime: 30 days (cookie maxAge mirrors this).
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// Cookie is `secure` only in production or when the request came over https.
// In dev/plain-HTTP the cookie must not be secure or browsers won't store it.
// req.secure reflects X-Forwarded-Proto because we set `trust proxy = loopback`.
export function isSecureRequest(req) {
  const envSecure = process.env.COOKIE_SECURE === 'true';
  if (envSecure) return true;
  return req.secure === true;
}

// Shared cookie options for issuing the auth token cookie.
export function cookieOptions(req) {
  return {
    httpOnly: true,
    secure: isSecureRequest(req),
    sameSite: 'lax',
    maxAge: SESSION_TTL_MS,
    path: '/',
  };
}

// Session tokens are explicitly typed and audience-scoped so that a token
// minted for email verification/reset can never be used as a session (and vice
// versa), even though all of them are signed with the same JWT_SECRET.
export function signToken(user) {
  // user: { id, role }
  return jwt.sign(
    { id: user.id, role: user.role, type: 'session', aud: 'api' },
    JWT_SECRET,
    { expiresIn: TOKEN_TTL, algorithm: 'HS256' }
  );
}

/**
 * Verify a token and require its audience.
 *
 * Default 'api' is for session paths (auth middleware, WebSocket handshake,
 * etc.); pass 'email' for verification/reset links. "type" is checked as well:
 * an email token signed with the same secret is NOT a valid session token.
 *
 * Backward compatibility: tokens issued before type/aud existed are accepted
 * ONLY when they have no `aud`, no `type` and the right legacy marker —
 * session tokens must have no `purpose`, email tokens must carry the expected
 * 'verify'/'reset' purpose. Such tokens are still signed with the same secret;
 * after they expire (7d/24h/1h) only properly scoped tokens are produced.
 */
export function verifyToken(token, expectedAudience = 'api') {
  const EMAIL_PURPOSES = new Set(['verify', 'reset']);
  const verifyOptions = { algorithms: ['HS256'] };
  let payload;
  let legacyVerified = false;

  try {
    payload = jwt.verify(token, JWT_SECRET, { ...verifyOptions, audience: expectedAudience });
  } catch (err) {
    // Legacy fallback. Never use it to promote a scoped token of another
    // audience/type into a session (or to turn a session into an email token).
    const legacy = jwt.verify(token, JWT_SECRET, verifyOptions);
    if (legacy.aud !== undefined || legacy.type !== undefined) throw err;
    if (expectedAudience === 'api') {
      if (legacy.purpose !== undefined) throw err;
    } else if (expectedAudience === 'email') {
      if (!EMAIL_PURPOSES.has(legacy.purpose)) throw err;
    } else {
      throw err;
    }
    payload = legacy;
    legacyVerified = true;
  }

  // Legacy tokens have no "type" field at all — the fallback above already
  // checked their purpose, so don't demand a type from them. Newly issued
  // tokens must have the exact expected type/audience.
  if (!legacyVerified) {
    if (expectedAudience === 'api' && payload.type !== 'session') {
      throw new Error('Неверный тип токена для сессии');
    }
    if (expectedAudience === 'email' && (payload.type !== 'email' || !EMAIL_PURPOSES.has(payload.purpose))) {
      throw new Error('Неверный тип токена для подтверждения email');
    }
  }
  return payload;
}

// Loads a profile by id, returning a safe public user object.
export async function getUserById(id) {
  const { rows } = await pool.query(
    `SELECT id, email, name, phone, role, business_name, business_logo,
            business_description, is_blocked, email_verified, balance, held_amount,
            birthday, created_at, avatar, deletion_requested_at
     FROM profiles WHERE id = $1`,
    [id]
  );
  const row = rows[0] || null;
  if (row && row.birthday) {
    const d = new Date(row.birthday);
    if (!isNaN(d.getTime())) {
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      row.birthday = `${d.getFullYear()}-${mm}-${dd}`;
    }
  }
  return row;
}

// Persists a session row for a freshly issued token.
export async function createSession(userId, token) {
  await pool.query(
    // NOTE: do not build the interval from a big millisecond literal such as
    // '2592000000 milliseconds' — PostgreSQL parses that field as int32 and
    // fails with "interval field value out of range". Multiply instead.
    `INSERT INTO sessions (user_id, token, expires_at, last_seen)
     VALUES ($1, $2, now() + ($3::bigint * interval '1 millisecond'), now())
     ON CONFLICT (token) DO NOTHING`,
    [userId, token, SESSION_TTL_MS]
  );
}

// Updates sessions.last_seen for a token, but at most once per minute per
// session to keep write volume low. Called from the auth middleware.
// Best-effort: never break auth if the update fails (e.g. migration not run).
export async function touchSessionLastSeen(token) {
  try {
    await pool.query(
      `UPDATE sessions SET last_seen = now()
       WHERE token = $1
         AND (last_seen IS NULL OR last_seen < now() - interval '1 minute')`,
      [token]
    );
  } catch {
    /* noop */
  }
}

// Marks a session revoked (logout). Returns nothing.
export async function revokeSession(token) {
  await pool.query(
    `UPDATE sessions SET revoked_at = now()
     WHERE token = $1 AND revoked_at IS NULL`,
    [token]
  );
}

// Confirms a token is registered in sessions, not revoked, and not expired.
export async function sessionIsValid(token) {
  const { rows } = await pool.query(
    `SELECT 1 FROM sessions
     WHERE token = $1
       AND revoked_at IS NULL
       AND expires_at > now()`,
    [token]
  );
  return rows.length > 0;
}

// Extracts a bearer token from the Authorization header (if present).
export function bearerToken(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : null;
}

// Extracts the token from either the httpOnly cookie or the Authorization header.
// Cookie is preferred; Bearer is kept for backward compatibility.
export function extractToken(req) {
  const cookieToken = req.cookies?.token;
  if (cookieToken) return cookieToken;
  return bearerToken(req);
}

// Express middleware: validates JWT (cookie OR Bearer), checks the session
// store, and loads the profile into req.user.
export async function auth(req, res, next) {
  const token = extractToken(req);

  if (!token) {
    return res.status(401).json({ error: 'Требуется авторизация' });
  }

  try {
    const payload = verifyToken(token);

    // Fail-closed: при любой ошибке проверки сессии (БД недоступна, таблица
    // отсутствует и т.п.) запрос НЕ допускается. Иначе ошибка проверки тихо
    // превращалась в "сессия валидна" и отозванные токены продолжали работать.
    // Явный escape- hatch только для локального dev без миграций.
    let sessionOk = false;
    try {
      sessionOk = await sessionIsValid(token);
    } catch (err) {
      const devLegacy = process.env.NODE_ENV !== 'production' &&
        process.env.ALLOW_LEGACY_JWT_WITHOUT_SESSIONS === 'true' &&
        (err?.code === '42P01' || err?.code === '42703');
      if (devLegacy) {
        console.warn('[auth] sessions table unavailable; legacy JWT fallback allowed in dev only');
        sessionOk = true;
      } else {
        console.error('[auth] session validation failed:', err?.code || err?.message);
        return res.status(503).json({ error: 'Не удалось проверить сессию' });
      }
    }

    if (!sessionOk) {
      return res.status(401).json({ error: 'Сессия недействительна или истекла' });
    }

    const user = await getUserById(payload.id);
    if (!user) {
      return res.status(401).json({ error: 'Пользователь не найден' });
    }
    if (user.is_blocked) {
      return res.status(403).json({ error: 'Аккаунт заблокирован' });
    }
    req.user = user;
    // Update last_seen (throttled to once/minute) for the online dashboard.
    // Fire-and-forget so it never delays the request.
    touchSessionLastSeen(token);
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Недействительный токен' });
  }
}

// Express middleware: like `auth`, but never rejects anonymous requests.
// Populates req.user when a valid token is present, otherwise calls next().
// Used on public routes (listing feeds, seller pages) so the server can tell
// whether the visitor is the owner/admin without making the route private.
export async function optionalAuth(req, res, next) {
  const token = extractToken(req);
  if (!token) return next();

  try {
    const payload = verifyToken(token);

    let sessionOk = false;
    try {
      sessionOk = await sessionIsValid(token);
    } catch (err) {
      const devLegacy = process.env.NODE_ENV !== 'production' &&
        process.env.ALLOW_LEGACY_JWT_WITHOUT_SESSIONS === 'true' &&
        (err?.code === '42P01' || err?.code === '42703');
      if (!devLegacy) return next();
      sessionOk = true;
    }
    if (!sessionOk) return next();

    const user = await getUserById(payload.id);
    if (!user || user.is_blocked) return next();

    req.user = user;
    touchSessionLastSeen(token);
    next();
  } catch {
    next();
  }
}

// Express middleware: requires req.user.role === 'admin'.
export function adminOnly(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Требуется авторизация' });
  }
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Доступ только для администратора' });
  }
  next();
}

// Staff roles that can access the support desk.
export const STAFF_ROLES = ['admin', 'operator', 'senior_operator'];

export function isStaffRole(role) {
  return STAFF_ROLES.includes(role);
}

// Express middleware: admin, senior operator or operator (support agent).
export function supportAgent(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Требуется авторизация' });
  }
  if (!isStaffRole(req.user.role)) {
    return res.status(403).json({ error: 'Доступ только для сотрудников поддержки' });
  }
  next();
}

// Async wrapper to avoid try/catch boilerplate in route handlers.
export const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);