// =========================================================
// Parser worker (single process, run via PM2 / npm script).
// Polls parser_settings and parses dnr.red (Tamaranga engine)
// using Puppeteer-extra + Stealth to bypass anti-bot measures.
//
// Run standalone:
//   node server/parser/worker.js
//
// Under PM2:
//   pm2 start server/parser/worker.js --name parser --cron-restart "0 0 * * *"
// =========================================================

import 'dotenv/config';
import puppeteer from 'puppeteer-extra';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';

puppeteer.use(StealthPlugin());

import {
  getSettings,
  log,
  randomDelay,
  makeFingerprint,
  findImported,
  ensureAccount,
  publishListing,
  recordImport,
  recordSkip,
  bumpProcessedToday,
  resetDailyIfNeeded,
  makeEmail,
  makePassword,
} from './lib.js';

// Kill switch handled in main loop.
let running = true;

// ---------- User-Agent pool for rotation ----------
const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:123.0) Gecko/20100101 Firefox/123.0',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0',
];

function randomUA() {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}

// ---------- Proxy rotation ----------
function pickProxy(proxies) {
  if (!Array.isArray(proxies) || proxies.length === 0) return null;
  return proxies[Math.floor(Math.random() * proxies.length)];
}

// ---------- Time window check ----------
// Returns true if 'now' is within [start, end] (HH:MM). Handles overnight.
function withinWindow(start, end, now = new Date()) {
  const mm = now.getHours() * 60 + now.getMinutes();
  const toMin = (s) => {
    const [h, m] = String(s).split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const s = toMin(start);
  const e = toMin(end);
  if (s === e) return true; // 00:00-00:00 => always on
  if (s < e) return mm >= s && mm <= e;
  // overnight window, e.g. 21:00-09:00
  return mm >= s || mm <= e;
}

// ---------- CAPTCHA handling (optional) ----------
// If captcha_service configured, tries to resolve a captcha via API.
// Returns true if solved. This is a best-effort integration stub.
async function handleCaptcha(page, settings) {
  const service = settings?.captcha_service;
  const key = settings?.captcha_api_key;
  if (!service || service === 'none' || !key) return false;
  try {
    const captcha = await page.$('iframe[src*="captcha"], .g-recaptcha, [data-sitekey]');
    if (!captcha) return false;
    await log('warn', `Обнаружена капча (${service}), пытаюсь решить...`, { service });
    // Integration point: call 2captcha / anti-captcha API here.
    // Returning false keeps the worker from crashing; the run is retried later.
    await log('warn', 'Капча не решена (нет интеграции ключа). Пропускаю партион.', {
      service,
    });
    return false;
  } catch (err) {
    await log('error', 'Ошибка обработки капчи', { message: err.message });
    return false;
  }
}

// ---------- Source category -> local category resolution ----------
// settings.category_mapping maps source category key -> local category uuid.
function resolveLocalCategory(settings, sourceKey) {
  const mapping = settings?.category_mapping || {};
  const localId = mapping[sourceKey];
  if (!localId) return null;
  return localId;
}

// =========================================================
// SCRAPER — Tamaranga (dnr.red) selectors
// =========================================================
// These selectors target the generic Tamaranga/ATVista markup. In practice
// the DOM may vary; selectors are centralized here so operators can adjust
// them without touching parsing logic. An empty/broken parse is logged and
// the worker keeps running (retry on next interval).
const SEL = {
  listingLink: 'a[href*="/view/"], a[href*="/obyavlenie/"], a.item', // listing cards
  title: 'h1, .item-title, .title',
  price: '.price, .item-price, .cost, [class*="price"]',
  description: '.description, .item-description, [class*="desc"]',
  city: '.city, .item-city, [class*="geo"]',
  seller: '.author, .seller, .user, [class*="author"]',
  phone: 'a[href^="tel:"], .phone, [class*="phone"]',
  image: 'img.img-fluid, img.item-img, .swiper img, img[class*="img"]',
};

function cleanText(str) {
  return String(str || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parsePrice(text) {
  const m = String(text || '').match(/([\d\s]+[.,]?\d*)\s*(₽|руб|р\.?|RUB)?/i);
  if (!m) return 0;
  return Number(m[1].replace(/[\s.]/g, '').replace(',', '.') || 0);
}

// Extract an absolute URL from a relative one.
function absUrl(base, href) {
  if (!href) return '';
  try {
    return new URL(href, base).toString();
  } catch {
    return href;
  }
}

// =========================================================
// Main single-run: opens a browser page, collects listing URLs,
// then processes each listing with dedup + publish.
// =========================================================
async function runOnce(settings) {
  const startedAt = new Date();
  await log('info', 'Начат проход парсера', { at: startedAt.toISOString() });

  const base = String(settings.source_url || 'https://dnr.red').replace(/\/+$/, '');
  const proxies = settings.proxies || [];
  const proxy = pickProxy(proxies);
  const ua = randomUA();

  let browser;
  try {
    browser = await puppeteer.launch({
      headless: 'new',
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        ...(proxy ? [`--proxy-server=${proxy}`] : []),
      ],
      defaultViewport: { width: 1366, height: 768 },
    });

    const page = await browser.newPage();
    await page.setUserAgent(ua);
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'ru-RU,ru;q=0.9' });

    // Gentle anti-bot: reasonable navigation timeout.
    await page.setDefaultNavigationTimeout(45000);
    await page.setDefaultTimeout(45000);

    const catList = settings.source_categories || [];
    const urls =
      catList.length > 0
        ? catList.map((c) => ({ url: `${base}/cat/${encodeURIComponent(c)}`, key: c }))
        : [{ url: base, key: '' }];

    for (const entry of urls) {
      const listUrl = entry.url;
      const sourceKey = entry.key;
      if (!running) break;
      const cap = await handleCaptcha(page, settings);
      if (cap) await randomDelay(10, 20);
      else await randomDelay(settings.delay_min_sec, settings.delay_max_sec);

      await log('info', `Открываю список: ${listUrl}`, { url: listUrl });
      try {
        await page.goto(listUrl, { waitUntil: 'networkidle2' });
      } catch (err) {
        await log('error', `Не удалось открыть список: ${listUrl}`, { message: err.message });
        continue;
      }

      // Extract listing card links.
      const links = await page.evaluate((sel) => {
        const out = [];
        document.querySelectorAll(sel.listingLink).forEach((a) => {
          const href = a.href || a.getAttribute('href') || '';
          if (href) out.push(href);
        });
        return Array.from(new Set(out));
      }, SEL);

      await log('info', `Найдено ссылок на объявления: ${links.length}`, { count: links.length });

      // Daily cap enforcement.
      if (settings.processed_today >= settings.max_per_day) {
        await log('warn', 'Достигнут суточный лимит объявлений, проход остановлен');
        break;
      }

      for (const link of links) {
        if (!running) break;
        // Check daily cap inside the loop too.
        if (settings.processed_today >= settings.max_per_day) break;

        // Enforce per-hour publishing rate: simple throttle via delay.
        await randomDelay(settings.delay_min_sec, settings.delay_max_sec);
        if (!running) break;

        const detailUrl = absUrl(base, link);
        await log('debug', `Открываю объявление: ${detailUrl}`, { url: detailUrl });

        try {
          await page.goto(detailUrl, { waitUntil: 'networkidle2' });
        } catch (err) {
          await log('error', `Не удалось открыть объявление: ${detailUrl}`, {
            message: err.message,
          });
          continue;
        }

        // Extract fields.
        const data = await page.evaluate((sel) => {
          const txt = (s) => {
            const el = document.querySelector(s);
            return el ? el.textContent.trim() : '';
          };
          const img = () => {
            const el = document.querySelector(sel.image);
            return el ? el.src || el.getAttribute('src') || '' : '';
          };
          return {
            title: txt(sel.title),
            priceRaw: txt(sel.price),
            description: txt(sel.description),
            city: txt(sel.city),
            seller: txt(sel.seller),
            phone: txt(sel.phone),
            image: img(),
          };
        }, SEL);

        const title = cleanText(data.title);
        if (!title) {
          await log('warn', `Пропущено: нет заголовка на ${detailUrl}`, { url: detailUrl });
          await recordSkip(
            makeFingerprint({ url: detailUrl }),
            detailUrl,
            '',
            'нет заголовка'
          );
          continue;
        }

        const price = parsePrice(data.priceRaw);
        const city = cleanText(data.city);
        const description = cleanText(data.description);
        const sellerName = cleanText(data.seller) || 'Продавец';
        const phone = cleanText(data.phone);
        const imageUrl = data.image ? absUrl(base, data.image) : '';

        const fingerprint = makeFingerprint({ title, phone, url: detailUrl });
        const existing = await findImported(fingerprint);
        if (existing) {
          await log('info', `Дубликат, пропускаю: "${title}"`, { fingerprint });
          continue;
        }

        // City publishing filter: map source city -> local city.
        // If source_cities is configured and the listing's city isn't in it,
        // skip. Also honor city_publish_filter mapping: a source city may be
        // mapped to a local city so it only publishes there.
        const publishFilter = settings.city_publish_filter || {};
        let publishCity = city;
        if (publishCity && publishFilter[publishCity]) {
          publishCity = publishFilter[publishCity];
        }
        const cityWhitelist = settings.source_cities || [];
        if (cityWhitelist.length > 0) {
          const normalized = String(city || '').trim().toLowerCase();
          const matches = cityWhitelist.some((c) =>
            String(c).trim().toLowerCase() === normalized
          );
          if (!matches) {
            await log('info', `Пропуск по фильтру города: "${title}" (${city || 'нет города'})`);
            await recordSkip(fingerprint, detailUrl, title, 'город вне фильтра');
            continue;
          }
        }

        // Resolve local category from mapping. If none mapped, leave null
        // (listing goes without category; operator can adjust later).
        const categoryId = resolveLocalCategory(settings, sourceKey);

        // Create technical account.
        const email = makeEmail(sellerName);
        const password = makePassword(sellerName);
        const { profile } = await ensureAccount({ name: sellerName, email, password });

        // Publish the listing (with the resolved local city).
        const listing = await publishListing({
          profile,
          title,
          description,
          price,
          categoryId,
          city: publishCity,
          phone,
          images: imageUrl ? [imageUrl] : [],
          status: settings.new_listing_status || 'active',
        });

        await recordImport({
          fingerprint,
          sourceUrl: detailUrl,
          sourceTitle: title,
          sourcePhone: phone,
          profileId: profile.id,
          listingId: listing.id,
          email,
          password,
        });

        await bumpProcessedToday();
        settings.processed_today += 1;

        await log(
          'info',
          `Импортировано "${title}" (${city || 'без города'}) от аккаунта ${email}`,
          { url: detailUrl, listing: listing.id }
        );
      }
    }
  } catch (err) {
    await log('error', 'Критическая ошибка прохода парсера', { message: err.message });
  } finally {
    if (browser) {
      try {
        await browser.close();
      } catch {
        /* ignore */
      }
    }
  }

  // Update settings state.
  const durationMs = Date.now() - startedAt.getTime();
  await log('info', `Проход завершён (${Math.round(durationMs / 1000)} сек)`);
}

