/**
 * server/routes/uniboard.js — compatibility API for the UniBoard 5 mobile app.
 *
 * WHY THIS EXISTS
 * ---------------
 * The UniBoard 5 Android APK (org.uniboardapp.uniboardapp) is a Flutter client
 * for the commercial "UniBoard App" module of UniSite CMS 5. Its base URL is
 * hard-coded in libapp.so and has been patched (see uniboard5-re/) to
 * `https://uniboard-api.okiok.ru`. This router makes the okiok backend answer
 * on that host/path space so the app talks to our system instead of unisite.
 *
 * WHAT WE KNOW / WHAT WE DON'T
 * ----------------------------
 * We DO know the endpoint paths (extracted from the live site's routes.js and
 * from libapp.so) and the snake_case JSON keys the app looks for.
 * We DO NOT know the exact response envelope: the vendor's demo neuters
 * /api/* (200 + empty body), the app is obfuscated and no Dart source exists.
 *
 * STRATEGY
 * --------
 *   1. Accept ANY method (GET or POST) and ANY body encoding (JSON or form).
 *   2. Return a SUPERSET envelope carrying every alias the binary references:
 *        status / success / code / message / error / errors
 *        data / result / answer / payload
 *        items / list / rows / total_count / total / count
 *      A tolerant client reads whichever key it wants.
 *   3. Log every request and response (console + daily file + ring buffer;
 *      the /__uniboard/logs viewer is dev-only + adminOnly, disabled in prod)
 *      so the contract can be refined against a real device without guessing.
 *   4. Map to real okiok tables where a mapping is obvious; otherwise return a
 *      well-formed empty success so the UI degrades gracefully instead of
 *      crashing, and the log tells us what still has to be implemented.
 *
 * MOUNTING
 * --------
 * Mounted at `/api` in index.js AFTER the existing apiMounts/auth mounts and
 * BEFORE notFoundApi. okiok's own routers fall through via next() on
 * non-matching sub-paths, so this layer only claims the paths it defines.
 */

import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import pool from '../db.js';
import {
  auth as authMiddleware, adminOnly, asyncHandler, verifyToken, signToken,
  createSession, sessionIsValid,
} from '../auth.js';
import { requireEmailVerification } from './auth.js';
import { isUuid } from '../errors.js';
// H-03: бизнес-правила оплаты и срока жизни шопса живут в основных модулях —
// compat-слой не должен их дублировать.
import { chargeForStory } from '../balance.js';
import { USER_SHOP_TTL_MS, validateStoryMedia } from './stories.js';
import { isSafeDealsEnabled } from '../safeDealsEnabled.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// H-01: лимит неудачных попыток ввода кода идентичен основному /api/auth.
const MAX_VERIFICATION_ATTEMPTS = 5;
// M-17: ограничения длины пользовательского текста в compat-хендлерах.
const MAX_CHAT_TEXT = 2000;
const MAX_REVIEW_TEXT = 2000;
const MAX_REVIEW_TITLE = 200;
const MAX_COMPLAINT_REASON = 500;
const router = express.Router();

// ---------------------------------------------------------------------------
// Diagnostics: request/response logging
// ---------------------------------------------------------------------------
const LOGS_DIR = path.join(__dirname, '..', 'logs');
const LOG_MAX_BYTES = 8 * 1024 * 1024;
const RING_MAX = 400;
const ring = [];

let logFileDay = null;
let logFilePath = null;
function ensureLogFile() {
  const day = new Date().toISOString().slice(0, 10);
  if (day === logFileDay && logFilePath) return logFilePath;
  try {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
    logFileDay = day;
    logFilePath = path.join(LOGS_DIR, `uniboard-${day}.log`);
    // Rotate a single day's file if it somehow grew past the cap.
    try {
      const st = fs.statSync(logFilePath);
      if (st.size > LOG_MAX_BYTES) {
        fs.renameSync(logFilePath, `${logFilePath}.1`);
      }
    } catch { /* file does not exist yet */ }
  } catch {
    logFilePath = null;
  }
  return logFilePath;
}

function logLine(kind, obj) {
  const full = { ts: new Date().toISOString(), kind, ...obj };
  // В production в памяти и на диске оставляем только безопасные метаданные.
  const entry = LOG_VERBOSE
    ? full
    : Object.fromEntries([
        ['ts', full.ts],
        ['kind', kind],
        ...SAFE_LOG_KEYS.filter((k) => full[k] !== undefined).map((k) => [k, full[k]]),
      ]);
  ring.push(entry);
  if (ring.length > RING_MAX) ring.splice(0, ring.length - RING_MAX);
  const line = JSON.stringify(entry);
  console.log(`[uniboard] ${line}`);
  const file = ensureLogFile();
  if (file) {
    try {
      // Ротация по размеру на каждой записи: иначе один день с большим
      // трафиком заполняет диск целиком.
      if (fs.statSync(file).size > LOG_MAX_BYTES) fs.renameSync(file, `${file}.1`);
    } catch { /* файла ещё нет */ }
    try {
      fs.appendFileSync(file, line + '\n');
    } catch { /* best effort */ }
  }
}

// Phone numbers can appear in any free-form field (query, body, response,
// headers), not just under a `phone` key. Mask them everywhere.
const PHONE_RE = /(?<!\d)(?:\+?7|8)[\s\-()]*\d{3}[\s\-()]*\d{3}[\s\-()]*\d{2}[\s\-()]*\d{2}(?!\d)/g;
function maskPhones(value) {
  return value.replace(PHONE_RE, (m) => m.replace(/\d/g, '*'));
}

// Recursive, depth-bounded redaction for every logged structure. Sensitive keys
// are masked wholesale; all strings additionally lose phone numbers.
// В production логируем только метаданные запроса: тела и ответы содержат
// email, коды подтверждения и сообщения пользователей и не должны попадать
// ни в файл, ни в journald. Полный лог включается явно для отладки.
const LOG_VERBOSE = process.env.NODE_ENV !== 'production' || process.env.UNIBOARD_LOG_VERBOSE === '1';
const LOG_STRING_MAX = 300;
const SAFE_LOG_KEYS = ['method', 'path', 'status', 'ms', 'note', 'event'];

function safeForLog(value, depth = 0) {
  if (value == null) return value;
  if (typeof value === 'string') {
    const masked = maskPhones(value);
    return masked.length > LOG_STRING_MAX ? `${masked.slice(0, LOG_STRING_MAX)}…` : masked;
  }
  if (typeof value !== 'object') return value;
  if (depth > 6) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => safeForLog(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (/pass|token|secret|cookie|authorization|phone|mobile/i.test(k)) out[k] = '***';
    else out[k] = safeForLog(v, depth + 1);
  }
  return out;
}

// Redact credential headers completely — even a prefix leaks session ids.
function redactHeaders(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    if (/^(cookie|authorization|x-token|token|set-cookie|x-api-key)$/i.test(k)) out[k] = '***';
    else out[k] = safeForLog(v);
  }
  return out;
}

// Deep version of the old safeBody(): used by every logLine() call site.
function safeBody(body) {
  return safeForLog(body);
}

// Wrap res.json so we can capture what we sent, then log once per request.
router.use((req, res, next) => {
  const started = Date.now();
  const origJson = res.json.bind(res);
  let captured = null;
  res.json = (payload) => {
    captured = payload;
    return origJson(payload);
  };
  res.on('finish', () => {
    logLine('http', {
      method: req.method,
      // Query is logged separately (and redacted): ?token=... must not end up
      // in the ring buffer or the daily log file via the URL either.
      path: String(req.originalUrl || '').split('?')[0],
      status: res.statusCode,
      ms: Date.now() - started,
      query: safeForLog(req.query && Object.keys(req.query).length ? req.query : undefined),
      body: safeBody(req.body),
      headers: redactHeaders(req.headers),
      response: safeForLog(captured),
    });
  });
  next();
});

// ---------------------------------------------------------------------------
// Body / token helpers
// ---------------------------------------------------------------------------
// Merge query + JSON/form body so handlers never care how the app sent data.
function input(req) {
  const out = { ...(req.query || {}) };
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    Object.assign(out, req.body);
  }
  return out;
}

