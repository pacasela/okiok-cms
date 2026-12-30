import dns from 'node:dns';
dns.setDefaultResultOrder('ipv4first');
import { randomUUID } from 'node:crypto';
import './env.js';
import { createServer } from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import cookieParser from 'cookie-parser';
import initWebSocket from './ws.js';
import pool from './db.js';
import { resolveMeta, applyMeta, createTemplateReader } from './html-meta.js';
import { syncAutoSeoLandings, autoLandingDefinitions } from './seoLandingsAuto.js';
import { pingIndexNow } from './seoIndexNow.js';
import { startExpiryTimer, expireNow } from './expiryTimer.js';
import { startProfileDeletionTimer, processPendingDeletions } from './profileDeletion.js';
import { registerCronJob } from './cronRegistry.js';

import { errorHandler, notFoundApi, uploadDir } from './middleware.js';

import authRoutes from './routes/auth.js';
import categoriesRoutes from './routes/categories.js';
import forumRoutes from './routes/forum.js';
import teamRoutes from './routes/team.js';
import settingsRoutes from './routes/settings.js';
import promotionsRoutes from './routes/promotions.js';
import listingsRoutes from './routes/listings.js';
import draftsRoutes from './routes/drafts.js';
import listingMediaRoutes from './routes/listingMedia.js';
import classificationRoutes from './routes/classification.js';
import profilesRoutes from './routes/profiles.js';
import favoritesRoutes from './routes/favorites.js';
import savedSearchesRoutes from './routes/savedSearches.js';
import aiRoutes from './routes/ai.js';
import seoLandingsRoutes from './routes/seoLandings.js';
import chatsRoutes from './routes/chats.js';
import notificationsRoutes from './routes/notifications.js';
import uniboardRoutes from './routes/uniboard.js';
import companiesRoutes from './routes/companies.js';
import { storiesRouter, companyStoriesRouter } from './routes/stories.js';
import postsRouter from './routes/posts.js';
import adminRoutes from './routes/admin.js';
import uploadRoutes from './routes/upload.js';
import parserRoutes from './routes/parser.js';
import geographyRoutes from './routes/geography.js';
import paymentsRoutes from './routes/payments.js';
import complaintsRoutes from './routes/complaints.js';
import broadcastRoutes from './routes/broadcasts.js';
import maxRoutes from './routes/max.js';
import reviewsRoutes from './routes/reviews.js';
import paidServicesRoutes, { paidServicesAdminRoutes } from './routes/paidServices.js';
import promosRoutes from './routes/promos.js';
import userServicesRoutes from './routes/userServices.js';
import operatorRoutes from './routes/operator.js';
import supportRoutes from './routes/support.js';
import adminRequestsRoutes from './routes/adminRequests.js';
import seoRoutes from './routes/seo.js';
import pushRoutes from './routes/push.js';
import exportRoutes from './routes/export.js';
import quickMessagesRoutes from './routes/quickMessages.js';
import templatesRoutes from './routes/templates.js';
import updatesRoutes, { APP_VERSION } from './routes/updates.js';
import { auth as authMiddleware, adminOnly, asyncHandler } from './auth.js';
import {
  initRuntimeModules,
  createRuntimeApiRouter,
  createRuntimeAssetsRouter,
} from './modules/loader.js';
import { initMaxBot } from './maxBot.js';
// NOTE: безопасные сделки (orders), корзина, аукционы и вывод средств
// удалены из продукта. Баланс и пополнение остались только для покупки
// платных услуг (продвижения), поэтому платёжные роуты сохраняются.
import { processBirthdayBonuses } from './promos.js';
import { sendRuStorePush } from './rustorePush.js';
import { runShopLifecycle } from './shop-lifecycle.js';
import { createNotification } from './notifications.js';
import { sendMail, isSmtpConfigured, isMailEnabled } from './mailer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3021;

const app = express();

// Trust the reverse proxy (nginx) so req.secure reflects the X-Forwarded-Proto
// header. This lets the auth cookie become Secure when serving over HTTPS.
// 'loopback' is safest: only trusts connections from 127.0.0.1 / ::1 (nginx).
// Never use 'all'/'true' here — that would let any client forge X-Forwarded-For
// and X-Forwarded-Proto (and therefore bypass cookie/rate-limit decisions).
app.set('trust proxy', 'loopback');

// Defense in depth on top of proxy-addr: Express already ignores forwarded
// headers from untrusted peers, but strip XFF explicitly so no downstream
// middleware can accidentally trust a client-supplied value.
app.use((req, _res, next) => {
  const remote = String(req.socket?.remoteAddress || '');
  if (!/^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(remote)) {
    delete req.headers['x-forwarded-for'];
  }
  next();
});

