import 'dotenv/config';
import pool from '../db.js';
import { slugify, uniqueSlug } from '../utils/slugify.js';
import bcrypt from 'bcryptjs';

// =========================================================
// Parser shared helpers: DB access, logging, dedup,
// technical account generation, listing publishing.
// =========================================================

// ---------- Logging ----------
export async function log(level, message, meta = {}) {
  const valid = ['info', 'warn', 'error', 'debug'];
  if (!valid.includes(level)) level = 'info';
  try {
    await pool.query(
      `INSERT INTO parser_logs (level, message, meta) VALUES ($1,$2,$3)`,
      [level, String(message), JSON.stringify(meta)]
    );
  } catch (err) {
    console.error('[parser:log] failed to write log:', err.message);
  }
  // Also mirror to stdout for PM2/debugging.
  const line = `[parser:${level}] ${message}`;
  if (level === 'error') console.error(line, meta);
  else console.log(line, Object.keys(meta).length ? meta : '');
}

// ---------- Settings ----------
// Reads the singleton parser_settings row.
export async function getSettings() {
  const { rows } = await pool.query('SELECT * FROM parser_settings WHERE id = 1');
  return rows[0] || null;
}

// ---------- Dedup fingerprint ----------
// Stable fingerprint from title + phone (or source url) so the same
// source listing is never imported twice.
export function makeFingerprint({ title = '', phone = '', url = '' }) {
  const normTitle = String(title).trim().toLowerCase().replace(/\s+/g, ' ');
  const normPhone = String(phone || '').trim().replace(/\D/g, '');
  if (normPhone) return `t:${normTitle}|p:${normPhone}`;
  if (url) return `u:${url}`;
  return `t:${normTitle}`;
}

// ---------- Random helpers ----------
export function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function randomDelay(minSec, maxSec) {
  const ms = randInt(minSec * 1000, maxSec * 1000);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------- Technical account generation ----------
const CYR_TO_LAT = {
  а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'e',ж:'zh',з:'z',и:'i',й:'y',
  к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',
  х:'h',ц:'ts',ч:'ch',ш:'sh',щ:'sch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya',
};

// Transliterate name to latin for login purposes.
export function transliterate(text) {
  return String(text || '')
    .toLowerCase()
    .split('')
    .map((ch) => CYR_TO_LAT[ch] || ch)
    .join('')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 20);
}

function randomDigits(n) {
  let s = '';
  for (let i = 0; i < n; i++) s += randInt(0, 9);
  return s;
}

// Generates a unique email for a technical account.
export function makeEmail(name) {
  const base = transliterate(name) || 'user';
  return `${base}${randomDigits(5)}@okiboard.local`;
}

// Generates a password like "Name2024" + random digits.
export function makePassword(name) {
  const base = transliterate(name) || 'user';
  return `${base}${randInt(2024, 2029)}${randomDigits(3)}`;
}

// ---------- Account creation ----------
// Creates a technical profile reusing the same registration logic used by
// the real app (bcrypt hash). No email confirmation is sent.
export async function ensureAccount({ name, email, password }) {
  const { rows } = await pool.query('SELECT * FROM profiles WHERE email = $1', [email]);
  if (rows.length > 0) {
    // Existing technical account — reuse it.
    return { profile: rows[0], created: false };
  }
  const passwordHash = await bcrypt.hash(password, 10);
  const res = await pool.query(
    `INSERT INTO profiles (email, password_hash, name, phone, role)
     VALUES ($1,$2,$3,'','user')
     RETURNING *`,
    [email, passwordHash, name]
  );
  await log('info', `Создан технический аккаунт ${email}`, { email });
  return { profile: res.rows[0], created: true };
}

// ---------- Listing publishing ----------
// Publishes an imported listing on behalf of a technical account.
// status default 'active'; operator can change to 'pending' for moderation.
export async function publishListing({
  profile,
  title,
  description,
  price,
  categoryId,
  city,
  phone,
  images = [],
  status = 'active',
}) {
  const slug = await uniqueSlug(pool, 'listings', title);
  const { rows } = await pool.query(
    `INSERT INTO listings
       (title, slug, description, price, currency, category_id, city, district,
        images, status, user_id, phone, hide_phone, condition, company_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'',$8,$9,$10,$11,false,'',NULL)
     RETURNING *`,
    [
      title,
      slug,
      description || '',
      Number(price) || 0,
      'RUB',
      categoryId || null,
      city || '',
      JSON.stringify(images || []),
      status,
      profile.id,
      phone || '',
    ]
  );
  await log('info', `Опубликовано объявление "${title}" (#${slug})`, { slug });
  return rows[0];
}

// ---------- Import dedup + record ----------
// Checks whether a fingerprint was already imported. Returns existing row or null.
export async function findImported(fingerprint) {
  const { rows } = await pool.query(
    'SELECT * FROM imported_listings WHERE fingerprint = $1',
    [fingerprint]
  );
  return rows[0] || null;
}

// Records a successful import.
export async function recordImport({
  fingerprint,
  sourceUrl,
  sourceTitle,
  sourcePhone,
  profileId,
  listingId,
  email,
  password,
}) {
  const { rows } = await pool.query(
    `INSERT INTO imported_listings
       (fingerprint, source_url, source_title, source_phone,
        profile_id, listing_id, generated_email, generated_password, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'imported')
     ON CONFLICT (fingerprint) DO NOTHING
     RETURNING *`,
    [fingerprint, sourceUrl, sourceTitle, sourcePhone, profileId, listingId, email, password]
  );
  return rows[0] || null;
}

// Records a skipped/failed import.
export async function recordSkip(fingerprint, sourceUrl, sourceTitle, reason) {
  await pool.query(
    `INSERT INTO imported_listings
       (fingerprint, source_url, source_title, status, error)
     VALUES ($1,$2,$3,'skipped',$4)
     ON CONFLICT (fingerprint) DO NOTHING`,
    [fingerprint, sourceUrl, sourceTitle, reason]
  );
}

// ---------- Daily counters ----------
// Resets processed_today at midnight (or on new run when day changed).
export async function bumpProcessedToday() {
  await pool.query(
    `UPDATE parser_settings
     SET processed_today = processed_today + 1, updated_at = now()
     WHERE id = 1`
  );
}

export async function resetDailyIfNeeded() {
  const { rows } = await pool.query(
    `SELECT processed_today, last_run_at FROM parser_settings WHERE id = 1`
  );
  const s = rows[0];
  if (!s || !s.last_run_at) return;
  const last = new Date(s.last_run_at);
  const now = new Date();
  const sameDay =
    last.getFullYear() === now.getFullYear() &&
    last.getMonth() === now.getMonth() &&
    last.getDate() === now.getDate();
  if (!sameDay) {
    await pool.query(
      `UPDATE parser_settings SET processed_today = 0, updated_at = now() WHERE id = 1`
    );
    await log('info', 'Сброшен суточный счётчик обработанных объявлений');
  }
}

// ---------- Slug re-export for convenience ----------
export { slugify };