function firstOf(obj, keys, fallback = undefined) {
  for (const k of keys) {
    const v = obj[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return fallback;
}

function asInt(v, fallback) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

// The app sends the session token in a few different ways depending on build:
// `token: <jwt>`, `Authorization: Bearer <jwt>`, `x-token`, query `?token=`,
// or the httpOnly cookie set by the web client.
function tokenFromRequest(req) {
  const h = req.headers || {};
  if (typeof h.token === 'string' && h.token.trim()) return h.token.trim();
  if (typeof h['x-token'] === 'string' && h['x-token'].trim()) return h['x-token'].trim();
  const authz = h.authorization || '';
  if (/^Bearer\s+/i.test(authz)) return authz.replace(/^Bearer\s+/i, '').trim();
  // ?token= попадает в логи nginx/историю/Referer — только для локальной отладки.
  if (process.env.NODE_ENV !== 'production' && typeof req.query?.token === 'string' && req.query.token.trim()) {
    return req.query.token.trim();
  }
  if (typeof req.body?.token === 'string' && req.body.token.trim()) return req.body.token.trim();
  if (req.cookies?.token) return req.cookies.token;
  return null;
}

// Loads the full profile row (minus secrets) for the compat layer. Unlike
// auth.getUserById (which returns a trimmed public shape), the UniBoard client
// expects balance/bonus_balance/rating/avatar to be present on `req.user`.
async function getFullProfile(id) {
  const { rows } = await pool.query('SELECT * FROM profiles WHERE id = $1', [id]);
  const row = rows[0];
  if (!row) return null;
  delete row.password_hash;
  delete row.password_reset_token_hash;
  delete row.verification_code;
  return row;
}

// Populates req.user when a valid token is present; never rejects.
async function compatAuth(req, _res, next) {
  try {
    const token = tokenFromRequest(req);
    if (token) {
      const payload = verifyToken(token);
      // Как и в основном auth: подпись JWT недостаточна — сессия должна быть
      // зарегистрирована и не отозвана. Иначе logout/бан не действуют на
      // compat-роуты до истечения срока токена.
      if (await sessionIsValid(token)) {
        const user = await getFullProfile(payload.id);
        if (user && !user.is_blocked) {
          req.user = user;
          req.authToken = token;
        }
      }
    }
  } catch { /* anonymous */ }
  next();
}
router.use(compatAuth);

// CSRF-защита для устаревших мутирующих GET-роутов compat-слоя.
// Мобильное приложение не шлёт Origin/Sec-Fetch-Site — оно продолжает работать.
// Браузерный cross-site GET (картинка, переход, fetch) с cookie отклоняется.
const MUTATING_GET_ROUTES = [
  /^\/auth\/token$/,
  /^\/auth\/recovery$/,
  /^\/verify\/send$/,
  /^\/verify\/phone\/check$/,
  /^\/profile\/favorite\/delete$/,
  /^\/profile\/favorites\/manage$/,
  /^\/chat\/send$/,
  /^\/review\/create$/,
  /^\/shop\/edit$/,
];
router.use((req, res, next) => {
  if (req.method !== 'GET' || !MUTATING_GET_ROUTES.some((re) => re.test(req.path))) {
    return next();
  }
  const fetchSite = String(req.headers['sec-fetch-site'] || '');
  const origin = String(req.headers.origin || '');
  const expected = `${req.protocol}://${req.get('host')}`;
  if (fetchSite === 'cross-site' || (origin && origin !== expected)) {
    return fail(res, 'Метод GET недоступен для изменения данных с другого сайта', { code: 403 });
  }
  return next();
});

// ---------------------------------------------------------------------------
// Response envelopes
// ---------------------------------------------------------------------------
/**
 * Success envelope. `payload` is the meaningful data object; it is exposed
 * under every alias the client might read. Any extra top-level keys are merged
 * in as well (e.g. pagination fields).
 */
function ok(res, payload = {}, extra = {}) {
  const data = payload && typeof payload === 'object' ? payload : { value: payload };
  const body = {
    status: true,
    success: true,
    code: 200,
    message: '',
    error: null,
    errors: null,
    data,
    result: data,
    answer: data,
    payload: data,
    ...extra,
  };
  // If the payload is a list, mirror it as items/list/rows + count fields.
  if (Array.isArray(payload)) {
    body.items = payload;
    body.list = payload;
    body.rows = payload;
    body.data = payload;
    body.result = payload;
    body.answer = payload;
    body.payload = payload;
  }
  return res.status(200).json(body);
}

function okList(res, items, { total, extra } = {}) {
  const list = Array.isArray(items) ? items : [];
  const t = Number.isFinite(total) ? total : list.length;
  return ok(res, list, {
    items: list,
    list,
    rows: list,
    total_count: t,
    total: t,
    count: list.length,
    ...(extra || {}),
  });
}

/**
 * Error envelope. HTTP status stays 200 by default because some Flutter
 * clients only parse the body and treat any 2xx as "server answered"; the
 * `status:false` flag carries the failure. Pass httpStatus to override.
 */
function fail(res, message = 'Ошибка', { code = 0, httpStatus = 200, extra } = {}) {
  const body = {
    status: false,
    success: false,
    code,
    message: String(message),
    error: String(message),
    error_text: String(message),
    errors: { message: String(message) },
    data: null,
    result: null,
    answer: null,
    payload: null,
    ...(extra || {}),
  };
  return res.status(httpStatus).json(body);
}

function needAuth(res) {
  return fail(res, 'Требуется авторизация', { code: 401 });
}

// ---------------------------------------------------------------------------
// Serializers — tolerant, alias-heavy shapes.
// ---------------------------------------------------------------------------
function serializeCategory(c) {
  if (!c) return null;
  return {
    id: c.id,
    category_id: c.id,
    name: c.name,
    title: c.name,
    slug: c.slug,
    icon: c.icon,
    image: c.icon,
    parent_id: c.parent_id ?? null,
    parent: c.parent_id ?? 0,
    sort_order: c.sort_order ?? 0,
    is_active: c.is_active !== false,
    is_paid: !!c.is_paid,
    required: !!c.required,
    image_link: c.icon,
    main_parent_name: c.main_parent_name || '',
    children: Array.isArray(c.children) ? c.children.map(serializeCategory) : [],
  };
}

function serializeProfile(p) {
  if (!p) return null;
  const name = p.name || p.business_name || '';
  return {
    id: p.id,
    user_id: p.id,
    name,
    full_name: name,
    login: p.email || '',
    email: p.email || '',
    phone: p.phone || '',
    role: p.role || 'user',
    avatar: p.avatar || p.business_logo || '',
    photo: p.avatar || p.business_logo || '',
    business_name: p.business_name || '',
    business_logo: p.business_logo || '',
    business_description: p.business_description || '',
    balance: Number(p.balance ?? 0),
    bonus_balance: Number(p.bonus_balance ?? 0),
    rating: Number(p.rating ?? 0),
    is_verified: !!(p.verified || p.email_verified || p.phone_verified),
    verification_status: p.verified ? 'verified' : 'not_verified',
    profile_type_status: p.role === 'business' ? 'business' : 'user',
    status_description: p.blocked_reason || '',
    user_email: p.email || '',
    user_avatar: p.avatar || p.business_logo || '',
    balance_formatted: Number(p.balance ?? 0).toLocaleString('ru-RU'),
    show_bonus: Number(p.bonus_balance ?? 0) > 0,
    fortune_bonus_status: false,
    contact_method_name: p.phone ? 'phone' : (p.email ? 'email' : ''),
    contacts_messenger: [],
    link_profile: p.id ? `/user/${p.id}` : '',
    created_at: p.created_at || null,
    date_registration: p.created_at || null,
  };
}

function serializeListing(l) {
  if (!l) return null;
  const images = Array.isArray(l.images) ? l.images : [];
  return {
    id: l.id,
    ad_id: l.id,
    listing_id: l.id,
    title: l.title,
    name: l.title,
    slug: l.slug,
    description: l.description || '',
    text: l.description || '',
    price: Number(l.price ?? 0),
    price_formatted: Number(l.price ?? 0).toLocaleString('ru-RU'),
    sale_price: Number(l.price ?? 0),
    currency: l.currency || 'RUB',
    currency_symbol: l.currency === 'RUB' ? '₽' : (l.currency || ''),
    category_id: l.category_id ?? null,
    category_name: l.category_name || '',
    category_icon: l.category_icon || '',
    city: l.city || '',
    city_name: l.city || '',
    district: l.district || '',
    address: l.city || '',
    lat: l.lat ?? null,
    lng: l.lng ?? null,
    images,
    image: images[0] || null,
    photo: images[0] || null,
    main_image: images[0] || null,
    video_url: l.video_url || '',
    link_video: l.video_url || '',
    status: l.status,
    condition: l.condition || '',
    is_featured: !!(l.is_featured && (!l.featured_until || new Date(l.featured_until) > new Date())),
    is_highlighted: !!(l.is_highlighted && (!l.highlighted_until || new Date(l.highlighted_until) > new Date())),
    is_urgent: !!(l.is_urgent && (!l.urgent_until || new Date(l.urgent_until) > new Date())),
    allow_trade: !!l.allow_trade,
    views_count: asInt(l.views_count, 0),
    views: asInt(l.views_count, 0),
    is_favorite: !!l.is_favorite,
    favorite: !!l.is_favorite,
    user_id: l.user_id,
    author_id: l.user_id,
    // hide_phone соблюдается и в compat-слое: телефон не отдаём вовсе.
    phone: l.hide_phone ? '' : (l.phone || ''),
    hide_phone: !!l.hide_phone,
    created_at: l.created_at || null,
    date: l.created_at || null,
    updated_at: l.updated_at || null,
    user: l.user ? serializeProfile(l.user) : (l.user_id ? {
      id: l.user_id,
      user_id: l.user_id,
      name: l.user_name || '',
      avatar: l.user_avatar || '',
      business_name: l.user_business_name || '',
    } : null),
    category: l.category_id ? {
      id: l.category_id,
      category_id: l.category_id,
      name: l.category_name || '',
      icon: l.category_icon || '',
    } : null,
    filters: Array.isArray(l.filters) ? l.filters : [],
    // Additional aliases mined from the app binary (see uniboard5-re/).
    id_ad: l.id,
    ads_images: images,
    image_link: images[0] || null,
    video_duration: l.video_duration ?? null,
    condition_new_status: l.condition === 'new',
    condition_brand_status: l.condition === 'used',
    has_interacted_by_user: !!l.is_favorite,
    price_measurement_name: l.price_measurement_name || '',
    price_measurements: Array.isArray(l.price_measurements) ? l.price_measurements : [],
    in_stock: l.in_stock !== false,
    physical_goods: l.physical_goods !== false,
    status_description: l.status_description || '',
    geo_name: l.city || '',
    main_parent_name: l.main_parent_name || '',
  };
}

function serializeShop(c) {
  if (!c) return null;
  return {
    id: c.id,
    shop_id: c.id,
    company_id: c.id,
    name: c.name,
    title: c.name,
    slug: c.slug,
    description: c.description || '',
    logo: c.logo || '',
    avatar: c.logo || '',
    cover_image: c.cover_image || '',
    phone: c.phone || '',
    email: c.email || '',
    website: c.website || '',
    address: c.address || '',
    social_links: c.social_links || [],
    working_hours: c.working_hours || {},
    rating: Number(c.rating ?? 0),
    reviews_count: asInt(c.reviews_count, 0),
    is_verified: !!c.is_verified,
    is_premium: !!c.is_premium,
    is_active: c.is_active !== false,
    user_id: c.user_id,
    owner_id: c.user_id,
    created_at: c.created_at || null,
    subscribed: !!c.subscribed,
    // Aliases mined from the app binary.
    image_link: c.cover_image || c.logo || '',
    shop_page: { id: c.id, title: c.name, description: c.description || '' },
    in_stock: true,
    physical_goods: true,
    status_description: '',
    main_parent_name: '',
  };
}

// ---------------------------------------------------------------------------
// Small query helpers
// ---------------------------------------------------------------------------
const LISTING_SELECT = `
  SELECT l.*,
         c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon,
         p.name AS user_name, p.avatar AS user_avatar, p.business_name AS user_business_name
    FROM listings l
    LEFT JOIN categories c ON c.id = l.category_id
    LEFT JOIN profiles p ON p.id = l.user_id`;

async function getCategoryTree() {
  const { rows } = await pool.query(
    `SELECT id, name, slug, icon, parent_id, sort_order, is_active, is_paid, required
       FROM categories WHERE is_active = true
      ORDER BY parent_id NULLS FIRST, sort_order, name`
  );
  const byId = new Map(rows.map((r) => [r.id, { ...r, children: [] }]));
  const roots = [];
  for (const r of byId.values()) {
    if (r.parent_id && byId.has(r.parent_id)) byId.get(r.parent_id).children.push(r);
    else roots.push(r);
  }
  return roots;
}

async function getSettingsRow() {
  const { rows } = await pool.query('SELECT * FROM site_settings WHERE id = 1');
  const s = rows[0] || {};
  delete s.smtp_pass;
  delete s.telegram_bot_token;
  delete s.max_bot_token;
  delete s.smtp_user;
  return s;
}

function serializeSettings(s) {
  return {
    site_name: s.site_name || 'OkiOk',
    name: s.site_name || 'OkiOk',
    logo: s.logo || '',
    contact_email: s.contact_email || '',
    contact_phone: s.contact_phone || '',
    rules: s.rules || '',
    hero_title: s.hero_title || '',
    hero_subtitle: s.hero_subtitle || '',
    currency: '₽',
    currency_symbol: '₽',
    currency_code: 'RUB',
    currency_position: 'end',
    currency_spacing: '1',
    prefix_path: '',
    api_prefix: '',
    map_provider: s.map_provider || 'yandex',
    max_image_size: 25,
    max_video_size: 50,
    stories_image_size: 20,
    stories_video_size: 50,
    phone_code: 'RU',
    // A few feature flags the app reads to decide what to render. Defaults are
    // permissive so no section is hidden purely because we don't model it yet.
    auth_social_status: false,
    user_avatar_status: true,
    main_page_tabs: [
      { key: 'catalog', title: 'Объявления', enabled: true },
      { key: 'shops', title: 'Магазины', enabled: true },
    ],
    // Feature/permission flags mined from the app binary. Permissive defaults so
    // no UI section is hidden purely because we do not model the toggle yet.
    access_media_location: true,
    create_ad: true,
    show_bonus: true,
    only_city_and_region: false,
    is_all: true,
    external_content: false,
    no_data: 'Нет данных',
    list_languages_iso: ['ru'],
    language: 'ru',
    partner_link: '',
    partner_button_color: '',
    services_pages: [],
    version: '1.0.0',
  };
}

async function attachFavorites(rows, userId) {
  if (!userId || !rows.length) return rows;
  const ids = rows.map((r) => r.id);
  const { rows: favs } = await pool.query(
    'SELECT listing_id FROM favorites WHERE user_id = $1 AND listing_id = ANY($2::uuid[])',
    [userId, ids]
  );
  const set = new Set(favs.map((f) => f.listing_id));
  for (const r of rows) r.is_favorite = set.has(r.id);
  return rows;
}

// ---------------------------------------------------------------------------
// Bootstrap: settings / combined data / geo / link check
// ---------------------------------------------------------------------------
async function handleSettingsGet(_req, res) {
  const s = await getSettingsRow();
  return ok(res, serializeSettings(s), { settings: serializeSettings(s) });
}
router.get('/settings/get', asyncHandler(handleSettingsGet));
router.post('/settings/get', asyncHandler(handleSettingsGet));

async function handleCombinedData(req, res) {
  const [settingsRow, categories, regions] = await Promise.all([
    getSettingsRow(),
    getCategoryTree(),
    pool.query(
      `SELECT r.id, r.name, r.slug,
              COALESCE(json_agg(json_build_object('id', c.id, 'name', c.name, 'slug', c.slug)
                       ORDER BY c.name) FILTER (WHERE c.id IS NOT NULL), '[]'::json) AS cities
         FROM regions r
         LEFT JOIN cities c ON c.region_id = r.id AND c.is_active = true
        WHERE r.is_active = true
        GROUP BY r.id ORDER BY r.sort_order, r.name`
    ).then((r) => r.rows),
  ]);
  const settings = serializeSettings(settingsRow);
  const cats = categories.map(serializeCategory);
  const data = {
    settings,
    categories: cats,
    category_list: cats,
    regions,
    geo: regions,
    cities: regions.flatMap((r) => (r.cities || []).map((c) => ({ ...c, region_id: r.id, region_name: r.name }))),
    currencies: [{ code: 'RUB', symbol: '₽', name: 'Рубль' }],
    filters: [],
    main_page_tabs: settings.main_page_tabs,
    user: req.user ? serializeProfile(req.user) : null,
    authorized: !!req.user,
  };
  return ok(res, data);
}
router.get('/settings/combined/data', asyncHandler(handleCombinedData));
router.post('/settings/combined/data', asyncHandler(handleCombinedData));

async function handleGeoLocation(req, res) {
  const b = input(req);
  const city = firstOf(b, ['city', 'city_name', 'town'], '');
  const region = firstOf(b, ['region', 'region_name'], '');
  const data = {
    city: city || 'Донецк',
    city_name: city || 'Донецк',
    region: region || 'ДНР',
    region_name: region || 'ДНР',
    country: 'RU',
    country_name: 'Россия',
    lat: Number(firstOf(b, ['lat', 'latitude'], 48.0159)),
    lng: Number(firstOf(b, ['lng', 'lon', 'longitude'], 37.8028)),
  };
  return ok(res, data);
}
router.get('/geo/location', asyncHandler(handleGeoLocation));
router.post('/geo/location', asyncHandler(handleGeoLocation));

async function handleGeoList(_req, res) {
  const { rows } = await pool.query(
    `SELECT r.id, r.name, r.slug,
            COALESCE(json_agg(json_build_object('id', c.id, 'name', c.name, 'slug', c.slug)
                     ORDER BY c.name) FILTER (WHERE c.id IS NOT NULL), '[]'::json) AS cities
       FROM regions r
       LEFT JOIN cities c ON c.region_id = r.id AND c.is_active = true
      WHERE r.is_active = true
      GROUP BY r.id ORDER BY r.sort_order, r.name`
  );
  const list = rows.map((r) => ({
    id: r.id, region_id: r.id, name: r.name, title: r.name, slug: r.slug,
    cities: (r.cities || []).map((c) => ({ id: c.id, city_id: c.id, name: c.name, title: c.name, slug: c.slug, region_id: r.id })),
  }));
  return okList(res, list, { extra: { regions: list, cities: list.flatMap((r) => r.cities) } });
}
router.get('/geo/list', asyncHandler(handleGeoList));
router.post('/geo/list', asyncHandler(handleGeoList));

async function handleGeoSearchCombined(req, res) {
  const b = input(req);
  const q = String(firstOf(b, ['search', 'query', 'q', 'text', 'name'], '')).trim();
  if (!q) return okList(res, []);
  const like = `%${q}%`;
  const { rows } = await pool.query(
    `SELECT c.id, c.name, c.slug, r.id AS region_id, r.name AS region_name
       FROM cities c JOIN regions r ON r.id = c.region_id
      WHERE c.name ILIKE $1 OR r.name ILIKE $1
      ORDER BY c.name LIMIT 30`,
    [like]
  );
  const items = rows.map((r) => ({
    id: r.id, city_id: r.id, name: r.name, title: r.name, slug: r.slug,
    region_id: r.region_id, region_name: r.region_name,
    type: 'city', label: `${r.name}, ${r.region_name}`,
  }));
  return okList(res, items, { extra: { cities: items } });
}
router.get('/geo/search/combined', asyncHandler(handleGeoSearchCombined));
router.post('/geo/search/combined', asyncHandler(handleGeoSearchCombined));

async function handleGeoSearchAddress(req, res) {
  const b = input(req);
  const q = String(firstOf(b, ['search', 'query', 'q', 'address', 'text'], '')).trim();
  if (!q) return okList(res, []);
  const { rows } = await pool.query(
    `SELECT c.id, c.name, r.name AS region_name
       FROM cities c JOIN regions r ON r.id = c.region_id
      WHERE c.name ILIKE $1 ORDER BY c.name LIMIT 20`,
    [`%${q}%`]
  );
  const items = rows.map((r) => ({
    id: r.id, name: r.name, title: r.name, address: `${r.name}, ${r.region_name}`,
    city: r.name, region: r.region_name, lat: null, lng: null,
    geo_name: r.name, address_latitude: null, address_longitude: null,
  }));
  return okList(res, items, { extra: { addresses: items } });
}
router.get('/geo/search/address', asyncHandler(handleGeoSearchAddress));
router.post('/geo/search/address', asyncHandler(handleGeoSearchAddress));

async function handleLinkCheck(req, res) {
  const b = input(req);
  const url = String(firstOf(b, ['link', 'url', 'text'], ''));
  // We accept any non-empty link; the app only needs "is this valid / free".
  return ok(res, { valid: !!url, available: true, exists: false, link: url });
}
router.get('/link/check', asyncHandler(handleLinkCheck));
router.post('/link/check', asyncHandler(handleLinkCheck));

// ---------------------------------------------------------------------------
// Auth: token / login / registration / recovery / verification
// ---------------------------------------------------------------------------

// H-01: колонка verification_last_attempt_at используется основным /api/auth,
// но в старых БД её может не быть. Создаём её один раз идемпотентно; если
// прав на DDL нет — откатываемся к инкременту только verification_attempts.
let verificationColumnReady = null;
async function ensureVerificationAttemptsColumn() {
  if (!verificationColumnReady) {
    verificationColumnReady = pool
      .query('ALTER TABLE profiles ADD COLUMN IF NOT EXISTS verification_last_attempt_at timestamptz')
      .then(() => true)
      .catch((err) => {
        verificationColumnReady = null;
        throw err;
      });
  }
  return verificationColumnReady;
}

/** Атомарно увеличивает счётчик неверных кодов и возвращает новое значение. */
async function recordVerificationFailure(userId) {
  try {
    await ensureVerificationAttemptsColumn();
  } catch (err) {
    // DDL может быть запрещён — тогда пробуем UPDATE без новой колонки.
    logLine('note', { event: 'verification-column-ensure-failed', message: String(err?.message || err).slice(0, 200) });
  }
  let result;
  try {
    result = await pool.query(
      `UPDATE profiles
          SET verification_attempts = COALESCE(verification_attempts, 0) + 1,
              verification_last_attempt_at = now()
        WHERE id = $1
        RETURNING verification_attempts`,
      [userId]
    );
  } catch (err) {
    if (err?.code !== '42703') throw err; // undefined_column
    result = await pool.query(
      `UPDATE profiles
          SET verification_attempts = COALESCE(verification_attempts, 0) + 1
        WHERE id = $1
        RETURNING verification_attempts`,
      [userId]
    );
  }
  return Number(result.rows[0]?.verification_attempts || 0);
}

/** Ответ при исчерпании попыток — единый для обоих compat-роутов. */
function tooManyVerificationAttempts(res) {
  return fail(res, 'Слишком много попыток. Запросите новый код', { code: 429 });
}

async function findByLogin(login) {
  const v = String(login || '').trim();
  if (!v) return null;
  const { rows } = await pool.query(
    `SELECT * FROM profiles WHERE lower(email) = lower($1) OR phone = $1 LIMIT 1`,
    [v]
  );
  return rows[0] || null;
}

async function issueAuth(res, user) {
  const token = signToken(user);
  await createSession(user.id, token);
  const profile = serializeProfile(user);
  return ok(res, { token, user: profile, profile }, {
    token,
    access_token: token,
    user: profile,
    profile,
  });
}

async function handleAuthToken(req, res) {
  // H-02: пароль не должен попадать в URL — nginx пишет query в access.log.
  // Даже на POST отклоняем попытку передать секрет параметрами строки запроса.
  const queryKeys = Object.keys(req.query || {});
  if (queryKeys.some((k) => /^(password|pass|pwd)$/i.test(k))) {
    return fail(res, 'Передавайте пароль в теле POST-запроса', { code: 400, httpStatus: 400 });
  }
  const b = input(req);
  const login = firstOf(b, ['login', 'email', 'phone', 'username', 'name']);
  const password = firstOf(b, ['password', 'pass', 'pwd']);
  if (!login || !password) return fail(res, 'Укажите логин и пароль', { code: 422 });
  const user = await findByLogin(login);
  if (!user || !user.password_hash) return fail(res, 'Неверный логин или пароль', { code: 401 });
  const good = await bcrypt.compare(String(password), user.password_hash);
  if (!good) return fail(res, 'Неверный логин или пароль', { code: 401 });
  if (user.is_blocked) return fail(res, 'Аккаунт заблокирован', { code: 403 });
  // Та же политика, что в /api/auth/login: неподтверждённый email не
  // получает сессию. Иначе compat-слой обходил настройку сайта.
  if ((await requireEmailVerification()) && !user.email_verified) {
    return fail(res, 'Подтвердите email, чтобы войти', {
      code: 403,
      extra: { requiresVerification: true, email: user.email },
    });
  }
  return issueAuth(res, user);
}
router.post('/auth/token', asyncHandler(handleAuthToken));
// H-02: GET больше не выдаёт токен и не принимает учётные данные. Явный 405,
// чтобы запрос не ушёл в неверный хендлер и не попал в логи с паролем в query.
router.get('/auth/token', (_req, res) => {
  res.set('Allow', 'POST');
  return fail(res, 'Метод GET не поддерживается. Используйте POST с паролем в теле', {
    code: 405,
    httpStatus: 405,
  });
});
router.post('/auth', asyncHandler(handleAuthToken));

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function handleRegistration(req, res) {
  const b = input(req);
  const email = String(firstOf(b, ['email', 'login'], '')).trim().toLowerCase();
  const phone = String(firstOf(b, ['phone', 'tel'], '')).trim();
  const name = String(firstOf(b, ['name', 'fio', 'full_name'], '')).trim();
  const password = firstOf(b, ['password', 'pass']);
  // M-16: та же валидация, что и в основном /api/auth/register.
  if (!EMAIL_RE.test(email)) return fail(res, 'Некорректный email', { code: 422 });
  if (!password || String(password).length < 8) {
    return fail(res, 'Пароль должен быть не короче 8 символов', { code: 422 });
  }
  if (String(password).length > 200) {
    return fail(res, 'Пароль слишком длинный', { code: 422 });
  }
  const existing = await findByLogin(email);
  if (existing) return fail(res, 'Пользователь уже существует', { code: 409 });
  // При включённом подтверждении email compat-слой не может его подтвердить
  // (verify/send здесь заглушка), поэтому не создаём сессию в обход политики.
  if (await requireEmailVerification()) {
    return fail(res, 'Подтверждение email включено. Зарегистрируйтесь на okiok.ru', { code: 403 });
  }
  const hash = await bcrypt.hash(String(password), 10);
  const { rows } = await pool.query(
    `INSERT INTO profiles (email, phone, name, password_hash, role)
     VALUES ($1, $2, $3, $4, 'user') RETURNING *`,
    [email, phone || '', name, hash]
  );
  return issueAuth(res, rows[0]);
}
router.post('/registration', asyncHandler(handleRegistration));
router.post('/auth/registration', asyncHandler(handleRegistration));

async function handleRecovery(req, res) {
  const b = input(req);
  const login = firstOf(b, ['login', 'email', 'phone']);
  // Do not reveal whether the account exists.
  if (login) {
    const user = await findByLogin(login);
    if (user) {
      logLine('note', { event: 'password-recovery-requested', userId: user.id });
    }
  }
  return ok(res, { sent: true });
}
router.post('/auth/recovery', asyncHandler(handleRecovery));
router.get('/auth/recovery', asyncHandler(handleRecovery));

async function handleRecoveryEditPass(req, res) {
  const b = input(req);
  const login = firstOf(b, ['login', 'email', 'phone']);
  const code = String(firstOf(b, ['code', 'sms_code'], '')).trim();
  const password = firstOf(b, ['password', 'pass']);
  if (!login || !password) return fail(res, 'Недостаточно данных', { code: 422 });

  const user = await findByLogin(login);
  // Единообразный ответ: не сообщаем, существует ли аккаунт.
  if (!user) return fail(res, 'Неверный код или код истёк', { code: 400 });

  if (Number(user.verification_attempts || 0) >= MAX_VERIFICATION_ATTEMPTS) {
    return tooManyVerificationAttempts(res);
  }

  // BUGFIX (critical): раньше код был необязателен. Зная логин/email/телефон,
  // можно было сменить пароль любого аккаунта без подтверждения.
  // H-01: каждый неверный код увеличивает счётчик (иначе лимит в 5 был мёртв).
  if (!code || !user.verification_code || code !== String(user.verification_code)) {
    const attempts = await recordVerificationFailure(user.id);
    if (attempts >= MAX_VERIFICATION_ATTEMPTS) return tooManyVerificationAttempts(res);
    return fail(res, 'Неверный код или код истёк', { code: 400 });
  }
  if (
    !user.verification_code_expires_at ||
    new Date(user.verification_code_expires_at).getTime() <= Date.now()
  ) {
    const attempts = await recordVerificationFailure(user.id);
    if (attempts >= MAX_VERIFICATION_ATTEMPTS) return tooManyVerificationAttempts(res);
    return fail(res, 'Неверный код или код истёк', { code: 400 });
  }

  const hash = await bcrypt.hash(String(password), 10);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const updated = await client.query(
      `UPDATE profiles
          SET password_hash = $1, password_reset_token_hash = NULL,
              verification_code = NULL, verification_attempts = 0
        WHERE id = $2 AND verification_code = $3 AND verification_code_expires_at > now()
          AND COALESCE(verification_attempts, 0) < 5 RETURNING id`,
      [hash, user.id, user.verification_code]
    );
    if (!updated.rowCount) {
      await client.query('ROLLBACK');
      return fail(res, 'Неверный код или код истёк', { code: 400 });
    }
    // Смена пароля отзывает все сессии — украденный JWT больше не работает.
    await client.query(
      'UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
      [user.id]
    );
    // Отключаем уже открытые WebSocket-соединения.
    try {
      const { disconnectUser } = await import('../ws.js');
      disconnectUser(user.id);
    } catch { /* best effort */ }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  return ok(res, { updated: true });
}
router.post('/recovery/edit/pass', asyncHandler(handleRecoveryEditPass));

async function handleVerifySend(req, res) {
  const b = input(req);
  const login = firstOf(b, ['login', 'email', 'phone', 'target']);
  logLine('note', { event: 'verify-send', login: login ? '***' : null });
  // Verification delivery is out of scope for the compat layer: report queued
  // so the UI proceeds to the code screen.
  return ok(res, { sent: true, code_length: 4, ttl: 300 });
}
router.post('/verify/send', asyncHandler(handleVerifySend));
router.get('/verify/send', asyncHandler(handleVerifySend));

async function handleVerifyCode(req, res) {
  const b = input(req);
  const login = firstOf(b, ['login', 'email', 'phone', 'target']);
  const code = String(firstOf(b, ['code', 'sms_code', 'verify_code'], '')).trim();
  const user = login ? await findByLogin(login) : (req.user || null);
  if (!user) return fail(res, 'Неверный код или код истёк', { code: 400 });
  if (user.is_blocked) return fail(res, 'Аккаунт заблокирован', { code: 403 });

  if (Number(user.verification_attempts || 0) >= MAX_VERIFICATION_ATTEMPTS) {
    return tooManyVerificationAttempts(res);
  }

  // BUGFIX (critical): раньше при отсутствии verification_code именно
  // подтверждение "проходило" и выдавался session JWT по одному логину.
  // H-01: неверный код теперь учитывается в verification_attempts.
  if (!code || !user.verification_code || code !== String(user.verification_code)) {
    const attempts = await recordVerificationFailure(user.id);
    if (attempts >= MAX_VERIFICATION_ATTEMPTS) return tooManyVerificationAttempts(res);
    return fail(res, 'Неверный код или код истёк', { code: 400 });
  }
  if (
    !user.verification_code_expires_at ||
    new Date(user.verification_code_expires_at).getTime() <= Date.now()
  ) {
    const attempts = await recordVerificationFailure(user.id);
    if (attempts >= MAX_VERIFICATION_ATTEMPTS) return tooManyVerificationAttempts(res);
    return fail(res, 'Неверный код или код истёк', { code: 400 });
  }

  const updated = await pool.query(
    `UPDATE profiles
        SET email_verified = true, email_verified_at = now(),
            verification_code = NULL, verification_attempts = 0
      WHERE id = $1 AND verification_code = $2 AND verification_code_expires_at > now()
        AND COALESCE(verification_attempts, 0) < 5
      RETURNING id`,
    [user.id, user.verification_code]
  );
  if (!updated.rowCount) return fail(res, 'Неверный код или код истёк', { code: 400 });

  // Сессия создаётся только после реального одноразового кода и регистрируется
  // в sessions — как и в основном /api/auth/verify-email.
  const fresh = { ...user, email_verified: true };
  const token = signToken(fresh);
  await createSession(fresh.id, token);
  return ok(res, { verified: true, token });
}
router.post('/verify/code', asyncHandler(handleVerifyCode));

async function handleVerifyPhoneCheck(req, res) {
  const b = input(req);
  const phone = String(firstOf(b, ['phone', 'tel'], '')).trim();
  let exists = false;
  if (phone) {
    const { rows } = await pool.query('SELECT 1 FROM profiles WHERE phone = $1 LIMIT 1', [phone]);
    exists = rows.length > 0;
  }
  return ok(res, { exists, available: !exists, phone });
}
router.post('/verify/phone/check', asyncHandler(handleVerifyPhoneCheck));
router.get('/verify/phone/check', asyncHandler(handleVerifyPhoneCheck));

// ---------------------------------------------------------------------------
// Catalog: categories / ads / filters
// ---------------------------------------------------------------------------
async function handleCatalogCategories(_req, res) {
  const roots = await getCategoryTree();
  const list = roots.map(serializeCategory);
  return okList(res, list, { extra: { categories: list, category_list: list } });
}
router.get('/catalog/categories', asyncHandler(handleCatalogCategories));
router.post('/catalog/categories', asyncHandler(handleCatalogCategories));

// Shared ad search used by /catalog/ads, /catalog/ads-by-filters, /catalog/search/items.
async function searchAds(req) {
  const b = input(req);
  const where = ["l.status IN ('active','boosted')", 'l.is_shop_product = false'];
  const params = [];
  const push = (v) => { params.push(v); return `$${params.length}`; };

  const category = firstOf(b, ['category_id', 'category', 'cat_id', 'categoryId']);
  if (category) {
    const p = push(String(category));
    where.push(`l.category_id IN (
      WITH RECURSIVE tree AS (
        SELECT id FROM categories WHERE id::text = ${p} OR slug = ${p}
        UNION ALL SELECT c.id FROM categories c JOIN tree t ON c.parent_id = t.id
      ) SELECT id FROM tree)`);
  }
  const city = firstOf(b, ['city', 'city_name', 'town']);
  if (city) where.push(`l.city ILIKE ${push(`%${city}%`)}`);
  const q = firstOf(b, ['search', 'query', 'q', 'text', 'keyword']);
  if (q) {
    const p = push(`%${q}%`);
    where.push(`(l.title ILIKE ${p} OR l.description ILIKE ${p})`);
  }
  const priceMin = firstOf(b, ['price_min', 'price_from', 'min_price']);
  if (priceMin !== undefined && priceMin !== '') where.push(`l.price >= ${push(Number(priceMin) || 0)}`);
  const priceMax = firstOf(b, ['price_max', 'price_to', 'max_price']);
  if (priceMax !== undefined && priceMax !== '') where.push(`l.price <= ${push(Number(priceMax) || 0)}`);
  const userId = firstOf(b, ['user_id', 'author_id', 'seller_id']);
  if (userId && isUuid(String(userId))) where.push(`l.user_id = ${push(String(userId))}`);
  const shopId = firstOf(b, ['shop_id', 'company_id']);
  if (shopId && isUuid(String(shopId))) where.push(`l.company_id = ${push(String(shopId))}`);

  // Free-form filters object → EAV conditions (best effort, mirrors listings.js).
  const filters = b.filters && typeof b.filters === 'object' ? b.filters : null;
  if (filters) {
    for (const [rawKey, rawVal] of Object.entries(filters)) {
      const isMin = rawKey.endsWith('_min');
      const isMax = rawKey.endsWith('_max');
      const key = rawKey.replace(/_(min|max)$/, '');
      if (!key) continue;
      if (isMin || isMax) {
        const n = Number(rawVal);
        if (!Number.isFinite(n)) continue;
        const pk = push(key); const pv = push(n);
        where.push(`EXISTS (SELECT 1 FROM listing_filter_values fv JOIN category_filters fd ON fd.id = fv.filter_id
                     WHERE fv.listing_id = l.id AND fd.key = ${pk} AND fv.value_number ${isMin ? '>=' : '<='} ${pv})`);
        continue;
      }
      const values = (Array.isArray(rawVal) ? rawVal : [rawVal]).filter((v) => v !== '' && v != null).map(String);
      if (!values.length) continue;
      const pk = push(key); const pv = push(values);
      where.push(`EXISTS (SELECT 1 FROM listing_filter_values fv JOIN category_filters fd ON fd.id = fv.filter_id
                   WHERE fv.listing_id = l.id AND fd.key = ${pk} AND fv.value_text = ANY(${pv}::text[]))`);
    }
  }

  const sortRaw = String(firstOf(b, ['sort', 'order', 'sort_by'], 'date')).toLowerCase();
  const ORDER_BY = {
    date: '(l.promoted_until IS NOT NULL AND l.promoted_until > now()) DESC, l.created_at DESC, l.id DESC',
    new: '(l.promoted_until IS NOT NULL AND l.promoted_until > now()) DESC, l.created_at DESC, l.id DESC',
    popular: 'l.views_count DESC, l.created_at DESC, l.id DESC',
    views: 'l.views_count DESC, l.created_at DESC, l.id DESC',
    price_asc: 'l.price ASC, l.id DESC',
    price_desc: 'l.price DESC, l.id DESC',
  };
  const orderBy = ORDER_BY[sortRaw]
    || (sortRaw.includes('price_asc') ? ORDER_BY.price_asc
      : sortRaw.includes('price_desc') ? ORDER_BY.price_desc
      : sortRaw.includes('view') ? ORDER_BY.views
      : ORDER_BY.date);

  const limit = Math.min(Math.max(asInt(firstOf(b, ['limit', 'per_page', 'count']), 20), 1), 100);
  const page = Math.max(asInt(firstOf(b, ['page', 'p']), 1), 1);
  const offset = (page - 1) * limit;

  const countSql = `SELECT count(*)::int AS total FROM listings l WHERE ${where.join(' AND ')}`;
  const { rows: cnt } = await pool.query(countSql, params);
  const total = cnt[0]?.total ?? 0;

  const { rows } = await pool.query(
    `${LISTING_SELECT} WHERE ${where.join(' AND ')} ORDER BY ${orderBy} LIMIT ${push(limit)} OFFSET ${push(offset)}`,
    params
  );
  await attachFavorites(rows, req.user?.id);
  return { rows, total, page, limit };
}

function adsEnvelope(req, res, { rows, total, page, limit }) {
  const items = rows.map(serializeListing);
  return okList(res, items, {
    total,
    extra: {
      ads: items,
      listings: items,
      page,
      current_page: page,
      per_page: limit,
      limit,
      total_pages: Math.max(1, Math.ceil(total / limit)),
      has_more: page * limit < total,
    },
  });
}

async function handleCatalogAds(req, res) {
  return adsEnvelope(req, res, await searchAds(req));
}
router.get('/catalog/ads', asyncHandler(handleCatalogAds));
router.post('/catalog/ads', asyncHandler(handleCatalogAds));
router.get('/catalog/ads-by-filters', asyncHandler(handleCatalogAds));
router.post('/catalog/ads-by-filters', asyncHandler(handleCatalogAds));
router.get('/catalog/search/items', asyncHandler(handleCatalogAds));
router.post('/catalog/search/items', asyncHandler(handleCatalogAds));

async function handleAdsByIds(req, res) {
  const b = input(req);
  let ids = firstOf(b, ['ids', 'ad_ids', 'id']);
  if (typeof ids === 'string') ids = ids.split(',');
  ids = (Array.isArray(ids) ? ids : []).filter((x) => isUuid(String(x)));
  if (!ids.length) return okList(res, []);
  // Только публичные объявления (или свои/админские) и активные компании.
  const { rows } = await pool.query(
    `${LISTING_SELECT} WHERE l.id = ANY($1::uuid[])
       AND (l.status IN ('active','boosted') OR l.user_id = $2 OR $3::boolean)
       AND (l.company_id IS NULL OR EXISTS (
         SELECT 1 FROM companies c2
          WHERE c2.id = l.company_id AND c2.is_active = true AND c2.status = 'active'
       ))`,
    [ids, req.user?.id ?? null, req.user?.role === 'admin']
  );
  await attachFavorites(rows, req.user?.id);
  const items = rows.map(serializeListing);
  return okList(res, items, { extra: { ads: items } });
}
router.get('/catalog/ads-by-ids', asyncHandler(handleAdsByIds));
router.post('/catalog/ads-by-ids', asyncHandler(handleAdsByIds));

async function handleCatalogMapAds(req, res) {
  const b = input(req);
  const where = ["l.status IN ('active','boosted')", 'l.lat IS NOT NULL', 'l.lng IS NOT NULL'];
  const params = [];
  const city = firstOf(b, ['city', 'city_name']);
  if (city) { params.push(`%${city}%`); where.push(`l.city ILIKE $${params.length}`); }
  const { rows } = await pool.query(
    `SELECT l.id, l.title, l.price, l.currency, l.lat, l.lng, l.city, l.images, l.category_id
       FROM listings l WHERE ${where.join(' AND ')} LIMIT 500`,
    params
  );
  const items = rows.map((r) => ({
    id: r.id, ad_id: r.id, title: r.title, price: Number(r.price), currency: r.currency,
    lat: r.lat, lng: r.lng, city: r.city, image: Array.isArray(r.images) ? r.images[0] : null,
    category_id: r.category_id,
  }));
  return okList(res, items, { extra: { ads: items, markers: items } });
}
router.get('/catalog/map/ads', asyncHandler(handleCatalogMapAds));
router.post('/catalog/map/ads', asyncHandler(handleCatalogMapAds));

async function handleCatalogSnippets(req, res) {
  const b = input(req);
  const limit = Math.min(Math.max(asInt(firstOf(b, ['limit', 'per_page']), 10), 1), 30);
  const { rows } = await pool.query(
    `${LISTING_SELECT} WHERE l.status IN ('active','boosted') AND l.is_shop_product = false
     ORDER BY l.created_at DESC LIMIT $1`,
    [limit]
  );
  const items = rows.map(serializeListing);
  return okList(res, items, { extra: { ads: items, snippets: items } });
}
router.get('/catalog/snippets', asyncHandler(handleCatalogSnippets));
router.post('/catalog/snippets', asyncHandler(handleCatalogSnippets));

async function handleCatalogOffers(_req, res) {
  const { rows } = await pool.query(
    `${LISTING_SELECT} WHERE l.status IN ('active','boosted') AND l.is_featured = true AND l.featured_until > now()
     ORDER BY l.created_at DESC LIMIT 30`
  );
  const items = rows.map(serializeListing);
  return okList(res, items, { extra: { ads: items, offers: items } });
}
router.get('/catalog/offers', asyncHandler(handleCatalogOffers));
router.post('/catalog/offers', asyncHandler(handleCatalogOffers));

async function handleCatalogAuctionHot(_req, res) {
  // Auctions were removed from the product; return an empty, well-formed list.
  return okList(res, [], { extra: { ads: [], auctions: [] } });
}
router.get('/catalog/auction/hot', asyncHandler(handleCatalogAuctionHot));
router.post('/catalog/auction/hot', asyncHandler(handleCatalogAuctionHot));

async function handleCatalogSaveSearch(req, res) {
  if (!req.user) return needAuth(res);
  // Saved searches are not modelled yet; acknowledge so the UI confirms.
  logLine('note', { event: 'save-search', userId: req.user.id, body: safeBody(input(req)) });
  return ok(res, { saved: true });
}
router.post('/catalog/save/search', asyncHandler(handleCatalogSaveSearch));
router.get('/catalog/save/search', asyncHandler(handleCatalogSaveSearch));

async function handleFiltersAll(req, res) {
  const b = input(req);
  const categoryId = firstOf(b, ['category_id', 'category', 'cat_id']);
  const params = [];
  let where = '';
  if (categoryId && isUuid(String(categoryId))) { params.push(String(categoryId)); where = `WHERE cf.category_id = $${params.length}`; }
  const { rows } = await pool.query(
    `SELECT cf.* FROM category_filters cf ${where} ORDER BY cf.sort_order, cf.label`,
    params
  );
  const items = rows.map((f) => ({
    id: f.id, filter_id: f.id, key: f.key, name: f.key, label: f.label, title: f.label,
    type: f.type, options: f.options || [], unit: f.unit || '', placeholder: f.placeholder || '',
    min_value: f.min_value != null ? Number(f.min_value) : null,
    max_value: f.max_value != null ? Number(f.max_value) : null,
    is_required: !!f.is_required, is_filterable: f.is_filterable !== false,
    category_id: f.category_id,
  }));
  return okList(res, items, { extra: { filters: items } });
}
router.get('/filters/all', asyncHandler(handleFiltersAll));
router.post('/filters/all', asyncHandler(handleFiltersAll));

async function handleFiltersOptions(req, res) {
  const b = input(req);
  const categoryId = firstOf(b, ['category_id', 'category', 'cat_id']);
  const params = [];
  let where = '';
  if (categoryId && isUuid(String(categoryId))) { params.push(String(categoryId)); where = `WHERE category_id = $${params.length}`; }
  const { rows } = await pool.query(
    `SELECT id, key, label, type, options, unit FROM category_filters ${where} ORDER BY sort_order, label`,
    params
  );
  const items = rows.map((f) => ({ key: f.key, label: f.label, type: f.type, options: f.options || [], unit: f.unit || '' }));
  return okList(res, items, { extra: { options: items, filters: items } });
}
router.get('/filters/options', asyncHandler(handleFiltersOptions));
router.post('/filters/options', asyncHandler(handleFiltersOptions));

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------
async function handleProfileData(req, res) {
  if (!req.user) return needAuth(res);
  const profile = serializeProfile(req.user);
  const [{ rows: counts }] = await Promise.all([
    pool.query(
      `SELECT
         (SELECT count(*)::int FROM listings WHERE user_id = $1) AS ads_count,
         (SELECT count(*)::int FROM favorites WHERE user_id = $1) AS favorites_count,
         (SELECT count(*)::int FROM notifications WHERE user_id = $1 AND read = false) AS unread_count`,
      [req.user.id]
    ),
  ]);
  const data = { ...profile, ...counts[0], profile, profile_notifications_list: [] };
  return ok(res, data, { user: profile, profile });
}
router.get('/profile/data', asyncHandler(handleProfileData));
router.post('/profile/data', asyncHandler(handleProfileData));

async function handleProfileAds(req, res) {
  if (!req.user) return needAuth(res);
  const b = input(req);
  const status = firstOf(b, ['status', 'state']);
  const params = [req.user.id];
  let where = 'l.user_id = $1';
  if (status) { params.push(String(status)); where += ` AND l.status = $${params.length}`; }
  const limit = Math.min(Math.max(asInt(firstOf(b, ['limit', 'per_page']), 50), 1), 200);
  const page = Math.max(asInt(firstOf(b, ['page']), 1), 1);
  const offset = (page - 1) * limit;
  const { rows } = await pool.query(
    `${LISTING_SELECT} WHERE ${where} ORDER BY l.created_at DESC LIMIT ${params.length + 1} OFFSET ${params.length + 2}`,
    [...params, limit, offset]
  );
  const items = rows.map(serializeListing);
  return okList(res, items, { extra: { ads: items } });
}
router.get('/profile/ads', asyncHandler(handleProfileAds));
router.post('/profile/ads', asyncHandler(handleProfileAds));

async function handleProfileFavorites(req, res) {
  if (!req.user) return needAuth(res);
  const { rows } = await pool.query(
    `${LISTING_SELECT.replace('FROM listings l', 'FROM favorites f JOIN listings l ON l.id = f.listing_id')}
      WHERE f.user_id = $1 ORDER BY f.created_at DESC LIMIT 200`,
    [req.user.id]
  );
  const items = rows.map((r) => ({ ...serializeListing(r), is_favorite: true, favorite: true }));
  return okList(res, items, { extra: { ads: items, favorites: items } });
}
router.get('/profile/favorites', asyncHandler(handleProfileFavorites));
router.post('/profile/favorites', asyncHandler(handleProfileFavorites));

async function handleProfileFavoriteDelete(req, res) {
  if (!req.user) return needAuth(res);
  const b = input(req);
  const id = firstOf(b, ['id', 'ad_id', 'listing_id', 'favorite_id']);
  if (id && isUuid(String(id))) {
    await pool.query('DELETE FROM favorites WHERE user_id = $1 AND listing_id = $2', [req.user.id, id]);
  }
  return ok(res, { deleted: true });
}
router.post('/profile/favorite/delete', asyncHandler(handleProfileFavoriteDelete));
router.get('/profile/favorite/delete', asyncHandler(handleProfileFavoriteDelete));

async function handleFavoritesManage(req, res) {
  if (!req.user) return needAuth(res);
  const b = input(req);
  const id = firstOf(b, ['id', 'ad_id', 'listing_id']);
  if (!id || !isUuid(String(id))) return fail(res, 'Некорректный id', { code: 422 });
  const { rows } = await pool.query('SELECT 1 FROM favorites WHERE user_id = $1 AND listing_id = $2', [req.user.id, id]);
  if (rows.length) {
    await pool.query('DELETE FROM favorites WHERE user_id = $1 AND listing_id = $2', [req.user.id, id]);
    return ok(res, { is_favorite: false, favorite: false, added: false });
  }
  await pool.query('INSERT INTO favorites (user_id, listing_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [req.user.id, id]);
  return ok(res, { is_favorite: true, favorite: true, added: true });
}
router.post('/profile/favorites/manage', asyncHandler(handleFavoritesManage));
router.get('/profile/favorites/manage', asyncHandler(handleFavoritesManage));

async function handleBalanceHistory(req, res) {
  if (!req.user) return needAuth(res);
  const { rows } = await pool.query(
    `SELECT id, amount, type, description, status, created_at
       FROM payment_transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`,
    [req.user.id]
  );
  const items = rows.map((t) => ({
    id: t.id, amount: Number(t.amount ?? 0), type: t.type || '', description: t.description || '',
    status: t.status || '', created_at: t.created_at, date: t.created_at,
  }));
  return okList(res, items, { extra: { history: items, balance: Number(req.user.balance ?? 0), user_balance: Number(req.user.balance ?? 0) } });
}
router.get('/profile/balance/history', asyncHandler(handleBalanceHistory));
router.post('/profile/balance/history', asyncHandler(handleBalanceHistory));

async function handleProfileOrders(req, res) {
  if (!req.user) return needAuth(res);
  // Безопасные сделки выключены → мобильный клиент получает пустой список,
  // а не исторические заказы удалённой подсистемы.
  if (!(await isSafeDealsEnabled())) {
    return okList(res, [], { extra: { orders: [], safe_deals_enabled: false } });
  }
  const { rows } = await pool.query(
    `SELECT * FROM orders WHERE buyer_id = $1 OR seller_id = $1 ORDER BY created_at DESC LIMIT 100`,
    [req.user.id]
  );
  const items = rows.map((o) => ({
    id: o.id, order_id: o.id, status: o.status, amount: Number(o.amount ?? o.price ?? o.total ?? 0),
    price: Number(o.price ?? o.amount ?? 0),
    listing_id: o.listing_id ?? null, created_at: o.created_at, date: o.created_at,
    order_type: o.order_type || 'physical', title: o.title || '',
    deposit_status: o.payment_status || 'pending',
    full_payment_status: o.payment_status || 'pending',
    secure_status: o.payment_status === 'held' ? 'secured' : 'unsecured',
    delivery_status: 'pending',
  }));
  return okList(res, items, { extra: { orders: items } });
}
router.get('/profile/orders', asyncHandler(handleProfileOrders));
router.post('/profile/orders', asyncHandler(handleProfileOrders));

async function handleProfileShops(req, res) {
  if (!req.user) return needAuth(res);
  const { rows } = await pool.query(
    `SELECT c.* FROM companies c WHERE c.user_id = $1 ORDER BY c.created_at DESC`,
    [req.user.id]
  );
  const items = rows.map(serializeShop);
  return okList(res, items, { extra: { shops: items } });
}
router.get('/profile/shops', asyncHandler(handleProfileShops));
router.post('/profile/shops', asyncHandler(handleProfileShops));

async function handleProfileSubscriptions(_req, res) {
  return okList(res, [], { extra: { subscriptions: [] } });
}
router.get('/profile/subscriptions', asyncHandler(handleProfileSubscriptions));
router.post('/profile/subscriptions', asyncHandler(handleProfileSubscriptions));

async function handleProfileTariffsAll(_req, res) {
  const { rows } = await pool.query(
    'SELECT * FROM paid_services WHERE is_active = true ORDER BY sort_order NULLS FIRST, price'
  );
  const items = rows.map((t) => ({
    id: t.id, tariff_id: t.id, service_id: t.id, name: t.name, title: t.name, slug: t.slug || t.code || '',
    description: t.description || '', price: Number(t.price ?? 0), currency: 'RUB',
    duration_days: t.duration_days ?? null, count_day: t.duration_days ?? null,
    color: t.color || '', target: t.target || '', type: t.type || '',
    available_unlimitedly: t.listing_limit == null,
    status_description: '',
    is_active: t.is_active !== false,
  }));
  return okList(res, items, { extra: { tariffs: items } });
}
router.get('/profile/tariffs/all', asyncHandler(handleProfileTariffsAll));
router.post('/profile/tariffs/all', asyncHandler(handleProfileTariffsAll));

async function handleTariffActivate(req, res) {
  if (!req.user) return needAuth(res);
  logLine('note', { event: 'tariff-activate', userId: req.user.id, body: safeBody(input(req)) });
  return ok(res, { activated: true });
}
router.post('/profile/tariff/activate', asyncHandler(handleTariffActivate));
router.post('/profile/tariff/delete', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return ok(res, { deleted: true });
}));
router.post('/profile/tariff/getBookingCalendar', asyncHandler(async (_req, res) => okList(res, [], { extra: { busy_dates: [] } })));
router.post('/profile/tariff/scheduler/items', asyncHandler(async (_req, res) => okList(res, [])));
router.post('/profile/tariff/scheduler/delete', asyncHandler(async (_req, res) => ok(res, { deleted: true })));
router.post('/profile/tariff/extra-statistics', asyncHandler(async (_req, res) => ok(res, {})));

async function handleVerification(req, res) {
  if (!req.user) return needAuth(res);
  return ok(res, {
    status: 'not_verified',
    verification_status: 'none',
    is_verified: !!(req.user.email_verified || req.user.phone_verified),
    profile_type_status: req.user.role === 'business' ? 'business' : 'user',
  });
}
router.get('/profile/verification', asyncHandler(handleVerification));
router.post('/profile/verification', asyncHandler(handleVerification));

router.post('/profile/add-verification', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  logLine('note', { event: 'add-verification', userId: req.user.id, body: safeBody(input(req)) });
  return ok(res, { submitted: true });
}));

