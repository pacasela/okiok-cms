import './env.js';
import pool from './db.js';

// ─────────────────────────────────────────────────────────────────────────────
// VK ID (vkid.ru) OAuth 2.0.
//
// Endpoints are read from .env rather than hardcoded: VK ID and the classic
// oauth.vk.com host expose the same three calls with different hosts, and which
// one an application gets depends on the console it was created in. Defaults
// below match VK ID; override if the console hands out a different host.
// ─────────────────────────────────────────────────────────────────────────────

const CLIENT_ID = process.env.VK_ID_CLIENT_ID || '';
const CLIENT_SECRET = process.env.VK_ID_CLIENT_SECRET || '';

const AUTHORIZE_URL = process.env.VK_ID_AUTHORIZE_URL || 'https://oauth.vkid.ru/authorize';
const TOKEN_URL = process.env.VK_ID_TOKEN_URL || 'https://oauth.vkid.ru/access_token';
const PROFILE_URL = process.env.VK_ID_PROFILE_URL || 'https://api.vk.com/method/users.get';

// Must match, byte for byte, the "Доверенный Redirect URL" in the VK console.
const REDIRECT_URI =
  process.env.VK_ID_REDIRECT_URI || 'https://okiok.ru/api/auth/vk/callback';

// Profiles.email is NOT NULL + UNIQUE, and VK ID returns an address only when the
// user grants the email scope. Anything we invent must stay clearly undeliverable
// and must never be shown to the user as a real address.
const SYNTHETIC_EMAIL_DOMAIN = 'users.noreply.okiok.ru';

const REQUEST_TIMEOUT_MS = Number(process.env.VK_ID_TIMEOUT_MS || 10000);

function timeoutSignal() {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    : undefined;
}

export function vkIdConfigured() {
  return Boolean(CLIENT_ID && CLIENT_SECRET);
}

export function vkIdRedirectUri() {
  return REDIRECT_URI;
}

export function vkIdClientId() {
  return CLIENT_ID;
}

// Where the web app sends the browser to start the dance.
export function vkIdAuthorizeUrl(state) {
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: 'email',
    v: '5.131',
  });
  if (state) params.set('state', state);
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

// code -> access_token. The secret never leaves the server, which is the whole
// reason the redirect points at a backend route instead of a web page.
export async function exchangeCodeForToken(code) {
  const body = new URLSearchParams({
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    code,
    grant_type: 'authorization_code',
    redirect_uri: REDIRECT_URI,
  });

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: timeoutSignal(),
  }).catch((err) => {
    // Normalise DNS failures and the abort from our own timeout into a code we
    // can recognise in logs, instead of Node's multi-line platform wording.
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    throw new Error(timedOut ? 'vk_token_timeout' : 'vk_token_network_error');
  });

  if (!res.ok) {
    throw new Error(`vk_token_http_${res.status}`);
  }

  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error('vk_token_unparseable');
  }

  if (data.error) {
    throw new Error(`vk_token_${data.error}`);
  }
  if (!data.access_token) {
    throw new Error('vk_token_missing_access_token');
  }
  return data.access_token;
}

export async function fetchVkProfile(accessToken) {
  const params = new URLSearchParams({
    access_token: accessToken,
    v: '5.131',
    fields: 'screen_name,photo_200',
  });

  const res = await fetch(`${PROFILE_URL}?${params.toString()}`, { signal: timeoutSignal() }).catch((err) => {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    throw new Error(timedOut ? 'vk_profile_timeout' : 'vk_profile_network_error');
  });
  if (!res.ok) throw new Error(`vk_profile_http_${res.status}`);

  const data = await res.json();
  if (data.error) throw new Error(`vk_profile_${data.error}`);

  const first = Array.isArray(data.response) ? data.response[0] : null;
  if (!first || first.id === undefined || first.id === null) {
    throw new Error('vk_profile_empty');
  }

  return {
    id: String(first.id),
    name: [first.first_name, first.last_name].filter(Boolean).join(' ').trim(),
    email: typeof first.email === 'string' ? first.email.trim().toLowerCase() : '',
    avatar: typeof first.photo_200 === 'string' ? first.photo_200 : '',
  };
}

// Resolves a VK identity to a local profile.
//
// Policy: never auto-link by e-mail. If VK hands over an address that already
// belongs to a local account, we refuse to join them -- the safest outcome of
// that collision is two separate profiles, not one human silently inheriting
// somebody else's account. Merging, if ever wanted, is a deliberate confirmed
// action from the profile cabinet.
export async function resolveVkProfile(vkUser) {
  const existing = await pool.query('SELECT * FROM profiles WHERE vk_id = $1', [vkUser.id]);
  if (existing.rows[0]) {
    // Keep the row alive; refresh nothing that the user owns (name, avatar).
    return existing.rows[0];
  }

  let email = vkUser.email;
  let emailUsable = false;
  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    const clash = await pool.query(
      'SELECT 1 FROM profiles WHERE lower(email) = lower($1) LIMIT 1',
      [email]
    );
    emailUsable = clash.rows.length === 0;
  }
  if (!emailUsable) {
    email = `vk-${vkUser.id}@${SYNTHETIC_EMAIL_DOMAIN}`;
  }

  const name = vkUser.name || vkUser.id;
  const avatar = vkUser.avatar || '';

  // A VK ID session is the identity proof, so the profile starts verified and
  // never enters the e-mail confirmation flow. That also keeps the synthetic
  // address from stranding the account behind an undeliverable code.
  // The conflict target repeats the partial index predicate, otherwise Postgres
  // cannot infer it.
  const inserted = await pool.query(
    `INSERT INTO profiles (email, password_hash, name, vk_id, avatar, email_verified, email_verified_at)
     VALUES ($1, '', $2, $3, $4, true, now())
     ON CONFLICT (vk_id) WHERE vk_id IS NOT NULL DO NOTHING
     RETURNING *`,
    [email, name, vkUser.id, avatar]
  );

  if (inserted.rows[0]) return inserted.rows[0];

  // Lost a race with a concurrent first login for the same VK id.
  const raced = await pool.query('SELECT * FROM profiles WHERE vk_id = $1', [vkUser.id]);
  if (!raced.rows[0]) throw new Error('vk_profile_create_failed');
  return raced.rows[0];
}