// --- Security headers (helmet) ---
app.use(helmet({
  // CSP включена. 'unsafe-inline' в script-src пока необходим: index.html содержит
  // инлайн-скрипт инициализации темы (до загрузки JS), а админ вставляет
  // аналитику (analytics_head/body) через innerHTML в AppLayout.tsx. Чтобы
  // убрать unsafe-inline, нужно проставить nonce/hash и в index.html, и в
  // динамической вставке аналитики — это правки фронтенда, не сервера.
  // Остальные источники ограничены.
  //
  // upgrade-insecure-requests НАМЕРЕННО не ставим: он заставляет браузер
  // переписать любой http-запрос в https. При открытии локальной версии с
  // телефона (http://<LAN-IP>:3021) все чанки JS/CSS уходили на https,
  // получали ERR_SSL_PROTOCOL_ERROR и приложение вечно висело на «Загрузка...».
  // localhost — исключение: браузер его считает защищённым и не апгрейдит,
  // поэтому с ноута всё работало, а с телефона — нет.
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: [
        "'self'",
        "'unsafe-inline'",
        // T-Bank payment widget loads its SDK dynamically (TbankPaymentForm).
        'https://integrationjs.t-static.ru',
      ],
      // Шрифты отдаются локально из public/fonts/, поэтому внешние источники
      // в style-src/font-src не нужны. Раньше здесь стояли домены CDN Google Fonts —
      // из-за них в отчёте VK ID числились нарушения CORS (заголовок signature-agent
      // в preflight-запросах). Шрифты грузятся с того же origin, поэтому 'self' хватает.
      styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'", 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      connectSrc: ["'self'", 'ws:', 'wss:', 'https:'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'self'"],
      // Карты компаний встраиваются через iframe (MapEmbed). Домены ограничены
      // используемыми провайдерами; '*' здесь не нужен.
      frameSrc: [
        "'self'",
        'https://yandex.ru',
        'https://*.yandex.ru',
        'https://maps.google.com',
        'https://www.google.com',
        'https://www.openstreetmap.org',
        'https://tbank.ru',
        'https://www.tbank.ru',
      ],
      mediaSrc: ["'self'", 'blob:', 'data:'],
      // helmet 8 по умолчанию добавляет upgrade-insecure-requests: он заставляет
      // браузер переписать любой http-запрос в https. При открытии локальной
      // версии с телефона (http://<LAN-IP>:3021) все чанки JS/CSS уходили на
      // https, получали ERR_SSL_PROTOCOL_ERROR, и приложение вечно висело на
      // «Загрузка...». localhost браузер считает защищённым и не апгрейдит —
      // поэтому с ноута работало, а с телефона нет. null = убрать директиву.
      upgradeInsecureRequests: null,
    },
  },
  crossOriginEmbedderPolicy: false,
}));

// --- Rate limiting ---
// The brute-force limiter is deliberately scoped to the credential endpoints
// only. It used to guard the whole /auth router, which meant /auth/me — called
// by the SPA on every page load and on every WebSocket reconnect — consumed the
// same 20-request budget as actual login attempts. A legitimate user browsing
// the site got locked out with "слишком много попыток" despite never having
// submitted a password.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20, // 20 attempts per window
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много попыток. Попробуйте через 15 минут' },
});

// Cheap, idempotent session reads get the normal API budget instead.
const authReadLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 120, // 120 / min — SPA polls /auth/me on load + on every WS reconnect
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много запросов' },
});

const webhookLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 30, // 30 webhook calls per minute
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many requests',
});

const apiLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 300, // 300 API calls per minute per IP (базовый общий лимит)
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много запросов' },
});

// --- CORS: strict explicit allow-list only. ---
// With `credentials: true` the origin MUST be an explicit value (not `*`).
// Same-origin requests are covered by the exact 'https://okiok.ru' entry below;
// we never derive trust from the client-supplied Host header (isSameOrigin()
// used to let any attacker-controlled domain impersonate "same origin").
// Origin-less requests (curl, native apps) stay allowed as before.
const isProduction = process.env.NODE_ENV === 'production';
const envOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const allowedOrigins = new Set([
  'https://okiok.ru',
  'https://www.okiok.ru',
  // Production keeps only HTTPS origins from config (e.g. another site
  // domain). Plain HTTP is a dev-only credential risk.
  ...(isProduction ? envOrigins.filter((o) => o.startsWith('https://')) : envOrigins),
]);
if (!isProduction) {
  // Local Vite dev server / local API testing. Never enabled in production.
  for (const origin of [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:3021',
    'http://127.0.0.1:3021',
  ]) {
    allowedOrigins.add(origin);
  }
}
const corsOptionsDelegate = (_req, callback) => {
  callback(null, {
    origin(origin, cb) {
      // Allow requests without an Origin header (curl, mobile, same-origin).
      if (!origin) return cb(null, true);
      if (allowedOrigins.has(origin)) return cb(null, true);
      // cb(err) превращался в 500 + stack trace в логах. Отказ в CORS — это
      // нормальная ситуация, отвечаем как "не разрешено" без утечки деталей.
      return cb(null, false);
    },
    credentials: true,
  });
};
app.use(cors(corsOptionsDelegate));