router.post('/profile/fortune/add-bonus', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return ok(res, { added: false, bonus: 0, message: 'Бонус недоступен' });
}));
router.get('/profile/fortune/add-bonus', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return ok(res, { added: false, bonus: 0 });
}));

router.post('/profile/type/change', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  // Сотрудник не может самовольно понизить себя (или подменить роль).
  if (!['user', 'business'].includes(String(req.user.role))) {
    return fail(res, 'Смена типа профиля недоступна для этой роли', { code: 403 });
  }
  const b = input(req);
  const type = String(firstOf(b, ['type', 'profile_type'], 'user'));
  const role = type === 'business' ? 'business' : 'user';
  const { rowCount } = await pool.query('UPDATE profiles SET role = $1 WHERE id = $2', [role, req.user.id]);
  if (!rowCount) return fail(res, 'Профиль не найден', { code: 404 });
  return ok(res, { type, role, changed: true });
}));

router.post('/profile/search/delete', asyncHandler(async (_req, res) => ok(res, { deleted: true })));
router.post('/profile/subscription/delete', asyncHandler(async (_req, res) => ok(res, { deleted: true })));
router.post('/profile/edit/status_text', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return ok(res, { updated: true });
}));
router.get('/profile/users-blacklist', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return okList(res, [], { extra: { blacklist: [] } });
}));
router.post('/profile/delete-user-blacklist', asyncHandler(async (_req, res) => ok(res, { deleted: true })));

