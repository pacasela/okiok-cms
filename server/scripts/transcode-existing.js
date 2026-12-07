// ---------------------------------------------------------------------------
// Разовая (но идемпотентная) обработка уже загруженных видео.
//
// Сканирует ссылки в БД, находит локальные файлы в uploads и ставит их в
// очередь транскодинга. Уже перекодированные (/uploads/video/...) пропускает,
// поэтому скрипт можно запускать повторно.
//
// Запуск: npm run transcode:existing
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import pool from '../db.js';
import { uploadDir } from '../middleware.js';
import { enqueueVideoTranscode, tick } from '../media/transcode.js';

const VIDEO_RE = /\.(mp4|m4v|mov|webm|ogv|avi|mkv)$/i;

function toLocalPath(url) {
  if (!url) return null;
  const clean = String(url).replace(/^https?:\/\/[^/]+/i, '');
  if (!clean.startsWith('/uploads/')) return null;
  const rel = clean.slice('/uploads/'.length);
  // Защита от выхода за пределы uploads.
  const resolved = path.resolve(uploadDir, rel);
  if (!resolved.startsWith(path.resolve(uploadDir) + path.sep)) return null;
  return resolved;
}

async function collectUrls() {
  const urls = new Set();
  const queries = [
    'SELECT media_url AS u FROM user_stories WHERE media_url IS NOT NULL',
    'SELECT media_url AS u FROM company_stories WHERE media_url IS NOT NULL',
    'SELECT file_path AS u FROM attachments WHERE file_path IS NOT NULL',
    'SELECT video_url AS u FROM listings WHERE video_url IS NOT NULL AND video_url <> \'\'',
  ];
  for (const sql of queries) {
    const { rows } = await pool.query(sql);
    for (const r of rows) if (r.u) urls.add(r.u);
  }
  return urls;
}

async function main() {
  const urls = await collectUrls();
  let queued = 0;
  let skipped = 0;

  for (const url of urls) {
    if (!VIDEO_RE.test(url)) continue;
    // Уже перекодированные файлы не трогаем.
    if (url.includes('/uploads/video/')) continue;
    const local = toLocalPath(url);
    if (!local || !fs.existsSync(local)) {
      console.log(`[skip] файл не найден: ${url}`);
      skipped++;
      continue;
    }
    const job = await enqueueVideoTranscode({ filePath: local, url });
    if (job) queued++;
    else skipped++;
  }

  console.log(`[transcode:existing] в очередь: ${queued}, пропущено: ${skipped}`);
  if (queued === 0) {
    await pool.end();
    return;
  }

  // Обрабатываем очередь до конца.
  for (;;) {
    await tick();
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM video_transcode_jobs WHERE status IN ('queued','processing')`
    );
    if (!rows[0].n) break;
    await new Promise((r) => setTimeout(r, 2000));
  }

  const { rows } = await pool.query(
    `SELECT status, count(*)::int AS n FROM video_transcode_jobs GROUP BY status ORDER BY status`
  );
  console.log('[transcode:existing] итог:', rows);
  await pool.end();
}

main().catch(async (err) => {
  console.error('[transcode:existing] ошибка:', err);
  try { await pool.end(); } catch { /* ignore */ }
  process.exit(1);
});
