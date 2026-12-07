/**
 * Обновление CMS из маркета VibeBoard.
 *
 * Проверка и установка доступны только администратору доски. Админ передаёт
 * адрес маркета и токен аккаунта (тот же, что используется в разделе «Магазин»).
 *
 * Установка обновления намеренно «безопасная»:
 *  - скачивается архив релиза CMS из маркета;
 *  - код сохраняется в резервную копию `backups/update-<timestamp>`;
 *  - заменяется только код; `.env`, `server/uploads`, база, `node_modules`,
 *    `backups` и `.git` не трогаются;
 *  - затем выполняются миграции и перезапуск процесса.
 */
import express from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { auth, adminOnly, asyncHandler } from '../auth.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const APP_ROOT = path.resolve(__dirname, '..', '..');
const TMP_ROOT = path.join(APP_ROOT, 'server', 'uploads', 'update_tmp');
const BACKUP_ROOT = path.join(APP_ROOT, 'backups');
const MAX_ARCHIVE_BYTES = Number(process.env.UPDATE_MAX_ARCHIVE || 200 * 1024 * 1024);

const router = express.Router();

function readAppVersion() {
  try {
    const raw = fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8');
    return JSON.parse(raw).version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const APP_VERSION = readAppVersion();

/** Сравнение версий вида 1.2.3 / 1.2.3-beta. Возвращает -1, 0, 1. */
function compareVersions(a, b) {
  const clean = (v) => String(v || '').trim().replace(/^v/i, '').split(/[+-]/)[0];
  const pa = clean(a).split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = clean(b).split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

function normalizeBase(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

/* -------------------------------------------------------------------------- */
/*  H-07: защита канала обновлений (fail-closed)                              */
/* -------------------------------------------------------------------------- */

const SIGNATURE_HEADER = 'x-update-signature';
// Второй фактор недоступен — требуем явное подтверждение заголовком. Меняется
// через UPDATE_CONFIRM_TOKEN; значение по умолчанию — просто «второй ключ»,
// который не угадать случайным запросом.
const CONFIRM_TOKEN = String(process.env.UPDATE_CONFIRM_TOKEN || 'I-ACCEPT-CMS-UPDATE');
const MARKET_TIMEOUT_MS = 30 * 1000;

function configError() {
  const err = new Error('CMS updates are not configured');
  err.status = 503;
  err.publicMessage = 'Обновления CMS недоступны: обратитесь к администратору';
  return err;
}

/** Без ключа и белого списка обновления НЕ работают вообще (fail-closed). */
function getUpdateConfig() {
  const secret = String(process.env.UPDATE_HMAC_SECRET || '').trim();
  const hosts = String(process.env.UPDATE_MARKET_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase().replace(/\.$/, ''))
    .filter(Boolean);
  if (!secret || !hosts.length) {
    console.error('[updates] UPDATE_HMAC_SECRET/UPDATE_MARKET_HOSTS не заданы — обновления отключены');
    throw configError();
  }
  return { secret, hosts: new Set(hosts) };
}

/** Приватные/loopback/link-local/специальные сети — запрещены (SSRF). */
function isBlockedAddress(address) {
  const ip = String(address || '').replace(/^\[|\]$/g, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return isBlockedAddress(mapped[1]);

  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 192 && b === 0) return true; // 192.0.0.0/24, 192.0.2.0/24
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 198 && b === 51 && c === 100) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    if (a >= 224) return true; // multicast + reserved
    return false;
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === '::' || v === '::1') return true;
    if (/^f[cd]/.test(v)) return true; // fc00::/7 unique local
    if (/^fe[89ab]/.test(v)) return true; // fe80::/10 link-local
    if (v.startsWith('ff')) return true; // multicast
    if (v.startsWith('2001:db8')) return true; // documentation
    if (v.startsWith('64:ff9b')) return true; // NAT64
    if (v.startsWith('2002:')) return true; // 6to4 (incapsulates IPv4)
    return false;
  }
  return true; // Неизвестный формат — fail closed.
}

/** HTTPS + whitelist хоста + проверка всех DNS-адресов. */
async function assertSafeMarketUrl(base, hosts) {
  let url;
  try {
    url = new URL(base);
  } catch {
    throw badRequest('Некорректный адрес маркета');
  }
  if (url.protocol !== 'https:') throw badRequest('Разрешён только HTTPS-адрес маркета');
  if (url.username || url.password) throw badRequest('URL маркета не должен содержать учётные данные');
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!hosts.has(hostname)) throw badRequest('Адрес маркета не входит в белый список');
  let addresses;
  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw badRequest('Не удалось разрешить адрес маркета');
  }
  if (!addresses.length || addresses.some((a) => isBlockedAddress(a.address))) {
    throw badRequest('Адрес маркета разрешается в запрещённую сеть');
  }
  return url;
}