// Bank-card helpers (profile/card/*) — the product has no stored-card model;
// acknowledge writes and return empty reads so the settings screen works.
for (const p of ['/profile/card/add-card', '/profile/card/edit', '/profile/card/delete', '/profile/card/add-score', '/profile/card/delete-score', '/profile/card/default-score', '/profile/card/edit-pass']) {
  router.post(p, asyncHandler(async (req, res) => {
    if (!req.user) return needAuth(res);
    return ok(res, { saved: true });
  }));
  router.get(p, asyncHandler(async (req, res) => {
    if (!req.user) return needAuth(res);
    return ok(res, {});
  }));
}
router.get('/profile/card/data', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return ok(res, { cards: [], scores: [], no_score: true });
}));

// ---------------------------------------------------------------------------
// User card (public profile of another user)
// ---------------------------------------------------------------------------
async function handleUserCardData(req, res) {
  const b = input(req);
  const id = firstOf(b, ['id', 'user_id', 'card_id']);
  if (!id || !isUuid(String(id))) return fail(res, 'Некорректный id', { code: 422 });
  const { rows } = await pool.query(
    `SELECT id, name, role, avatar, business_name, business_logo, business_description, rating, created_at
       FROM profiles WHERE id = $1`,
    [id]
  );
  if (!rows.length) return fail(res, 'Профиль не найден', { code: 404 });
  const { rows: stats } = await pool.query(
    `SELECT
       (SELECT count(*)::int FROM listings WHERE user_id = $1 AND status IN ('active','boosted')) AS ads_count,
       (SELECT count(*)::int FROM reviews WHERE target_user_id = $1 AND status = 'visible') AS reviews_count,
       (SELECT count(*)::int FROM user_subscribers us WHERE us.creator_id = $1) AS subscribers_count,
       EXISTS (SELECT 1 FROM user_subscribers us
                WHERE us.creator_id = $1 AND us.subscriber_id = $2) AS subscribed`,
    [id, req.user?.id ?? null]
  );
  const user = { ...serializeProfile(rows[0]), ...stats[0] };
  return ok(res, user, { user, card: user });
}
router.get('/user/card/data', asyncHandler(handleUserCardData));
router.post('/user/card/data', asyncHandler(handleUserCardData));