// =========================================================
// MAIN LOOP — polls settings and decides when to run.
// =========================================================
async function main() {
  await log('info', 'Парсер-воркер запущен');
  await resetDailyIfNeeded();

  const tickMs = 30 * 1000; // poll settings every 30s

  const loop = async () => {
    if (!running) return;
    try {
      const settings = await getSettings();
      if (!settings) {
        await log('warn', 'parser_settings отсутствуют — жду следующего тика');
        setTimeout(loop, tickMs);
        return;
      }

      await resetDailyIfNeeded();

      // Check the admin command queue first (run_once / stop).
      // Manual "run" overrides is_enabled; manual "stop" takes precedence.
      const command = await consumeCommand();

      if (command === 'stop') {
        // Stop everything regardless of is_enabled.
        await pool_update_status('stopped');
        await log('info', 'Парсер остановлен вручную из админки');
        setTimeout(loop, tickMs);
        return;
      }

      if (!settings.is_enabled) {
        if (settings.status !== 'stopped') {
          await pool_update_status('stopped');
        }
        setTimeout(loop, tickMs);
        return;
      }

      // Respect the configured time window (unless a manual run was requested).
      if (!withinWindow(settings.time_start, settings.time_end) && command !== 'run_once') {
        if (settings.status !== 'paused') {
          await pool_update_status('paused');
        }
        setTimeout(loop, tickMs);
        return;
      }

      if (settings.processed_today >= settings.max_per_day && command !== 'run_once') {
        await log('info', 'Суточный лимит исчерпан — парсер приостановлен до завтра');
        if (settings.status !== 'paused') await pool_update_status('paused');
        setTimeout(loop, tickMs);
        return;
      }

      // Refresh settings right before a run to use the newest counters,
      // then execute a single pass.
      const fresh = await getSettings();
      if (settings.status !== 'running') await pool_update_status('running');
      await runOnce(fresh);

      // After a pass, re-read and continue the loop.
      const after = await getSettings();
      if (after.status !== 'stopped' && after.is_enabled) {
        if (after.status !== 'running') await pool_update_status('running');
      }
      setTimeout(loop, tickMs);
    } catch (err) {
      console.error('[parser] loop error:', err);
      try {
        await pool_update_status('error');
        await log('error', 'Ошибка цикла парсера', { message: err.message });
      } catch {
        /* ignore */
      }
      setTimeout(loop, tickMs);
    }
  };

  // Kick off.
  loop();

  // Graceful shutdown.
  process.on('SIGINT', () => {
    console.log('[parser] SIGINT — останавливаюсь...');
    running = false;
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    console.log('[parser] SIGTERM — останавливаюсь...');
    running = false;
    process.exit(0);
  });
}

