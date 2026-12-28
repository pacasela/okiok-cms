import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Приватные вложения (файлы чатов): лежат вне публичного /uploads и
 * отдаются только по подписанной ссылке с ограниченным сроком.
 *
 * Стабильный путь в БД:  /api/upload/private/<name>
 * Ссылка для клиента:    /api/upload/private/<name>?exp=...&sig=...
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const PRIVATE_DIR =
  process.env.PRIVATE_UPLOAD_DIR || path.join(__dirname, '..', 'private-uploads');

fs.mkdirSync(PRIVATE_DIR, { recursive: true });

const SECRET = process.env.PRIVATE_FILES_SECRET || process.env.JWT_SECRET || '';
export const PRIVATE_URL_PREFIX = '/api/upload/private/';

/** Переносит загруженный файл в приватную папку. */
export function storePrivateFile(sourcePath, originalName, ownerId = null) {
  const ext = path.extname(String(originalName || '')).toLowerCase().slice(0, 12);
  const id = crypto.randomUUID();
  // Для документов верификации префикс владельца позволяет проверить доступ
  // по сессии без отдельной таблицы метаданных.
  const name = ownerId ? `${String(ownerId)}-${id}${ext}` : `${id}${ext}`;
  const destination = path.join(PRIVATE_DIR, name);
  fs.renameSync(sourcePath, destination);
  return { name, storedPath: `${PRIVATE_URL_PREFIX}${name}` };
}

/** Абсолютный путь к приватному файлу (без path traversal). */
export function privateFilePath(name) {
  const raw = String(name || '');
  const safe = path.basename(raw);
  if (!safe || safe !== raw) return null;
  return path.join(PRIVATE_DIR, safe);
}

/** Превращает стабильный путь в подписанную ссылку (по умолчанию на час). */
export function signPrivatePath(stored, ttlSeconds = 24 * 60 * 60) {
  const value = String(stored || '');
  if (!value.startsWith(PRIVATE_URL_PREFIX)) return value;
  if (!SECRET) return value;
  const name = value.slice(PRIVATE_URL_PREFIX.length);
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = crypto.createHmac('sha256', SECRET).update(`${name}.${exp}`).digest('hex');
  return `${PRIVATE_URL_PREFIX}${encodeURIComponent(name)}?exp=${exp}&sig=${sig}`;
}

/** Подписывает список документов (для мобильной админки, открывающей URL извне). */
export function signDocumentList(documents, ttlSeconds = 10 * 60) {
  if (!Array.isArray(documents)) return documents;
  return documents.map((doc) => (typeof doc === 'string' ? signPrivatePath(doc, ttlSeconds) : doc));
}

/** Проверка подписи и срока действия ссылки. */
export function verifyPrivateSignature(name, exp, sig) {
  if (!SECRET) return false;
  const expires = Number(exp);
  if (!Number.isFinite(expires) || expires < Math.floor(Date.now() / 1000)) return false;
  const expected = crypto.createHmac('sha256', SECRET).update(`${name}.${expires}`).digest('hex');
  const received = Buffer.from(String(sig || ''));
  const wanted = Buffer.from(expected);
  return received.length === wanted.length && crypto.timingSafeEqual(received, wanted);
}