async function handleUserCardAds(req, res) {
  const b = input(req);
  const id = firstOf(b, ['id', 'user_id', 'card_id']);
  if (!id || !isUuid(String(id))) return fail(res, 'Некорректный id', { code: 422 });
  const { rows } = await pool.query(
    `${LISTING_SELECT} WHERE l.user_id = $1 AND l.status IN ('active','boosted') ORDER BY l.created_at DESC LIMIT 100`,
    [id]
  );
  const items = rows.map(serializeListing);
  return okList(res, items, { extra: { ads: items } });
}
router.get('/user/card/ads', asyncHandler(handleUserCardAds));
router.post('/user/card/ads', asyncHandler(handleUserCardAds));

router.post('/user/card/subscribe', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  const b = input(req);
  const id = firstOf(b, ['id', 'user_id', 'card_id']);
  if (!id || !isUuid(String(id))) return fail(res, 'Некорректный id', { code: 422 });
  if (String(id) === req.user.id) return fail(res, 'Нельзя подписаться на себя', { code: 422 });
  const target = await pool.query('SELECT 1 FROM profiles WHERE id = $1', [id]);
  if (!target.rows.length) return fail(res, 'Профиль не найден', { code: 404 });
  const { rows } = await pool.query(
    'SELECT 1 FROM user_subscribers WHERE subscriber_id = $1 AND creator_id = $2',
    [req.user.id, id]
  );
  if (rows.length) {
    await pool.query(
      'DELETE FROM user_subscribers WHERE subscriber_id = $1 AND creator_id = $2',
      [req.user.id, id]
    );
    return ok(res, { subscribed: false });
  }
  await pool.query(
    'INSERT INTO user_subscribers (subscriber_id, creator_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [req.user.id, id]
  );
  return ok(res, { subscribed: true });
}));
router.post('/user/card/add-complaint', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  const b = input(req);
  const targetId = firstOf(b, ['user_id', 'id']);
  if (!targetId || !isUuid(String(targetId))) return fail(res, 'Некорректный id', { code: 422 });
  const reason = String(firstOf(b, ['reason', 'type'], 'other')).slice(0, MAX_COMPLAINT_REASON);
  const { rowCount } = await pool.query(
    `INSERT INTO complaints (reporter_id, target_type, target_user_id, reason)
     VALUES ($1, 'user', $2, $3)`,
    [req.user.id, targetId, reason]
  );
  if (!rowCount) return fail(res, 'Не удалось отправить жалобу', { code: 500 });
  return ok(res, { submitted: true });
}));
router.post('/user/card/add-blacklist', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return ok(res, { added: true });
}));