// --- CSRF: проверка Origin для изменяющих запросов ---
// SameSite=Lax cookie и CORS уже отсекают большинство cross-site CSRF, но
// явная проверка Origin добавляет независимый слой: если браузер прислал
// Origin и он не из allow-list, изменяющий запрос отклоняется с 403.
// Клиенты без Origin (curl, вебхуки платёжных систем, нативные приложения)
// не затрагиваются. Вебхуки платежей исключены: у них собственная проверка
// подписи и провайдер не обязан присылать Origin.
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
app.use((req, res, next) => {
  if (!MUTATING_METHODS.has(req.method)) return next();
  if (/^\/api(\/v1)?\/payments\/webhook\//.test(req.path)) return next();
  const origin = req.headers.origin;
  if (origin && !allowedOrigins.has(origin)) {
    return res.status(403).json({ error: 'Запрос отклонён: недопустимый Origin' });
  }
  next();
});

app.use(express.json({
  limit: '5mb',
  verify: (req, _res, buf) => {
    if (req.path && req.path.includes('/webhook/')) {
      req.rawBody = buf;
    }
  },
}));
app.use(express.urlencoded({ extended: true }));

// Parse cookies so auth middleware can read the httpOnly `token` cookie.
app.use(cookieParser());

// --- Структурированное логирование запросов (JSON lines в journald) ---
// В лог попадают только метод, путь без query, статус, длительность и IP.
// Тела запросов, заголовки, cookie и токены НЕ логируются.
app.use((req, res, next) => {
  const incoming = String(req.headers['x-request-id'] || '');
  req.id = /^[\w-]{1,64}$/.test(incoming) ? incoming : randomUUID();
  res.setHeader('X-Request-Id', req.id);
  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    if (!req.originalUrl.startsWith('/api')) return;
    const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
    console.log(JSON.stringify({
      level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      msg: 'http_request',
      id: req.id,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      status: res.statusCode,
      ms: Math.round(ms),
      ip: req.ip,
    }));
  });
  next();
});

// --- Публичная ссылка на Android-релиз: https://okiok.ru/okiok.apk ---
// Файл лежит вне dist (в uploads/releases), поэтому пересборка фронтенда
// его не удаляет. Отдаём как attachment с корректным MIME-типом.
app.get('/okiok.apk', (req, res, next) => {
  const apkFile = path.join(uploadDir, 'releases', 'okiok.apk');
  if (!fs.existsSync(apkFile)) return next();
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', 'attachment; filename="okiok.apk"');
  res.setHeader('Cache-Control', 'no-cache');
  return res.sendFile(apkFile);
});

// --- Static: uploaded files ---
// nosniff + жесткий Content-Disposition и CSP sandbox: даже если в /uploads
// когда-либо попадёт HTML/SVG/скрипт, браузер не выполнит его в origin сайта.
app.use(
  '/uploads',
  express.static(uploadDir, {
    setHeaders(res, filePath) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      if (!/\.(png|jpe?g|gif|webp|bmp|mp4|webm|mov|m4v|ogg|oga|mp3|m4a|wav|weba|aac|flac)$/i.test(filePath)) {
        res.setHeader('Content-Disposition', 'attachment');
      }
    },
  })
);

// --- Runtime modules ---
// Модули обнаруживаются из modules/*/module.json, применяют свои миграции
// и регистрируют API/ассеты. Это делается до общего монтирования API, чтобы
// модульные роуты попали под тот же /api + /api/v1 + apiLimiter.
// Роутеры mutable: модули, установленные через админку уже после старта,
// добавляют свои API/ассеты в эти же объекты без перезапуска процесса.
const moduleApiRouter = createRuntimeApiRouter(apiLimiter);
const moduleAssetsRouter = createRuntimeAssetsRouter();

const moduleSystem = await initRuntimeModules({
  pool,
  apiRouter: moduleApiRouter,
  assetsRouter: moduleAssetsRouter,
  auth: authMiddleware,
  adminOnly,
  asyncHandler,
});

// Автоматический SEO-кластер (ДНР, ЛНР, Крым, новые регионы, города и
// категории) поддерживается в актуальном состоянии при каждом старте.
try {
  const autoSeoCount = await syncAutoSeoLandings(pool);
  console.log(`[seo] auto landings synced: ${autoSeoCount}`);
  // Автоматически сообщаем Яндексу (IndexNow) о главной и SEO-лендингах.
  // Не блокируем старт сервера и не падаем при недоступности Яндекса.
  void pingIndexNow([
    '/',
    '/sitemap.xml',
    ...autoLandingDefinitions().map((d) => `/l/${d.slug}`),
  ]).then((r) => {
    if (r && !r.skipped) console.log(`[seo] IndexNow: ok=${r.ok} status=${r.status ?? '-'} count=${r.count ?? 0}`);
  });
} catch (err) {
  console.warn('[seo] auto landings sync skipped:', err?.message);
}