/** Требуем заголовок X-Confirm на обеих операциях с маркетом. */
function requireConfirm(req) {
  const value = String(req.get('x-confirm') || '').trim();
  if (value !== CONFIRM_TOKEN) {
    throw badRequest('Требуется заголовок X-Confirm с подтверждением операции');
  }
}

function marketFetch(url, token, options = {}) {
  return fetch(url, {
    ...options,
    headers: {
      ...(options.headers || {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    cache: 'no-store',
    redirect: 'error', // H-07: не ходим по редиректам (обход whitelist/SSRF)
    signal: AbortSignal.timeout(MARKET_TIMEOUT_MS),
  });
}

/** HMAC-SHA256 над точными байтами ответа маркета, сравнение constant-time. */
function verifyMarketSignature(res, body, secret, label) {
  const header = res.headers.get(SIGNATURE_HEADER);
  if (!header) throw badRequest(`Ответ маркета (${label}) не подписан`);
  const received = String(header).trim().toLowerCase().replace(/^sha256=/, '');
  if (!/^[0-9a-f]{64}$/.test(received)) throw badRequest(`Некорректная подпись ответа маркета (${label})`);
  const expected = crypto.createHmac('sha256', secret).update(body).digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(received, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw badRequest(`Подпись ответа маркета не совпала (${label})`);
  }
}

async function storeGet(base, endpoint, token, config) {
  const res = await marketFetch(`${base}${endpoint}`, token);
  const raw = Buffer.from(await res.arrayBuffer());
  if (!res.ok) {
    let message = `Маркет ответил ${res.status}`;
    try {
      const data = JSON.parse(raw.toString('utf8'));
      message = data?.error || message;
    } catch {
      /* ignore */
    }
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  verifyMarketSignature(res, raw, config.secret, endpoint);
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    throw badRequest('Маркет вернул некорректный JSON');
  }
}

function protectedRelative(rel) {
  const posix = rel.split(path.sep).join('/');
  if (posix === '.env' || posix === 'server/.env') return true;
  if (posix === 'node_modules' || posix.startsWith('node_modules/')) return true;
  if (posix === 'backups' || posix.startsWith('backups/')) return true;
  if (posix === '.git' || posix.startsWith('.git/')) return true;
  if (posix === 'server/uploads' || posix.startsWith('server/uploads/')) return true;
  if (posix === 'uploads' || posix.startsWith('uploads/')) return true;
  // Установленные рантайм-модули — отдельный код, не перезаписываем при обновлении CMS.
  if (posix === 'modules' || posix.startsWith('modules/')) return true;
  return false;
}

function copyFilter(sourceRoot) {
  return (src) => {
    const rel = path.relative(sourceRoot, src);
    if (!rel) return true;
    return !protectedRelative(rel);
  };
}

async function extractArchive(archivePath, destDir, lowerName) {
  await fsp.mkdir(destDir, { recursive: true });
  if (lowerName.endsWith('.zip')) {
    await execFileAsync('unzip', ['-q', '-o', archivePath, '-d', destDir], {
      timeout: 120 * 1000,
      maxBuffer: 8 * 1024 * 1024,
    });
    return;
  }
  if (lowerName.endsWith('.tar.gz') || lowerName.endsWith('.tgz')) {
    await execFileAsync('tar', ['-xzf', archivePath, '-C', destDir], {
      timeout: 120 * 1000,
      maxBuffer: 8 * 1024 * 1024,
    });
    return;
  }
  throw badRequest('Поддерживаются архивы .zip и .tar.gz');
}

/** Если в архиве один корневой каталог — используем его как корень пакета. */
async function locateRoot(dir) {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const visible = entries.filter((e) => e.name !== '__MACOSX');
  if (visible.length === 1 && visible[0].isDirectory()) {
    return path.join(dir, visible[0].name);
  }
  return dir;
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

router.get(
  '/status',
  auth,
  adminOnly,
  asyncHandler(async (_req, res) => {
    res.json({ version: APP_VERSION, app_root: APP_ROOT });
  })
);

router.post(
  '/check',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    const config = getUpdateConfig(); // fail-closed
    const base = normalizeBase(req.body?.url);
    const token = String(req.body?.token || '').trim();
    if (!base) throw badRequest('Укажите адрес маркета');
    if (!token) throw badRequest('Войдите в аккаунт маркета и повторите проверку');
    requireConfirm(req);
    await assertSafeMarketUrl(base, config.hosts);

    const data = await storeGet(base, '/api/store/cms/latest', token, config);
    const release = data?.release || null;
    if (!release) {
      return res.json({
        current_version: APP_VERSION,
        update_available: false,
        release: null,
      });
    }
    const updateAvailable = compareVersions(release.version, APP_VERSION) > 0;
    res.json({
      current_version: APP_VERSION,
      update_available: updateAvailable,
      release,
    });
  })
);

router.post(
  '/apply',
  auth,
  adminOnly,
  asyncHandler(async (req, res) => {
    const config = getUpdateConfig(); // fail-closed
    const base = normalizeBase(req.body?.url);
    const token = String(req.body?.token || '').trim();
    if (!base) throw badRequest('Укажите адрес маркета');
    if (!token) throw badRequest('Войдите в аккаунт маркета и повторите установку');
    requireConfirm(req);
    await assertSafeMarketUrl(base, config.hosts);

    const latest = await storeGet(base, '/api/store/cms/latest', token, config);
    const release = latest?.release || null;
    if (!release) throw badRequest('В маркете нет опубликованного релиза CMS');

    const archiveName = release.file_name || 'cms-update.tar.gz';
    const downloadPath = release.download_url || `/api/store/download/${release.product_id}`;
    if (!downloadPath.startsWith('/') || downloadPath.includes('..') || downloadPath.includes('//')) {
      throw badRequest('Некорректный путь скачивания релиза');
    }

    const workDir = path.join(TMP_ROOT, `update-${stamp()}`);
    const archivePath = path.join(workDir, archiveName.replace(/[^\w.\-()+ ]+/g, '_'));
    const extractDir = path.join(workDir, 'extract');
    await fsp.mkdir(workDir, { recursive: true });

    let backupDir = '';
    try {
      // 1. Скачиваем архив. Подпись проверяется ДО любой распаковки/копирования.
      const dlRes = await marketFetch(`${base}${downloadPath}`, token);
      const buffer = Buffer.from(await dlRes.arrayBuffer());
      if (!dlRes.ok) {
        let message = `Не удалось скачать релиз (${dlRes.status})`;
        try {
          const data = JSON.parse(buffer.toString('utf8'));
          message = data?.error || message;
        } catch {
          /* ignore */
        }
        throw new Error(message);
      }
      verifyMarketSignature(dlRes, buffer, config.secret, 'download');
      if (release.sha256) {
        const digest = crypto.createHash('sha256').update(buffer).digest('hex');
        if (digest !== String(release.sha256).toLowerCase()) {
          throw badRequest('Контрольная сумма архива не совпала');
        }
      }
      if (buffer.length === 0) throw new Error('Архив релиза пуст');
      if (buffer.length > MAX_ARCHIVE_BYTES) throw new Error('Архив релиза слишком большой');
      await fsp.writeFile(archivePath, buffer);

      // 2. Распаковываем.
      await extractArchive(archivePath, extractDir, archiveName.toLowerCase());
      const sourceRoot = await locateRoot(extractDir);

      // 3. Резервная копия текущего кода (без данных и зависимостей).
      backupDir = path.join(BACKUP_ROOT, `update-${stamp()}`);
      await fsp.mkdir(backupDir, { recursive: true });
      await fsp.cp(APP_ROOT, backupDir, {
        recursive: true,
        filter: copyFilter(APP_ROOT),
      });

      // 4. Копируем новый код поверх, не трогая защищённые пути.
      await fsp.cp(sourceRoot, APP_ROOT, {
        recursive: true,
        force: true,
        filter: copyFilter(sourceRoot),
      });

      // 5. Миграции.
      const envPath = path.join(APP_ROOT, 'server', '.env');
      const migrateEnv = { ...process.env };
      if (fs.existsSync(envPath)) migrateEnv.DOTENV_CONFIG_PATH = envPath;
      const migrate = await execFileAsync(
        process.execPath,
        [path.join(APP_ROOT, 'server', 'migrate.js')],
        { cwd: APP_ROOT, env: migrateEnv, timeout: 180 * 1000, maxBuffer: 8 * 1024 * 1024 }
      ).catch((err) => {
        const output = `${err.stdout || ''}${err.stderr || ''}`.trim();
        throw new Error(output || err.message || 'Миграции не выполнились');
      });

      const migrationLog = String(migrate.stdout || '').trim().split('\n').slice(-12).join('\n');

      res.json({
        status: 'applied',
        from_version: APP_VERSION,
        to_version: release.version,
        backup: path.relative(APP_ROOT, backupDir).split(path.sep).join('/'),
        migrations: migrationLog || 'ok',
        restart: 'scheduled',
      });

      // 6. Перезапуск после ответа: pm2 завершит текущий процесс.
      const pm2Name = process.env.UPDATE_PM2_NAME || 'board-api';
      setTimeout(() => {
        const child = execFile('pm2', ['restart', pm2Name], { cwd: APP_ROOT }, () => {});
        child.unref?.();
      }, 400);
    } catch (err) {
      // Откатываем код из резервной копии, если она уже создана.
      if (backupDir && fs.existsSync(backupDir)) {
        try {
          await fsp.cp(backupDir, APP_ROOT, {
            recursive: true,
            force: true,
            filter: copyFilter(backupDir),
          });
        } catch {
          /* откат — best effort */
        }
      }
      throw err;
    } finally {
      fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  })
);

export { APP_VERSION, compareVersions };
export default router;