// ---------------------------------------------------------------------------
// Chat / conversations
// ---------------------------------------------------------------------------
function serializeConversation(c, userId) {
  const other = c.other_participant || null;
  return {
    id: c.id,
    dialogue_id: c.id,
    conversation_id: c.id,
    listing_id: c.listing_id ?? null,
    ad_id: c.listing_id ?? null,
    subject: c.subject || '',
    last_message: c.last_message ?? null,
    last_message_text: c.last_message ?? null,
    last_message_at: c.last_message_at ?? null,
    updated_at: c.last_message_at || c.created_at,
    unread_count: c.unread_count ?? 0,
    count_messages: c.unread_count ?? 0,
    other_user: other ? serializeProfile(other) : null,
    user: other ? serializeProfile(other) : null,
    whom_user: other ? serializeProfile(other) : null,
    listing: c.listing || null,
    ad: c.listing || null,
  };
}

async function decorateConversations(rows, userId) {
  if (!rows.length) return rows;
  const ids = rows.map((r) => r.id);
  const { rows: last } = await pool.query(
    `SELECT DISTINCT ON (conversation_id) conversation_id, body, created_at, sender_id
       FROM messages WHERE conversation_id = ANY($1::uuid[]) ORDER BY conversation_id, created_at DESC`,
    [ids]
  );
  const lastMap = new Map(last.map((m) => [m.conversation_id, m]));
  const { rows: unread } = await pool.query(
    `SELECT conversation_id, count(*)::int AS cnt FROM messages
      WHERE conversation_id = ANY($1::uuid[]) AND sender_id != $2 AND read_at IS NULL
      GROUP BY conversation_id`,
    [ids, userId]
  );
  const unreadMap = new Map(unread.map((u) => [u.conversation_id, u.cnt]));
  const otherIds = [...new Set(rows.map((c) => (c.buyer_id === userId ? c.seller_id : c.buyer_id)).filter(Boolean))];
  const profiles = new Map();
  if (otherIds.length) {
    const { rows: ps } = await pool.query('SELECT id, name, avatar, business_name, role FROM profiles WHERE id = ANY($1::uuid[])', [otherIds]);
    for (const p of ps) profiles.set(p.id, p);
  }
  for (const c of rows) {
    const otherId = c.buyer_id === userId ? c.seller_id : c.buyer_id;
    c.other_participant = profiles.get(otherId) || null;
    c.last_message = lastMap.get(c.id)?.body ?? null;
    c.last_message_at = lastMap.get(c.id)?.created_at ?? null;
    c.unread_count = unreadMap.get(c.id) ?? 0;
  }
  return rows;
}

async function handleChatDialogues(req, res) {
  if (!req.user) return needAuth(res);
  const { rows } = await pool.query(
    `SELECT * FROM conversations WHERE buyer_id = $1 OR seller_id = $1 ORDER BY created_at DESC LIMIT 200`,
    [req.user.id]
  );
  await decorateConversations(rows, req.user.id);
  const items = rows.map((c) => serializeConversation(c, req.user.id));
  return okList(res, items, { extra: { dialogues: items, conversations: items } });
}
router.get('/chat/dialogues', asyncHandler(handleChatDialogues));
router.post('/chat/dialogues', asyncHandler(handleChatDialogues));

async function handleChatDialogue(req, res) {
  if (!req.user) return needAuth(res);
  const b = input(req);
  const id = firstOf(b, ['id', 'dialogue_id', 'conversation_id']);
  if (!id || !isUuid(String(id))) return fail(res, 'Некорректный id', { code: 422 });
  const { rows } = await pool.query('SELECT * FROM conversations WHERE id = $1', [id]);
  const conv = rows[0];
  if (!conv) return fail(res, 'Диалог не найден', { code: 404 });
  if (conv.buyer_id !== req.user.id && conv.seller_id !== req.user.id && req.user.role !== 'admin') {
    return fail(res, 'Нет доступа', { code: 403 });
  }
  await decorateConversations([conv], req.user.id);
  const { rows: msgs } = await pool.query(
    `SELECT m.*, p.name AS sender_name, p.avatar AS sender_avatar
       FROM messages m LEFT JOIN profiles p ON p.id = m.sender_id
      WHERE m.conversation_id = $1 ORDER BY m.created_at ASC LIMIT 500`,
    [id]
  );
  const messages = msgs.map((m) => ({
    id: m.id, message_id: m.id, body: m.body, text: m.body, message: m.body,
    sender_id: m.sender_id, user_id: m.sender_id, from_user: m.sender_id, is_my: m.sender_id === req.user.id,
    sender_name: m.sender_name || '', created_at: m.created_at, date: m.created_at,
    read: !!m.read_at,
  }));
  const data = { ...serializeConversation(conv, req.user.id), messages, message_list: messages };
  return ok(res, data, { dialogue: data, messages, items: messages });
}
router.get('/chat/dialogue', asyncHandler(handleChatDialogue));
router.post('/chat/dialogue', asyncHandler(handleChatDialogue));

async function handleChatSend(req, res) {
  if (!req.user) return needAuth(res);
  const b = input(req);
  const convId = firstOf(b, ['dialogue_id', 'conversation_id', 'chat_id', 'id']);
  const text = String(firstOf(b, ['message', 'text', 'body', 'msg'], '')).trim();
  let conversationId = convId;
  if (!conversationId) {
    // Create a conversation from listing + recipient when the app sends those.
    const listingId = firstOf(b, ['listing_id', 'ad_id']);
    const toUser = firstOf(b, ['to_user_id', 'user_id', 'seller_id', 'whom_user_id']);
    if (listingId && toUser && isUuid(String(listingId)) && isUuid(String(toUser))) {
      if (String(toUser) === req.user.id) return fail(res, 'Нельзя писать самому себе', { code: 422 });
      // Проверяем, что объявление существует, опубликовано и получатель —
      // его продавец. Иначе compat-слой создавал диалоги с кем угодно.
      const { rows: sellers } = await pool.query(
        `SELECT user_id, company_id FROM listings WHERE id = $1 AND status IN ('active','boosted')`,
        [listingId]
      );
      const seller = sellers[0];
      if (!seller) return fail(res, 'Объявление не найдено', { code: 404 });
      let ownerId = seller.user_id;
      if (seller.company_id) {
        const c = (await pool.query('SELECT user_id FROM companies WHERE id = $1', [seller.company_id])).rows[0];
        if (c) ownerId = c.user_id;
      }
      if (String(ownerId) !== String(toUser)) {
        return fail(res, 'Получатель не является продавцом объявления', { code: 403 });
      }
      const { rows } = await pool.query(
        `INSERT INTO conversations (listing_id, buyer_id, seller_id, conversation_type)
         VALUES ($1, $2, $3, 'personal')
         ON CONFLICT (listing_id, buyer_id) DO UPDATE SET listing_id = EXCLUDED.listing_id
         RETURNING id`,
        [listingId, req.user.id, toUser]
      );
      conversationId = rows[0]?.id;
    }
  }
  if (!conversationId || !isUuid(String(conversationId))) return fail(res, 'Диалог не найден', { code: 404 });
  const { rows: convRows } = await pool.query('SELECT * FROM conversations WHERE id = $1', [conversationId]);
  const conv = convRows[0];
  if (!conv) return fail(res, 'Диалог не найден', { code: 404 });
  if (conv.buyer_id !== req.user.id && conv.seller_id !== req.user.id) return fail(res, 'Нет доступа', { code: 403 });
  if (!text) return fail(res, 'Сообщение пустое', { code: 422 });
  // M-17: ограничение длины как у основного API сообщений/шопсов.
  if (text.length > MAX_CHAT_TEXT) {
    return fail(res, `Сообщение слишком длинное (максимум ${MAX_CHAT_TEXT} символов)`, { code: 422 });
  }
  const { rows } = await pool.query(
    `INSERT INTO messages (conversation_id, sender_id, sender_type, body) VALUES ($1, $2, 'user', $3) RETURNING *`,
    [conversationId, req.user.id, text]
  );
  const m = rows[0];
  const message = {
    id: m.id, message_id: m.id, body: m.body, text: m.body, message: m.body,
    sender_id: m.sender_id, from_user: m.sender_id, is_my: true, created_at: m.created_at, date: m.created_at,
  };
  return ok(res, { message, dialogue_id: conversationId }, { message, items: [message] });
}
router.post('/chat/send', asyncHandler(handleChatSend));
router.get('/chat/send', asyncHandler(handleChatSend));

async function handleChatCountMessages(req, res) {
  if (!req.user) return ok(res, { count: 0 });
  const { rows } = await pool.query(
    `SELECT count(*)::int AS cnt FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
      WHERE (c.buyer_id = $1 OR c.seller_id = $1) AND m.sender_id != $1 AND m.read_at IS NULL`,
    [req.user.id]
  );
  const count = rows[0]?.cnt ?? 0;
  return ok(res, { count, unread_count: count }, { count });
}
router.get('/chat/count-messages', asyncHandler(handleChatCountMessages));
router.post('/chat/count-messages', asyncHandler(handleChatCountMessages));

router.post('/chat/delete-dialogue', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  const b = input(req);
  const id = firstOf(b, ['id', 'dialogue_id', 'conversation_id']);
  if (!id || !isUuid(String(id))) return fail(res, 'Некорректный id', { code: 422 });
  const { rows } = await pool.query(
    'SELECT id, is_support FROM conversations WHERE id = $1 AND (buyer_id = $2 OR seller_id = $2)',
    [id, req.user.id]
  );
  if (!rows.length) return fail(res, 'Диалог не найден', { code: 404 });
  // Обращения в поддержку нельзя физически удалять: это уничтожает
  // доказательства и историю для второй стороны и модераторов.
  if (rows[0].is_support) return fail(res, 'Переписку с поддержкой удалить нельзя', { code: 403 });
  await pool.query('DELETE FROM conversations WHERE id = $1', [id]);
  return ok(res, { deleted: true });
}));
router.post('/chat/delete-message', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  const b = input(req);
  const id = firstOf(b, ['id', 'message_id']);
  if (!id || !isUuid(String(id))) return fail(res, 'Некорректный id', { code: 422 });
  const { rowCount } = await pool.query('DELETE FROM messages WHERE id = $1 AND sender_id = $2', [id, req.user.id]);
  if (!rowCount) return fail(res, 'Сообщение не найдено', { code: 404 });
  return ok(res, { deleted: true });
}));
router.post('/chat/clear-dialogues', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  // H-10: ошибка БД больше не маскируется под успех.
  const { rowCount } = await pool.query(
    'DELETE FROM conversations WHERE (buyer_id = $1 OR seller_id = $1) AND is_support = false',
    [req.user.id]
  );
  return ok(res, { cleared: true, deleted: rowCount });
}));
router.post('/chat/update-dialogue', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return ok(res, { updated: true });
}));
router.post('/chat/disable-notifications', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return ok(res, { disabled: true });
}));
router.post('/chat/send-request-review', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return ok(res, { sent: true });
}));

// ---------------------------------------------------------------------------
// Shops (companies)
// ---------------------------------------------------------------------------
async function handleShopsAll(req, res) {
  const b = input(req);
  const params = ['active'];
  let where = 'c.is_active = true AND c.status = $1';
  const q = firstOf(b, ['search', 'query', 'q']);
  if (q) { params.push(`%${q}%`); where += ` AND (c.name ILIKE $${params.length} OR c.description ILIKE $${params.length})`; }
  const limit = Math.min(Math.max(asInt(firstOf(b, ['limit', 'per_page']), 50), 1), 200);
  const page = Math.max(asInt(firstOf(b, ['page']), 1), 1);
  const offset = (page - 1) * limit;
  const { rows } = await pool.query(
    `SELECT c.* FROM companies c WHERE ${where} ORDER BY c.rating DESC, c.created_at DESC LIMIT ${params.length + 1} OFFSET ${params.length + 2}`,
    [...params, limit, offset]
  );
  const items = rows.map(serializeShop);
  return okList(res, items, { extra: { shops: items } });
}
router.get('/shops/all', asyncHandler(handleShopsAll));
router.post('/shops/all', asyncHandler(handleShopsAll));

async function handleShopCard(req, res) {
  const b = input(req);
  const id = firstOf(b, ['id', 'shop_id', 'company_id']);
  if (!id) return fail(res, 'Некорректный id', { code: 422 });
  // Публичная карточка магазина: неодобренные компании не должны светится
  // через UniBoard, даже если у них выставлен is_active=true.
  const { rows } = await pool.query(
    isUuid(String(id))
      ? 'SELECT * FROM companies WHERE id = $1 AND is_active = true AND status = $2'
      : 'SELECT * FROM companies WHERE slug = $1 AND is_active = true AND status = $2',
    [id, 'active']
  );
  if (!rows.length) return fail(res, 'Магазин не найден', { code: 404 });
  const shop = serializeShop(rows[0]);
  return ok(res, shop, { shop, company: shop });
}
router.get('/shop/card', asyncHandler(handleShopCard));
router.post('/shop/card', asyncHandler(handleShopCard));