// --- API routes ---
// Каждый ресурс регистрируется под двумя путями:
//   /api/...   — совместимость с текущими веб/мобильными клиентами (legacy)
//   /api/v1/... — версионированный путь для будущих клиентов
// Используется один и тот же экземпляр роутера — поведение не меняется.
// /auth is NOT in this list: it is mounted separately further down so the
// strict brute-force limiter can be applied to the credential endpoints only.
// Adding it here would mount authRoutes first and the per-path limiter below
// would never be reached (Express stops at the first matching mount).
const apiMounts = [
  ['/categories', categoriesRoutes],
  ['/forum', forumRoutes],
  ['/team', teamRoutes],
  ['/settings', settingsRoutes],
  ['/promotions', promotionsRoutes],
  ['/classification', classificationRoutes],
  // Черновики монтируются раньше listings: путь /listings/current не должен
  // перехватываться общим маршрутом /listings/:slug.
  ['/listings', draftsRoutes],
  ['/listings', listingsRoutes],
  ['/listings', listingMediaRoutes],
  ['/profiles', profilesRoutes],
  ['/favorites', favoritesRoutes],
  ['/saved-searches', savedSearchesRoutes],
  ['/ai', aiRoutes],
  ['/seo-landings', seoLandingsRoutes],
  ['/conversations', chatsRoutes],
  ['/notifications', notificationsRoutes],
  ['/companies', companiesRoutes],
  ['/stories', storiesRouter],
  ['/companies/:companyId/stories', companyStoriesRouter],
  ['/companies/:companyId/posts', postsRouter],
  ['/admin', adminRoutes],
  ['/admin/paid-services', paidServicesAdminRoutes],
  ['/upload', uploadRoutes],
  ['/parser', parserRoutes],
  ['/geography', geographyRoutes],
  // Webhook rate limiter must be before paymentsRoutes to catch webhook calls
  ['/payments/webhook', webhookLimiter],
  // Платежи остаются только для пополнения баланса под покупку платных услуг.
  ['/payments', paymentsRoutes],
  ['/complaints', complaintsRoutes],
  ['/broadcasts', broadcastRoutes],
  ['/max', maxRoutes],
  ['/reviews', reviewsRoutes],
  ['/paid-services', paidServicesRoutes],
  ['/promos', promosRoutes],
  ['/services', userServicesRoutes],
  ['/operator', operatorRoutes],
  ['/support', supportRoutes],
  ['/admin-requests', adminRequestsRoutes],
  ['/push', pushRoutes],
  ['/export', exportRoutes],
  ['/quick-messages', quickMessagesRoutes],
  ['/templates', templatesRoutes],
  ['/updates', updatesRoutes],
  ['/modules', moduleSystem.router],
];
for (const [sub, ...handlers] of apiMounts) {
  // Базовый rate-limit для всех API-роутов. У /payments/webhook свой лимитер
  // (он монтируется отдельно), а /auth разбирается построчно ниже.
  const mount = (sub === '/payments/webhook') ? handlers : [apiLimiter, ...handlers];
  app.use(`/api${sub}`, ...mount);
  app.use(`/api/v1${sub}`, ...mount);
}

// Модульные API монтируются отдельным живым роутером до notFoundApi.
// Это позволяет /api/modules/admin/install добавить новые маршруты на лету.
app.use('/api', moduleApiRouter);
app.use('/api/v1', moduleApiRouter);

// --- /auth: разные лимитеры для разных операций ---
// Строгий антибрутфорс — только там, где реально подбирают пароль.
const AUTH_STRICT_PATHS = new Set(['/login', '/register', '/forgot-password', '/reset-password']);
for (const prefix of ['/api/auth', '/api/v1/auth']) {
  app.use(prefix, (req, res, next) => {
    const path = req.path.replace(/\/+$/, '') || '/';
    if (AUTH_STRICT_PATHS.has(path)) return authLimiter(req, res, next);
    return authReadLimiter(req, res, next);
  });
  app.use(prefix, authRoutes);
}

app.use(seoRoutes);