// Small helper to update status without re-importing pool here.
import pool from '../db.js';
async function pool_update_status(status) {
  await pool.query(
    `UPDATE parser_settings
       SET status = $1, last_error = CASE WHEN $1 = 'error' THEN last_error ELSE '' END,
           updated_at = now()
     WHERE id = 1`,
    [status]
  );
}

// Polls the parser_commands queue and consumes pending commands.
// Returns the latest pending action ('run_once' | 'stop') or null.
async function consumeCommand() {
  try {
    const { rows } = await pool.query(
      `SELECT id, action FROM parser_commands
       WHERE consumed_at IS NULL
       ORDER BY requested_at ASC
       FOR UPDATE SKIP LOCKED`
    );
    if (rows.length === 0) return null;
    // Take the last command as the effective action (latest wins).
    const effective = rows[rows.length - 1].action;
    const ids = rows.map((r) => r.id);
    await pool.query(
      `UPDATE parser_commands SET consumed_at = now() WHERE id = ANY($1::bigint[])`,
      [ids]
    );
    await log('info', `Обработана команда парсера: ${effective}`, { command: effective });
    return effective;
  } catch (err) {
    await log('error', 'Ошибка чтения очереди команд', { message: err.message });
    return null;
  }
}

// ---------- CLI: allow one-shot run: node worker.js --once ----------
const isOnce = process.argv.includes('--once');
if (isOnce) {
  (async () => {
    const s = await getSettings();
    if (!s) {
      console.error('Нет настроек парсера');
      process.exit(1);
    }
    await runOnce(s);
    await pool.end();
    process.exit(0);
  })();
} else {
  main();
}