router.post('/shop/create', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  const b = input(req);
  const name = String(firstOf(b, ['name', 'title'], '')).trim();
  if (!name) return fail(res, 'Укажите название магазина', { code: 422 });
  const slug = `${name.toLowerCase().replace(/[^a-z0-9а-я]+/gi, '-').replace(/^-|-$/g, '')}-${Date.now().toString(36)}`;
  const { rows } = await pool.query(
    // UniBoard — обычный клиент, а не привилегированный модератор: новые
    // магазины уходят в общую очередь модерации, как и через /api/companies.
    `INSERT INTO companies (user_id, name, slug, description, phone, email, website, address, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending') RETURNING *`,
    [req.user.id, name, slug, String(firstOf(b, ['description'], '')), String(firstOf(b, ['phone'], '')), String(firstOf(b, ['email'], '')), String(firstOf(b, ['website'], '')), String(firstOf(b, ['address'], ''))]
  );
  const shop = serializeShop(rows[0]);
  return ok(res, shop, { shop });
}));

async function handleShopEdit(req, res) {
  if (!req.user) return needAuth(res);
  const b = input(req);
  const id = firstOf(b, ['id', 'shop_id', 'company_id']);
  if (!id || !isUuid(String(id))) return fail(res, 'Некорректный id', { code: 422 });
  const { rows: own } = await pool.query('SELECT * FROM companies WHERE id = $1', [id]);
  if (!own.length) return fail(res, 'Магазин не найден', { code: 404 });
  if (own[0].user_id !== req.user.id && req.user.role !== 'admin') return fail(res, 'Нет прав', { code: 403 });
  const fields = { name: 'name', title: 'name', description: 'description', phone: 'phone', email: 'email', website: 'website', address: 'address' };
  const sets = []; const params = [id];
  for (const [key, col] of Object.entries(fields)) {
    if (b[key] !== undefined) { params.push(String(b[key])); sets.push(`${col} = $${params.length}`); }
  }
  if (!sets.length) return ok(res, serializeShop(own[0]), { shop: serializeShop(own[0]) });
  const { rows } = await pool.query(`UPDATE companies SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, params);
  const shop = serializeShop(rows[0]);
  return ok(res, shop, { shop });
}
router.post('/shop/edit', asyncHandler(handleShopEdit));
router.get('/shop/edit', asyncHandler(handleShopEdit));

router.post('/shop/load', asyncHandler(async (_req, res) => okList(res, [])));
router.get('/shop/load', asyncHandler(async (_req, res) => okList(res, [])));
router.post('/shop/search/items', asyncHandler(handleShopsAll));
router.get('/shop/search/items', asyncHandler(handleShopsAll));

router.post('/shop/card/subscribe', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  const b = input(req);
  const id = firstOf(b, ['id', 'shop_id', 'company_id']);
  if (!id || !isUuid(String(id))) return fail(res, 'Некорректный id', { code: 422 });
  const { rows } = await pool.query('SELECT 1 FROM company_subscribers WHERE user_id = $1 AND company_id = $2', [req.user.id, id]);
  if (rows.length) {
    await pool.query('DELETE FROM company_subscribers WHERE user_id = $1 AND company_id = $2', [req.user.id, id]);
    return ok(res, { subscribed: false });
  }
  await pool.query('INSERT INTO company_subscribers (user_id, company_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [req.user.id, id]);
  return ok(res, { subscribed: true });
}));

// The UniBoard app models each shop as having editable "pages"/"banners".
// okiok has no such concept; acknowledge so the editor does not error.
for (const p of ['/shop/add-page', '/shop/edit-page', '/shop/delete-page', '/shop/delete-banner', '/shop/delete']) {
  router.post(p, asyncHandler(async (req, res) => {
    if (!req.user) return needAuth(res);
    return ok(res, { saved: true });
  }));
  router.get(p, asyncHandler(async (req, res) => {
    if (!req.user) return needAuth(res);
    return ok(res, {});
  }));
}

// ---------------------------------------------------------------------------
// Stories / shops feed
// ---------------------------------------------------------------------------
async function handleStoriesUserAll(req, res) {
  const b = input(req);
  const userId = firstOf(b, ['user_id', 'id']);
  const params = [];
  let where = 's.is_active = true AND s.expires_at > now()';
  if (userId && isUuid(String(userId))) { params.push(String(userId)); where += ` AND s.user_id = $${params.length}`; }
  const { rows } = await pool.query(
    `SELECT s.*, p.name AS user_name, p.avatar AS user_avatar
       FROM user_stories s LEFT JOIN profiles p ON p.id = s.user_id
      WHERE ${where} ORDER BY s.created_at DESC LIMIT 100`,
    params
  );
  const items = rows.map((s) => ({
    id: s.id, story_id: s.id, user_id: s.user_id, media_url: s.media_url, media_type: s.media_type,
    caption: s.caption || '', cover_image: s.cover_image || '', story_image: s.media_url, views: s.views ?? 0,
    created_at: s.created_at, user: { id: s.user_id, name: s.user_name || '', avatar: s.user_avatar || '' },
  }));
  return okList(res, items, { extra: { stories: items } });
}
router.get('/stories/user/all', asyncHandler(handleStoriesUserAll));
router.post('/stories/user/all', asyncHandler(handleStoriesUserAll));

async function handleStoriesUsersAll(req, res) {
  const b = input(req);
  const limit = Math.min(Math.max(asInt(firstOf(b, ['limit', 'per_page']), 30), 1), 100);
  const { rows } = await pool.query(
    `SELECT s.*, p.name AS user_name, p.avatar AS user_avatar
       FROM user_stories s LEFT JOIN profiles p ON p.id = s.user_id
      WHERE s.is_active = true AND s.expires_at > now()
      ORDER BY s.created_at DESC LIMIT $1`,
    [limit]
  );
  const items = rows.map((s) => ({
    id: s.id, story_id: s.id, user_id: s.user_id, media_url: s.media_url, media_type: s.media_type,
    caption: s.caption || '', cover_image: s.cover_image || '', story_image: s.media_url, views: s.views ?? 0, created_at: s.created_at,
    user: { id: s.user_id, name: s.user_name || '', avatar: s.user_avatar || '' },
  }));
  return okList(res, items, { extra: { stories: items } });
}
router.get('/stories/users/all', asyncHandler(handleStoriesUsersAll));
router.post('/stories/users/all', asyncHandler(handleStoriesUsersAll));

async function handleStoriesUpload(req, res) {
  if (!req.user) return needAuth(res);
  const b = input(req);
  const mediaUrl = firstOf(b, ['media_url', 'url', 'file', 'image']);
  if (!mediaUrl) return fail(res, 'media_url обязателен', { code: 422 });
  const mediaType = String(firstOf(b, ['media_type', 'type'], 'image'));
  // Тот же контракт, что и у основного /api/stories/users: шопс — только
  // видео. Иначе через мобильный клиент в ленту попадали бы картинки,
  // HTML-страницы и аудио в обход проверки.
  const mediaCheck = validateStoryMedia({ media_type: mediaType, media_url: String(mediaUrl) });
  if (!mediaCheck.ok) return fail(res, mediaCheck.error, { code: 400 });
  const caption = String(firstOf(b, ['caption', 'text'], '')).slice(0, MAX_REVIEW_TEXT);

  // H-03: полностью переиспользуем бизнес-логику основного /api/stories/users:
  // chargeForStory() берёт FOR UPDATE, сбрасывает месячный счётчик и списывает
  // 100 ₽ после 3 бесплатных публикаций. Срок задаёт сервер (14 дней, константа
  // импортирована из stories.js) — клиент не может его продлить бесплатно.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const payment = await chargeForStory(req.user.id, client);
    const { rows } = await client.query(
      `INSERT INTO user_stories (user_id, media_url, media_type, caption, expires_at)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [
        req.user.id,
        String(mediaUrl),
        'video',
        caption,
        new Date(Date.now() + USER_SHOP_TTL_MS),
      ]
    );
    await client.query('COMMIT');
    const s = rows[0];
    return ok(
      res,
      { id: s.id, story_id: s.id, media_url: s.media_url, media_type: s.media_type, created_at: s.created_at },
      { story: s, charged: payment.charged, free_remaining: payment.free_remaining }
    );
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* сохраняем исходную ошибку */
    }
    // Ошибки бизнес-логики (недостаточно средств) — в compat-конверте.
    if (err?.status === 400) return fail(res, err.message, { code: 400 });
    throw err;
  } finally {
    client.release();
  }
}
router.post('/stories/upload', asyncHandler(handleStoriesUpload));
router.post('/stories/uploadr', asyncHandler(handleStoriesUpload));

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------

// H-04/H-05: server/routes/reviews.js — единственный источник этих правил, но
// он не экспортирует хелперы и входит в зону других владельцев, поэтому здесь
// воспроизведены ТЕ ЖЕ проверки (не бизнес-логика «на авось»). Если reviews.js
// начнёт экспортировать hasInteraction/canRespondCompany — заменить вызовы.
const REVIEW_TARGETS = Object.freeze({
  user: { table: 'profiles', col: 'target_user_id' },
  company: { table: 'companies', col: 'company_id' },
  listing: { table: 'listings', col: 'listing_id' },
});

function normalizeReviewTarget(raw) {
  const v = String(raw || '').toLowerCase();
  if (v === 'shop') return 'company';
  if (v === 'ad') return 'listing';
  return REVIEW_TARGETS[v] ? v : 'user';
}

async function compatHasInteraction(targetType, targetOwnerId, targetId, userId, isAdmin) {
  if (isAdmin) return true;
  if (targetType === 'company') {
    const { rows } = await pool.query(
      `SELECT 1
        FROM orders o
        WHERE o.status = 'completed'
          AND o.buyer_id = $1
          AND o.listing_id IN (SELECT id FROM listings WHERE company_id = $2)
          AND o.seller_id IN (
            SELECT cm.user_id FROM company_members cm WHERE cm.company_id = $2
            UNION
            SELECT user_id FROM companies WHERE id = $2
          )
        UNION
        SELECT 1
        FROM conversations cv
        WHERE cv.buyer_id = $1
          AND cv.listing_id IN (SELECT id FROM listings WHERE company_id = $2)
          AND cv.seller_id IN (
            SELECT cm.user_id FROM company_members cm WHERE cm.company_id = $2
            UNION
            SELECT user_id FROM companies WHERE id = $2
          )
          AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = cv.id)
        LIMIT 1`,
      [userId, targetId]
    );
    return rows.length > 0;
  }
  if (targetType === 'listing') {
    const { rows } = await pool.query(
      `SELECT 1 FROM orders o
         WHERE o.status = 'completed' AND o.listing_id = $2
           AND ((o.buyer_id = $1 AND o.seller_id = $3) OR (o.buyer_id = $3 AND o.seller_id = $1))
        UNION
        SELECT 1 FROM conversations cv
         WHERE cv.listing_id = $2
           AND ((cv.buyer_id = $1 AND cv.seller_id = $3) OR (cv.buyer_id = $3 AND cv.seller_id = $1))
           AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = cv.id)
        LIMIT 1`,
      [userId, targetId, targetOwnerId]
    );
    return rows.length > 0;
  }
  const { rows } = await pool.query(
    `SELECT 1 FROM orders o
      WHERE o.status = 'completed' AND o.listing_id IS NOT NULL
        AND ((o.buyer_id = $1 AND o.seller_id = $2) OR (o.buyer_id = $2 AND o.seller_id = $1))
      UNION
      SELECT 1 FROM conversations cv
      WHERE cv.listing_id IS NOT NULL
        AND ((cv.buyer_id = $1 AND cv.seller_id = $2) OR (cv.buyer_id = $2 AND cv.seller_id = $1))
        AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = cv.id)
      LIMIT 1`,
    [userId, targetOwnerId]
  );
  return rows.length > 0;
}

async function compatCanRespondCompany(companyId, userId, isAdmin) {
  if (isAdmin) return true;
  const { rows } = await pool.query(
    `SELECT 1 FROM companies c
      WHERE c.id = $1
        AND (c.user_id = $2 OR EXISTS (
          SELECT 1 FROM company_members cm
           WHERE cm.company_id = c.id AND cm.user_id = $2
             AND (cm.role = 'owner' OR (cm.role = 'moderator' AND cm.can_respond_reviews = true))
        ))`,
    [companyId, userId]
  );
  return rows.length > 0;
}

async function handleReviewData(req, res) {
  const b = input(req);
  const targetType = String(firstOf(b, ['target_type', 'type'], 'user'));
  const targetId = firstOf(b, ['target_id', 'id', 'user_id', 'listing_id', 'shop_id']);
  const params = [];
  let where = "r.status = 'visible'";
  if (targetId && isUuid(String(targetId))) {
    params.push(String(targetId));
    const col = targetType === 'company' || targetType === 'shop' ? 'company_id' : targetType === 'listing' || targetType === 'ad' ? 'listing_id' : 'target_user_id';
    where += ` AND r.${col} = $${params.length}`;
  } else if (req.user) {
    params.push(req.user.id);
    where += ` AND r.target_user_id = $${params.length}`;
  }
  const { rows } = await pool.query(
    `SELECT r.*, p.name AS reviewer_name, p.avatar AS reviewer_avatar
       FROM reviews r LEFT JOIN profiles p ON p.id = r.reviewer_id
      WHERE ${where} ORDER BY r.created_at DESC LIMIT 200`,
    params
  );
  const items = rows.map((r) => ({
    id: r.id, review_id: r.id, rating: r.rating, score: r.rating, text: r.comment || '', comment: r.comment || '',
    title: r.title || '', response: r.response || '', created_at: r.created_at, date: r.created_at,
    reviewer_id: r.reviewer_id, user: { id: r.reviewer_id, name: r.reviewer_name || '', avatar: r.reviewer_avatar || '' },
  }));
  return okList(res, items, { extra: { reviews: items } });
}
router.get('/review/data', asyncHandler(handleReviewData));
router.post('/review/data', asyncHandler(handleReviewData));