// --- Home page constructor config ---
app.get('/api/home-config', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT config FROM home_page_config WHERE id = 1');
    res.json(rows[0]?.config ?? { modules: [], global: {} });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load config' });
  }
});
app.put('/api/home-config', authMiddleware, adminOnly, async (req, res) => {
  try {
    const config = req.body;
    if (!config || !config.modules) return res.status(400).json({ error: 'Invalid config' });
    await pool.query(
      'UPDATE home_page_config SET config = $1, updated_at = now(), updated_by = $2 WHERE id = 1',
      [JSON.stringify(config), req.user.id]
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to save config' });
  }
});

// Health check endpoint — used by monitoring/uptime checks and deployment
// scripts. Returns 200 + DB status, or 503 if the DB is unreachable.
app.get('/api/health', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT 1');
    res.status(200).json({
      status: 'ok',
      version: APP_VERSION,
      db: rows[0] ? 'up' : 'down',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    // Детали ошибки БД (хост, SQL, порт) остаются в логе, а не в ответе.
    console.error('[health] db check failed:', err.message);
    res.status(503).json({
      status: 'degraded',
      version: APP_VERSION,
      db: 'down',
    });
  }
});

// MAX Bot (long polling)
initMaxBot().catch((err) =>
  console.error('[max-bot] init failed:', err.message)
);

// --- UniBoard 5 mobile app compatibility API ---
// Mounted AFTER every native okiok router (so okiok's own /api/* endpoints win)
// and BEFORE notFoundApi (so UniBoard paths get answered instead of 404).
// See server/routes/uniboard.js for the rationale and the request/response log.
// Compat-слой не должен быть исключением из антибрутфорс-защиты: раньше он
// монтировался без apiLimiter, что позволяло перебирать пароли/коды без
// ограничений. Строгий лимитер навешиваем на аутентификационные пути.
const COMPAT_AUTH_PATHS = new Set([
  '/auth/token', '/auth', '/registration', '/auth/registration',
  '/auth/recovery', '/recovery/edit/pass', '/verify/code', '/verify/send',
]);
const compatAuthLimiter = (req, res, next) => {
  const path = req.path.replace(/\/+$/, '') || '/';
  if (COMPAT_AUTH_PATHS.has(path)) return authLimiter(req, res, next);
  return apiLimiter(req, res, next);
};
app.use('/api', compatAuthLimiter, uniboardRoutes);

// The patched UniBoard 5 client is built with the base URL
//   https://okiok.ru/uniboard-app
// so every call it makes is /uniboard-app/api/<endpoint>. okiok's nginx proxies
// every path to this Express app (verified: arbitrary paths return the SPA
// shell), therefore the same router is mounted under that prefix too — no
// nginx / DNS / certificate change is required. Both mounts coexist: /api/*
// keeps serving okiok's own mobile client, /uniboard-app/api/* serves UniBoard.
app.use('/uniboard-app/api', compatAuthLimiter, uniboardRoutes);
app.use('/uniboard-app/api', notFoundApi);

// --- API 404 ---
app.use('/api', notFoundApi);

// --- Global error handler (never leak internal details) ---
// Covers both the native /api/* surface and the UniBoard /uniboard-app/api/*
// prefix (see the mount above), so UniBoard errors are answered with the same
// JSON shape instead of falling through to Express' default HTML error page.
app.use(['/api', '/uniboard-app/api'], (err, req, res, _next) => {
  console.error('[api-error]', req.method, req.path, err.message);
  // Ошибки Postgres не должны превращаться в 500 с общим текстом:
  //  22P02 — невалидный uuid в пути/теле; 23503 — нарушение FK;
  //  23505 — уникальность (slug занят); 23514 — нарушение CHECK.
  if (typeof err.code === 'string') {
    if (err.code === '22P02') return res.status(400).json({ error: 'Некорректный идентификатор' });
    if (err.code === '23503') return res.status(400).json({ error: 'Связанная запись не существует' });
    if (err.code === '23505') return res.status(409).json({ error: 'Такая запись уже существует' });
    if (err.code === '23514') return res.status(400).json({ error: 'Недопустимое значение поля' });
  }
  const status = err.status || err.statusCode || 500;
  // Бизнес-ошибки (HttpError/badRequest) отдаём клиенту дословно, чтобы
  // пользователь видел конкретную причину («Недостаточно средств…»).
  if (status < 500 && typeof err.publicMessage === 'string') {
    return res.status(status).json({ error: err.publicMessage });
  }
  // Never send internal error messages to client
  const safeMessages = {
    400: 'Некорректный запрос',
    401: 'Требуется авторизация',
    403: 'Доступ запрещён',
    404: 'Ресурс не найден',
    429: 'Слишком много запросов',
  };
  const message = safeMessages[status] || 'Внутренняя ошибка сервера';
  res.status(status).json({ error: message });
});

// Ассеты runtime-модулей. Роутер живой: архив, загруженный через админку,
// начинает раздаваться сразу после установки, без рестарта сервера.
app.use('/modules', moduleAssetsRouter);

// --- Serve built frontend (production) ---
const distPath = path.join(__dirname, '..', 'dist');
if (fs.existsSync(distPath)) {
  // Заголовки кэширования для продакшн-сборки.
  // Имена файлов в /assets/* содержат content-hash, поэтому их можно
  // кэшировать навсегда (immutable). index.html и service worker, наоборот,
  // не должны жёстко кэшироваться, чтобы клиент всегда получал свежие ссылки
  // на новые хэши и обновления PWA подхватывались.
  app.use((req, res, next) => {
    const p = req.path;
    if (p.startsWith('/assets/')) {
      // JS/CSS/шрифты/картинки с content-hash — кэшировать навсегда
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (p.startsWith('/fonts/')) {
      // Локальные шрифты из public/fonts/. В именах НЕТ content-hash, поэтому
      // immutable на год закрепил бы старую версию после обновления шрифта.
      // Кэшируем на месяц — быстро и без «вечной» stale-версии.
      res.setHeader('Cache-Control', 'public, max-age=2592000');
    } else if (p === '/index.html' || p === '/' || p === '/sw.js' || p === '/offline.html' || p === '/workbox-') {
      // index.html и service worker — всегда проверять свежесть
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    }
    next();
  });

  // Android App Links: Digital Asset Links отдаётся явно, потому что
  // express.static по умолчанию игнорирует каталоги-точки (.well-known).
  app.get('/.well-known/assetlinks.json', (req, res, next) => {
    const file = path.join(distPath, '.well-known', 'assetlinks.json');
    if (!fs.existsSync(file)) return next();
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.type('application/json').sendFile(file);
  });

  // Никогда не раздавать служебные/чувствительные файлы из dist, даже если они случайно попали в сборку.
  app.use((req, res, next) => {
    if (/^\/(?:\.env(?:\..*)?|.*\.(?:sql|dump|bak|pem|key|log|sh))$/i.test(req.path)) {
      return res.status(404).end();
    }
    return next();
  });

  app.use(
    express.static(distPath, {
      // Не раздавать index.html напрямую: иначе SPA-fallback с подстановкой
      // метаданных и поддомена магазина никогда не выполняется для '/'.
      index: false,
      // Базовый maxAge как запасной вариант; точные правила заданы в middleware выше.
      // Файлы в /assets/* (с content-hash) кэшируются надолго.
      maxAge: '1y',
      setHeaders(res, filePath) {
        // Никогда не отдавать исходники/секреты/артефакты из dist.
        if (/\.(?:env|sql|dump|bak|pem|key|map|log|sh)$/i.test(filePath)) {
          res.statusCode = 404;
          res.setHeader('Cache-Control', 'no-store');
          return;
        }
        // index.html и service worker никогда не кэшируются жёстко.
        if (filePath.endsWith('.html') || filePath.endsWith('sw.js') || filePath.includes('workbox-')) {
          res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        }
      },
    })
  );
  // SPA fallback: отдаём тот же index.html, но с корректными meta и HTTP-кодом.
  // Клиентский hash-роутинг при этом продолжает работать как раньше.
  const readIndexTemplate = createTemplateReader(path.join(distPath, 'index.html'));
  app.get(/^(?!\/api\/).*/, async (req, res, next) => {
    try {
      const meta = await resolveMeta(req.path, req.hostname);
      let html = applyMeta(readIndexTemplate(), meta);
      // Поддомен магазина: сообщаем SPA, какую витрину открыть на '/'.
      // shopHost выставляется и для неизвестного поддомена, чтобы SPA показала
      // «Магазин не найден», а не главную OkiOk.
      if (meta.shopHost) {
        // `<` экранируем: JSON.stringify не защищает от `</script>` внутри slug.
        const slugBoot = meta.shopSlug
          ? `window.__OK_SHOP_SLUG__=${JSON.stringify(String(meta.shopSlug)).replace(/</g, '\\u003c')};`
          : '';
        const boot = `<script>window.__OK_SHOP_HOST__=true;${slugBoot}</script>`;
        html = html.replace('</head>', `${boot}\n  </head>`);
      }
      res.status(meta.status === 404 ? 404 : 200);
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      res.type('html').send(html);
    } catch (err) {
      // При любой ошибке генерации мета отдаём обычный SPA shell — сайт не должен падать.
      console.error('[html-meta] fallback:', err?.message);
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    }
  });
} else {
  app.get('/', (req, res) => {
    res.json({ message: 'API работает', status: 'ok' });
  });
  // Non-api, non-root GETs without dist: return API info.
  app.get(/^(?!\/api\/).*/, (req, res) => {
    res.json({ message: 'API работает', note: 'Запустите npm run build для отдачи фронтенда' });
  });
}

// --- Error handling ---
app.use(errorHandler);

// ---------------------------------------------------------------------------
// ВАЖНО: фоновые задачи безопасных сделок (автоподтверждение заказов) и
// аукционов (финализация, дедлайны, напоминания) удалены вместе с самими
// подсистемами. Баланс пользователя больше не участвует в escrow — он
// используется только для покупки платных услуг (продвижения).
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Реактивация: раз в сутки напоминаем пользователям с push-устройством,
// которые давно не заходили. Раньше это шло в Telegram и держалось на
// telegram_accounts + telegram_triggers, которых больше нет; аудитория
// та же — все активные пользователи с работающим каналом.
// ---------------------------------------------------------------------------
const REACTIVATION_INTERVAL_MS = 24 * 60 * 60 * 1000;
async function runReactivation() {
  try {
    const { rows } = await pool.query(
      `SELECT DISTINCT pt.user_id
         FROM push_tokens pt
         JOIN profiles p ON p.id = pt.user_id
        WHERE p.is_blocked = false
          AND pt.platform IN ('android','rustore')
          AND (
            pt.user_id IN (
              SELECT s.user_id
                FROM sessions s
               WHERE s.revoked_at IS NULL
               GROUP BY s.user_id
              HAVING MAX(s.last_seen) < now() - interval '30 days'
            )
            OR pt.user_id NOT IN (SELECT s2.user_id FROM sessions s2)
          )`
    );
    for (const r of rows) {
      sendRuStorePush(
        r.user_id,
        'Мы скучали',
        'Давно вас не было. Посмотрите, что нового на площадке.',
        { type: 'info', link: '/' }
      ).catch(() => {});
    }
    if (rows.length > 0) console.log(`[reactivation] Обработано пользователей: ${rows.length}`);
  } catch (err) {
    console.error('[reactivation] Ошибка:', err.message);
  }
}
const reactivationTimer = setInterval(runReactivation, REACTIVATION_INTERVAL_MS);
reactivationTimer.unref();

// Run reactivation shortly after startup, then daily.
setTimeout(runReactivation, 60 * 1000);

// Birthday bonus cron (daily at midnight check).
const BIRTHDAY_CRON_INTERVAL = 24 * 60 * 60 * 1000;
async function runBirthdayBonuses() {
  try {
    const granted = await processBirthdayBonuses();
    if (granted > 0) console.log(`[birthday] Выдано бонусов именинникам: ${granted}`);

    // Send birthday notifications + emails
    const today = new Date();
    const month = today.getMonth() + 1;
    const day = today.getDate();
    const { rows: birthdayUsers } = await pool.query(
      `SELECT id, name, email FROM profiles
       WHERE birthday IS NOT NULL
         AND EXTRACT(MONTH FROM birthday) = $1
         AND EXTRACT(DAY FROM birthday) = $2
         AND role != 'deleted'`,
      [month, day]
    );
    for (const u of birthdayUsers) {
      try {
        await createNotification({
          userId: u.id,
          type: 'birthday',
          title: 'С днём рождения!',
          message: `Поздравляем, ${u.name || 'пользователь'}! Желаем вам всего наилучшего. Загляните в раздел акций — у нас есть подарок для вас!`,
          link: '/pricing',
        });
      } catch {}
      try {
        if (await isSmtpConfigured() && await isMailEnabled()) {
          const namePart = u.name ? ` ${u.name}` : '';
          await sendMail({
            to: u.email,
            subject: 'С днём рождения! 🎂',
            html: `<!DOCTYPE html><html><head><meta charset="utf-8"/></head><body style="margin:0;padding:0;background:#0b0f1a;font-family:'Inter','Segoe UI',Arial,sans-serif;">
<div style="max-width:520px;margin:0 auto;padding:32px 16px;">
<div style="background:#141a2e;border-radius:20px;padding:36px 32px;border:1px solid rgba(255,255,255,0.08);">
<h1 style="color:#fff;font-size:22px;text-align:center;margin:0 0 12px;font-weight:700;">С днём рождения${namePart}! 🎂</h1>
<p style="color:#b6c0d4;font-size:15px;line-height:1.6;text-align:center;margin:0 0 24px;">Поздравляем вас с днём рождения! Желаем здоровья, счастья и удачи во всём.</p>
<p style="color:#b6c0d4;font-size:15px;line-height:1.6;text-align:center;margin:0 0 24px;">В честь вашего праздника у нас есть особые предложения — загляните в раздел акций на сайте!</p>
<p style="font-size:13px;color:#7c86a1;text-align:center;margin:0;">С уважением, команда OkiOk</p>
</div></div></body></html>`,
          });
        }
      } catch {}
    }
    if (birthdayUsers.length > 0) {
      console.log(`[birthday] Отправлено поздравлений: ${birthdayUsers.length}`);
    }
  } catch (err) {
    console.error('[birthday] Ошибка:', err.message);
  }
}
const birthdayTimer = setInterval(runBirthdayBonuses, BIRTHDAY_CRON_INTERVAL);
birthdayTimer.unref();

// Истечение платных услуг и сброс просроченных boost-флагов.
const stopExpiryTimer = startExpiryTimer();
// Удаление профилей, запрошенных более 30 дней назад.
startProfileDeletionTimer();
setTimeout(runBirthdayBonuses, 30 * 1000);

// Жизненный цикл личных шопсов: напоминание за 3 дня до конца срока
// и удаление просроченных вместе с их товарами. Раз в час — обход
// дешёвый (индексы по expires_at), а счётчик «сколько осталось
// дней» меняется не быстрее.
const SHOP_LIFECYCLE_INTERVAL = 60 * 60 * 1000;
const shopLifecycleTimer = setInterval(runShopLifecycle, SHOP_LIFECYCLE_INTERVAL);
shopLifecycleTimer.unref();
setTimeout(runShopLifecycle, 45 * 1000);

// --- Реестр фоновых задач для админки («Планировщик») ---------------------
// Таймеры остаются здесь; реестр только позволяет посмотреть состояние
// и запустить задачу вручную из панели.
registerCronJob({
  id: 'expiry',
  title: 'Истечение услуг и сброс бустов',
  description: 'Просроченные заказы → expired, сброс boost-флагов объявлений и магазинов.',
  intervalMs: 60 * 60 * 1000,
  run: expireNow,
});
registerCronJob({
  id: 'birthday-bonuses',
  title: 'Бонусы ко дню рождения',
  description: 'Поздравления и бонусы именинникам, раз в сутки.',
  intervalMs: BIRTHDAY_CRON_INTERVAL,
  run: runBirthdayBonuses,
});
registerCronJob({
  id: 'shop-lifecycle',
  title: 'Жизненный цикл шопсов',
  description: 'Напоминания и удаление просроченных личных шопсов вместе с товарами.',
  intervalMs: SHOP_LIFECYCLE_INTERVAL,
  run: runShopLifecycle,
});
registerCronJob({
  id: 'profile-deletion',
  title: 'Удаление профилей',
  description: 'Удаляет или обезличивает профили, запрошенные более 30 дней назад.',
  intervalMs: 60 * 60 * 1000,
  run: () => processPendingDeletions(),
});

const server = createServer(app);
const wss = initWebSocket(server);

// Serve on loopback only. nginx terminates TLS and proxies to 127.0.0.1:PORT;
// binding 0.0.0.0 exposed the API (and its debug endpoints) directly on :PORT.
server.listen(PORT, '127.0.0.1', () => {
  console.log(`[board-server] API слушает 127.0.0.1:${PORT} (только nginx → loopback)`);
  console.log(`[board-server] WebSocket слушает ws://127.0.0.1:${PORT}/ws`);
  console.log('[board-server] Публичный доступ: https://okiok.ru (через nginx)');
  console.log(`[board-server] uploads: ${uploadDir}`);
  console.log('[board-server] Прямой доступ с телефона по IP:3021 закрыт — нужен домен или SSH-туннель.');
});

// Do not keep the process alive solely for the timers.
// ---------------------------------------------------------------------------
// Graceful shutdown: close HTTP server, WebSocket clients, cron timers and the
// DB pool so in-flight requests finish and the process exits cleanly.
// ---------------------------------------------------------------------------
const shutdownTimers = [
  reactivationTimer,
  birthdayTimer,
];

let shuttingDown = false;
async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[board-server] ${signal} получен, завершаю работу...`);

  // Stop cron timers to avoid new scheduled work during shutdown.
  for (const t of shutdownTimers) clearInterval(t);
  stopExpiryTimer();

  // Hard-exit fallback in case closing hangs.
  const force = setTimeout(() => {
    console.error('[board-server] Принудительное завершение (timeout).');
    process.exit(1);
  }, 10000);
  force.unref();

  try {
    // Stop accepting new WebSocket upgrades; gracefully close open sockets.
    wss.clients.forEach((ws) => {
      try {
        ws.close(1001, 'Сервер завершает работу');
      } catch {
        /* ignore */
      }
    });

    // Stop accepting new HTTP connections, wait for in-flight requests.
    await new Promise((resolve) => server.close(resolve));

    // Release the PostgreSQL connection pool.
    await pool.end();
  } catch (err) {
    console.error('[board-server] Ошибка при завершении:', err);
  }

  clearTimeout(force);
  console.log('[board-server] Завершено успешно.');
  process.exit(0);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Last-resort safety nets. Раньше приложение падало от любой «fire-and-forget»
// промис-ошибки (например, уведомление админам при недоступной БД): Node 15+
// завершает процесс по unhandledRejection. Логируем и живём дальше — HTTP
// ответы же обёрнуты в asyncHandler и доходят до errorHandler.
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason instanceof Error ? reason.message : reason);
});
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err?.message ?? err);
});