async function handleReviewCreate(req, res) {
  if (!req.user) return needAuth(res);
  const b = input(req);
  const targetType = normalizeReviewTarget(firstOf(b, ['target_type', 'type'], 'user'));
  const target = REVIEW_TARGETS[targetType];
  const targetId = firstOf(b, ['target_id', 'id', 'user_id', 'listing_id', 'shop_id']);
  const rating = asInt(firstOf(b, ['rating', 'score', 'mark']), 5);
  const comment = String(firstOf(b, ['comment', 'text', 'message'], '')).trim();
  const title = String(firstOf(b, ['title'], '')).trim();
  if (!targetId || !isUuid(String(targetId))) return fail(res, 'Некорректный id', { code: 422 });
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
    return fail(res, 'Оценка должна быть от 1 до 5', { code: 422 });
  }
  // M-17: ограничиваем длину пользовательского текста.
  if (comment.length > MAX_REVIEW_TEXT || title.length > MAX_REVIEW_TITLE) {
    return fail(res, 'Слишком длинный текст отзыва', { code: 422 });
  }

  // Проверки доменной логики, которые были только в /api/reviews.
  const targetSelect = targetType === 'user'
    ? 'SELECT id FROM profiles WHERE id = $1'
    : `SELECT id, user_id FROM ${target.table} WHERE id = $1`;
  const targetRow = (await pool.query(targetSelect, [targetId])).rows[0];
  if (!targetRow) return fail(res, 'Цель отзыва не найдена', { code: 404 });
  const targetOwnerId = targetType === 'user' ? targetId : targetRow.user_id;
  if (targetType === 'user' && String(targetId) === req.user.id) {
    return fail(res, 'Нельзя оставить отзыв о себе', { code: 422 });
  }
  if (targetType === 'listing' && String(targetOwnerId) === req.user.id) {
    return fail(res, 'Нельзя оставить отзыв о своём объявлении', { code: 422 });
  }

  // H-04: право на отзыв требует реального взаимодействия (покупка/диалог
  // с сообщениями), как и в основном /api/reviews.
  const hasInter = await compatHasInteraction(
    targetType,
    targetOwnerId,
    targetId,
    req.user.id,
    req.user.role === 'admin'
  );
  if (!hasInter) {
    return fail(res, 'Нужно взаимодействие (покупка или диалог) для отзыва', { code: 403 });
  }

  // H-04: дубль проверяем и вставляем в одной транзакции с блокировкой строки
  // цели. Generated-колонки target_type/target_id заполняются через нужный
  // конкретный столбец — так работает UNIQUE (reviewer_id, target_type, target_id).
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT id FROM ${target.table} WHERE id = $1 FOR UPDATE`, [targetId]);
    // Проверяем по конкретному внешнему ключу: сгенерированные target_type/
    // target_id из миграции 077 могут отсутствовать на старом деплое,
    // а уникальный индекс в любом случае добьёт дубль ошибкой 23505.
    const dup = await client.query(
      `SELECT id FROM reviews WHERE reviewer_id = $1 AND ${target.col} = $2`,
      [req.user.id, targetId]
    );
    if (dup.rowCount) {
      await client.query('ROLLBACK');
      return fail(res, 'Вы уже оставили отзыв по этому объекту', { code: 409 });
    }
    const inserted = await client.query(
      `INSERT INTO reviews (reviewer_id, ${target.col}, title, rating, comment)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [req.user.id, targetId, title, rating, comment]
    );
    await client.query('COMMIT');
    const review = inserted.rows[0];
    return ok(res, { id: review.id, review_id: review.id }, { review });
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* сохраняем исходную ошибку */
    }
    if (err?.code === '23505') {
      return fail(res, 'Вы уже оставили отзыв по этому объекту', { code: 409 });
    }
    throw err;
  } finally {
    client.release();
  }
}
router.post('/review/create', asyncHandler(handleReviewCreate));
router.get('/review/create', asyncHandler(handleReviewCreate));

router.post('/review/delete', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  const b = input(req);
  const id = firstOf(b, ['id', 'review_id']);
  if (!id || !isUuid(String(id))) return fail(res, 'Некорректный id', { code: 422 });
  const { rowCount } = await pool.query(
    "UPDATE reviews SET status = 'deleted' WHERE id = $1 AND (reviewer_id = $2 OR $3 = 'admin')",
    [id, req.user.id, req.user.role]
  );
  if (!rowCount) return fail(res, 'Отзыв не найден', { code: 404 });
  return ok(res, { deleted: true });
}));
router.post('/review/add-answer', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  const b = input(req);
  const id = firstOf(b, ['id', 'review_id']);
  const response = String(firstOf(b, ['response', 'answer', 'text', 'comment'], '')).trim();
  if (!id || !isUuid(String(id))) return fail(res, 'Некорректный id', { code: 422 });
  if (!response) return fail(res, 'Ответ не может быть пустым', { code: 422 });
  if (response.length > MAX_REVIEW_TEXT) {
    return fail(res, 'Ответ слишком длинный', { code: 422 });
  }
  const review = (await pool.query('SELECT * FROM reviews WHERE id = $1', [id])).rows[0];
  if (!review) return fail(res, 'Отзыв не найден', { code: 404 });
  if (!review.company_id) return fail(res, 'Отзыв не привязан к компании', { code: 422 });
  // H-05: отвечать может только владелец/модератор компании с правом ответа.
  if (!(await compatCanRespondCompany(review.company_id, req.user.id, req.user.role === 'admin'))) {
    return fail(res, 'Нет прав отвечать на отзывы этой компании', { code: 403 });
  }
  const { rowCount } = await pool.query(
    'UPDATE reviews SET response = $1, responded_at = now(), responded_by = $2 WHERE id = $3',
    [response, req.user.id, id]
  );
  if (!rowCount) return fail(res, 'Не удалось сохранить ответ', { code: 500 });
  return ok(res, { answered: true });
}));
router.post('/review/search-items', asyncHandler(handleReviewData));
router.get('/review/search-items', asyncHandler(handleReviewData));

// ---------------------------------------------------------------------------
// Transactions / payments
// ---------------------------------------------------------------------------
// M-09: compat-заглушка больше не создаёт «виртуальный» платёж. Платежи идут
// только через основной API, чтобы не было рассинхрона с payment_transactions.
router.post('/transaction/init/payment', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return fail(
    res,
    'Инициация платежей через compat API отключена. Используйте POST /api/payments/topup',
    { code: 410, httpStatus: 410, extra: { replacement: '/api/payments/topup' } }
  );
}));
router.post('/transaction/status/payment', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return fail(
    res,
    'Статус платежей через compat API отключён. Используйте GET /api/payments/transactions',
    { code: 410, httpStatus: 410, extra: { replacement: '/api/payments/transactions' } }
  );
}));

// ---------------------------------------------------------------------------
// Booking / deal / delivery / referral (products not present in okiok)
// ---------------------------------------------------------------------------
router.post('/booking/create-order', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return ok(res, { created: false, order_id: null, message: 'Бронирование недоступно' });
}));
router.post('/deal/order', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return ok(res, { order_id: null, status: 'unavailable' });
}));
router.post('/deal/cancel-order', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return ok(res, { cancelled: true });
}));
router.post('/delivery/search-points', asyncHandler(async (_req, res) => okList(res, [], { extra: { points: [] } })));
router.get('/delivery/search-points', asyncHandler(async (_req, res) => okList(res, [], { extra: { points: [] } })));
router.post('/profile/add-delivery-point', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return ok(res, { added: true });
}));
router.post('/referral/data', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return ok(res, { referral_code: '', referral_link: '', partner_link: '', invited_count: 0, bonus: 0, referrals: [] });
}));
router.get('/referral/data', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  return ok(res, { referral_code: '', referral_link: '', partner_link: '', invited_count: 0, bonus: 0, referrals: [] });
}));

// ---------------------------------------------------------------------------
// Ads management (ads/searchAds, ad/card/*, ad/create/*)
// ---------------------------------------------------------------------------
async function handleAdsSearch(req, res) {
  // The app's "my ads search" behaves like a filtered list.
  return adsEnvelope(req, res, await searchAds(req));
}
router.get('/ads/searchAds', asyncHandler(handleAdsSearch));
router.post('/ads/searchAds', asyncHandler(handleAdsSearch));

async function handleAdCard(req, res) {
  const b = input(req);
  const id = firstOf(b, ['id', 'ad_id', 'listing_id']);
  if (!id) return fail(res, 'Некорректный id', { code: 422 });
  // Непубличные объявления (черновик, pending, blocked) видят только владелец
  // и админ. Раньше compat-слой отдавал их всем по id или slug.
  const { rows } = await pool.query(
    `${LISTING_SELECT} WHERE ${isUuid(String(id)) ? 'l.id' : 'l.slug'} = $1
       AND (l.status IN ('active','boosted') OR l.user_id = $2 OR $3::boolean)
       AND (l.company_id IS NULL OR EXISTS (
         SELECT 1 FROM companies c2
          WHERE c2.id = l.company_id AND c2.is_active = true AND c2.status = 'active'
       ))`,
    [id, req.user?.id ?? null, req.user?.role === 'admin']
  );
  if (!rows.length) return fail(res, 'Объявление не найдено', { code: 404 });
  await attachFavorites(rows, req.user?.id);
  // M-08: дедупликация просмотров по IP — та же схема, что в
  // POST /api/listings/:id/views (таблица listing_views с UNIQUE).
  const viewerIp = req.ip || req.socket?.remoteAddress || null;
  let isNewView = false;
  const isPublic = ['active', 'boosted'].includes(String(rows[0].status));
  if (viewerIp && isPublic) {
    const inserted = await pool.query(
      `INSERT INTO listing_views (listing_id, viewer_ip)
       SELECT $1::uuid, $2::inet
        WHERE EXISTS (SELECT 1 FROM listings WHERE id = $1::uuid)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [rows[0].id, viewerIp]
    );
    isNewView = inserted.rowCount > 0;
  }
  if (isNewView) {
    await pool.query('SELECT increment_listing_views($1)', [rows[0].id]);
  }
  const ad = serializeListing(rows[0]);
  return ok(res, ad, { ad, listing: ad, views_counted: isNewView });
}
router.get('/ad/card', asyncHandler(handleAdCard));
router.post('/ad/card', asyncHandler(handleAdCard));
router.get('/ad/card/data', asyncHandler(handleAdCard));
router.post('/ad/card/data', asyncHandler(handleAdCard));
router.get('/ad/card/services-tariffs-all', asyncHandler(handleProfileTariffsAll));
router.post('/ad/card/services-tariffs-all', asyncHandler(handleProfileTariffsAll));
router.get('/ad/create/services-tariffs-all', asyncHandler(handleProfileTariffsAll));
router.post('/ad/create/services-tariffs-all', asyncHandler(handleProfileTariffsAll));
router.post('/ad/card/add-complaint', asyncHandler(async (req, res) => {
  if (!req.user) return needAuth(res);
  const b = input(req);
  const listingId = firstOf(b, ['id', 'ad_id', 'listing_id']);
  if (!listingId || !isUuid(String(listingId))) return fail(res, 'Некорректный id', { code: 422 });
  const reason = String(firstOf(b, ['reason', 'type'], 'other')).slice(0, MAX_COMPLAINT_REASON);
  const { rowCount } = await pool.query(
    `INSERT INTO complaints (reporter_id, target_type, target_listing_id, reason)
     VALUES ($1, 'listing', $2, $3)`,
    [req.user.id, listingId, reason]
  );
  if (!rowCount) return fail(res, 'Не удалось отправить жалобу', { code: 500 });
  return ok(res, { submitted: true });
}));

// ---------------------------------------------------------------------------
// Error report
// ---------------------------------------------------------------------------
router.post('/error-report', asyncHandler(async (req, res) => {
  logLine('error-report', { body: safeBody(req.body) });
  return ok(res, { reported: true });
}));
router.get('/error-report', asyncHandler(async (_req, res) => ok(res, { reported: true })));

// ---------------------------------------------------------------------------
// Debug: inspect captured traffic. This router is mounted BOTH at /api and at
// /uniboard-app/api, i.e. on the public site, so in production the endpoints
// are removed completely. In dev they require a real session AND admin role.
// compatAuth is deliberately NOT used here: it never rejects anonymous users.
// ---------------------------------------------------------------------------
if (process.env.NODE_ENV !== 'production') {
  router.get('/__uniboard/logs', authMiddleware, adminOnly, (req, res) => {
    const limit = Math.min(Math.max(asInt(req.query.limit, 200), 1), RING_MAX);
    return res.json({ count: ring.length, logs: ring.slice(-limit) });
  });
  router.delete('/__uniboard/logs', authMiddleware, adminOnly, (_req, res) => {
    ring.length = 0;
    return res.json({ cleared: true });
  });
}

// ---------------------------------------------------------------------------
// Catch-all for UniBoard route families we have not implemented yet.
//
// Returning a well-formed empty success keeps the UI alive (it shows an empty
// state instead of crashing on a parse error) and the log records exactly which
// path/body the app sent, so the mapping can be filled in from real traffic.
// Non-UniBoard paths fall through to okiok's notFoundApi untouched.
// ---------------------------------------------------------------------------
const UNIBOARD_FAMILIES = new Set([
  'settings', 'auth', 'registration', 'recovery', 'verify', 'link',
  'catalog', 'filters', 'geo', 'profile', 'user', 'chat', 'shop', 'shops',
  'stories', 'review', 'transaction', 'booking', 'deal', 'delivery',
  'referral', 'ads', 'ad', 'error-report',
]);

router.all('*', (req, res, next) => {
  const seg = (req.path.split('/').filter(Boolean)[0] || '').toLowerCase();
  if (!UNIBOARD_FAMILIES.has(seg)) return next();
  logLine('stub', { method: req.method, path: req.originalUrl, body: safeBody(req.body), note: 'no handler' });
  return ok(res, {}, { note: 'stub', endpoint: req.path });
});

// H-10/H-11: ошибки compat-хендлеров больше не превращаются в тихий success.
// Детали пишем только в серверный лог, клиенту — общий 500 в его конверте.
router.use((err, _req, res, _next) => {
  logLine('error', {
    message: String(err?.message || err).slice(0, 300),
    code: err?.code || null,
  });
  if (res.headersSent) return _next(err);
  return fail(res, 'Внутренняя ошибка сервера', { code: 500, httpStatus: 500 });
});

export default router;
