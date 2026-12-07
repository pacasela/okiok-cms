// ---------------------------------------------------------------------------
// Серверный транскодинг видео.
//
// Зачем: пользователи грузят ролики прямо с телефона — 20–30 МБ на 30 секунд,
// часто HEVC/с поворотом, которые браузер не воспроизводит. Такое видео
// тормозит ленту шопсов и ест мобильный трафик.
//
// Что делает воркер:
//   1. ffprobe — длительность/размер/ориентация;
//   2. ffmpeg — H.264 720p (MP4 с faststart) + постер;
//   3. HLS (те же 720p, нарезка по 4 секунды) для быстрого старта;
//   4. подставляет готовые URL в user_stories / company_stories /
//      attachments / listings, где встречался исходный файл.
//
// Всё асинхронно: загрузка отвечает сразу, transcoding идёт в фоне.
// Один воркер на процесс, один ролик за раз — на 2 vCPU это разумный предел.
// ---------------------------------------------------------------------------
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pool from '../db.js';
import { uploadDir } from '../middleware.js';

const SITE = process.env.PUBLIC_SITE_URL || 'https://okiok.ru';
const VIDEO_DIR = path.join(uploadDir, 'video');

// Ограничения: защита от «залил 500 МБ и занял сервер на час».
const MAX_DURATION_SEC = 300;
const MAX_SOURCE_BYTES = 200 * 1024 * 1024;
const FFMPEG_TIMEOUT_MS = 15 * 60 * 1000;
const WORKER_INTERVAL_MS = 15 * 1000;

const VIDEO_EXT = /\.(mp4|m4v|mov|webm|ogv|avi|mkv)$/i;

let ffmpegChecked = false;
let ffmpegAvailable = false;

function checkFfmpeg() {
  if (ffmpegChecked) return ffmpegAvailable;
  ffmpegChecked = true;
  try {
    const res = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 10000 });
    ffmpegAvailable = res.status === 0;
  } catch {
    ffmpegAvailable = false;
  }
  if (!ffmpegAvailable) {
    console.warn('[transcode] ffmpeg не найден — видео будет отдаваться как есть');
  }
  return ffmpegAvailable;
}

let niceAvailable = null;
function canNice() {
  if (niceAvailable !== null) return niceAvailable;
  try {
    niceAvailable = spawnSync('nice', ['-n', '10', 'true'], { stdio: 'ignore', timeout: 5000 }).status === 0;
  } catch {
    niceAvailable = false;
  }
  return niceAvailable;
}

function run(cmd, args, timeoutMs = FFMPEG_TIMEOUT_MS) {
  // Перекодирование не должно «съедать» оба ядра у веб-сервера:
  // запускаем ffmpeg с пониженным приоритетом.
  const useNice = cmd === 'ffmpeg' && canNice();
  const bin = useNice ? 'nice' : cmd;
  const argv = useNice ? ['-n', '10', cmd, ...args] : args;
  return new Promise((resolve, reject) => {
    const child = spawn(bin, argv, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stderr.on('data', (d) => {
      // Держим только хвост: ffmpeg любит писать много.
      stderr = (stderr + d.toString()).slice(-4000);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (killed) return reject(new Error('ffmpeg timeout'));
      if (code !== 0) return reject(new Error(`ffmpeg exit ${code}: ${stderr.slice(-500)}`));
      resolve();
    });
  });
}

function probe(filePath) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffprobe', [
      '-v', 'error',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      filePath,
    ]);
    let out = '';
    let stderr = '';
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffprobe exit ${code}: ${stderr.slice(-300)}`));
      try {
        const data = JSON.parse(out);
        const video = (data.streams || []).find((s) => s.codec_type === 'video');
        if (!video) return reject(new Error('в файле нет видеодорожки'));
        resolve({
          duration: Number(data.format?.duration || video.duration || 0),
          width: Number(video.width || 0),
          height: Number(video.height || 0),
          hasAudio: (data.streams || []).some((s) => s.codec_type === 'audio'),
        });
      } catch (e) {
        reject(e);
      }
    });
  });
}

/** Очередь: ставит видео в обработку. Возвращает задачу или null. */
export async function enqueueVideoTranscode({ filePath, url, mimetype }) {
  if (!checkFfmpeg()) return null;
  if (!VIDEO_EXT.test(filePath)) return null;

  // .webm/.ogv бывают и видео, и аудио (голосовые сообщения). Без явного
  // video/* такие файлы не транскодируем — иначе воркер падает с
  // «в файле нет видеодорожки».
  const mime = String(mimetype || '').toLowerCase();
  if (mime.startsWith('audio/')) return null;
  if (!mime.startsWith('video/') && /\.(webm|ogv)$/i.test(filePath)) return null;

  let size = 0;
  try {
    size = fs.statSync(filePath).size;
  } catch {
    return null;
  }

  const abs = /^https?:\/\//i.test(url) ? url : `${SITE}${url}`;
  try {
    const { rows } = await pool.query(
      `INSERT INTO video_transcode_jobs (source_path, source_url, source_url_abs, source_bytes)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING
       RETURNING *`,
      [filePath, url, abs, size]
    );
    if (rows[0]) {
      console.log(`[transcode] в очередь: ${path.basename(filePath)} (${Math.round(size / 1024 / 1024)} МБ)`);
      // Не ждём: следующий тик воркера подхватит задачу.
      setTimeout(() => { tick().catch(() => {}); }, 50);
    }
    return rows[0] || null;
  } catch (err) {
    console.error('[transcode] не удалось создать задачу:', err.message);
    return null;
  }
}

async function claimJob() {
  const { rows } = await pool.query(
    `WITH next AS (
       SELECT id FROM video_transcode_jobs
        WHERE status = 'queued'
        ORDER BY created_at
        LIMIT 1
        FOR UPDATE SKIP LOCKED
     )
     UPDATE video_transcode_jobs j
        SET status = 'processing', started_at = now(), updated_at = now(), attempts = j.attempts + 1
       FROM next
      WHERE j.id = next.id
      RETURNING j.*`
  );
  return rows[0] || null;
}

async function finishJob(id, patch) {
  await pool.query(
    `UPDATE video_transcode_jobs
        SET status = $2, error = $3, output_url = $4, hls_url = $5, poster_url = $6,
            duration_seconds = $7, width = $8, height = $9, output_bytes = $10,
            finished_at = now(), updated_at = now()
      WHERE id = $1`,
    [
      id,
      patch.status,
      patch.error ?? null,
      patch.outputUrl ?? null,
      patch.hlsUrl ?? null,
      patch.posterUrl ?? null,
      patch.duration ?? null,
      patch.width ?? null,
      patch.height ?? null,
      patch.outputBytes ?? null,
    ]
  );
}

async function applyResult(job, { outputUrl, hlsUrl, posterUrl }) {
  const rel = job.source_url;
  const abs = job.source_url_abs;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE user_stories
          SET media_url = $1,
              hls_url = $2,
              cover_image = CASE WHEN COALESCE(cover_image, '') = '' THEN $3 ELSE cover_image END
        WHERE media_type = 'video' AND (media_url = $4 OR media_url = $5)`,
      [outputUrl, hlsUrl, posterUrl, rel, abs]
    );
    await client.query(
      `UPDATE company_stories
          SET media_url = $1,
              hls_url = $2,
              cover_image = CASE WHEN COALESCE(cover_image, '') = '' THEN $3 ELSE cover_image END
        WHERE media_type = 'video' AND (media_url = $4 OR media_url = $5)`,
      [outputUrl, hlsUrl, posterUrl, rel, abs]
    );
    await client.query(
      `UPDATE attachments SET file_path = $1 WHERE file_path = $2 OR file_path = $3`,
      [outputUrl, rel, abs]
    );
    await client.query(
      `UPDATE listings SET video_url = $1 WHERE video_url = $2 OR video_url = $3`,
      [outputUrl, rel, abs]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function processJob(job) {
  const started = Date.now();
  const outDir = path.join(VIDEO_DIR, job.id);
  let applied = false;
  try {
    if (!fs.existsSync(job.source_path)) throw new Error('исходный файл не найден');
    if (Number(job.source_bytes) > MAX_SOURCE_BYTES) {
      await finishJob(job.id, {
        status: 'skipped',
        error: `файл больше ${Math.round(MAX_SOURCE_BYTES / 1024 / 1024)} МБ`,
      });
      return;
    }

    const info = await probe(job.source_path);
    if (!info.duration || info.duration > MAX_DURATION_SEC) {
      await finishJob(job.id, {
        status: 'skipped',
        error: `длительность ${Math.round(info.duration || 0)} c > ${MAX_DURATION_SEC} c`,
        duration: info.duration,
      });
      return;
    }

    fs.mkdirSync(outDir, { recursive: true });
    const mp4 = path.join(outDir, '720.mp4');
    const poster = path.join(outDir, 'poster.jpg');
    const hlsPlaylist = path.join(outDir, 'index.m3u8');

    // Ограничиваем длинную сторону 720p: для вертикальных шортсов это
    // 720×1280, для горизонтальных — 1280×720. Не растягиваем маленькие.
    const portrait = info.height >= info.width;
    const scale = portrait
      ? `scale=${Math.max(2, Math.min(720, info.width) & ~1)}:-2`
      : `scale=-2:${Math.max(2, Math.min(720, info.height) & ~1)}`;

    await run('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', job.source_path,
      '-vf', `${scale},format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
      '-profile:v', 'high', '-level', '4.0',
      '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
      '-movflags', '+faststart',
      mp4,
    ]);

    await run('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-ss', '0', '-i', mp4,
      '-frames:v', '1',
      '-vf', 'scale=-2:720',
      '-q:v', '3',
      poster,
    ]);

    // HLS без повторного кодирования: сегменты из готового 720p.
    await run('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', mp4,
      '-c', 'copy',
      '-f', 'hls',
      '-hls_time', '4',
      '-hls_playlist_type', 'vod',
      '-hls_flags', 'independent_segments',
      '-hls_segment_filename', path.join(outDir, 'seg_%03d.ts'),
      hlsPlaylist,
    ]);

    const outBytes = fs.statSync(mp4).size;
    const outputUrl = `/uploads/video/${job.id}/720.mp4`;
    const hlsUrl = `/uploads/video/${job.id}/index.m3u8`;
    const posterUrl = `/uploads/video/${job.id}/poster.jpg`;

    await applyResult(job, { outputUrl, hlsUrl, posterUrl });
    applied = true;
    await finishJob(job.id, {
      status: 'done',
      outputUrl,
      hlsUrl,
      posterUrl,
      duration: info.duration,
      width: info.width,
      height: info.height,
      outputBytes: outBytes,
    });

    console.log(
      `[transcode] готово ${path.basename(job.source_path)}: ` +
        `${Math.round(Number(job.source_bytes) / 1024 / 1024)} МБ → ${Math.round(outBytes / 1024 / 1024)} МБ ` +
        `за ${Math.round((Date.now() - started) / 1000)} c`
    );
  } catch (err) {
    console.error('[transcode] ошибка:', err.message);
    // Частичные файлы не оставляем: они занимают место и путают.
    // Но если БД уже ссылается на готовые файлы (applyResult прошёл),
    // удалять их нельзя — иначе останется битая ссылка.
    if (!applied) {
      try {
        fs.rmSync(outDir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
    await finishJob(job.id, { status: 'failed', error: String(err.message || err).slice(0, 1000) });
  }
}

let running = false;
let bootResetDone = false;

export async function tick() {
  if (running) return;
  running = true;
  try {
    // После рестарта процесса «processing»-задачи осиротели: воркер один,
    // значит их можно смело вернуть в очередь (иначе ждали бы 30 минут).
    if (!bootResetDone) {
      bootResetDone = true;
      await pool.query(
        `UPDATE video_transcode_jobs SET status = 'queued', updated_at = now()
          WHERE status = 'processing'`
      );
    }
    let job;
    while ((job = await claimJob())) {
      await processJob(job);
    }
  } catch (err) {
    console.error('[transcode] воркер:', err.message);
  } finally {
    running = false;
  }
}

export function startVideoWorker() {
  if (!checkFfmpeg()) return null;
  fs.mkdirSync(VIDEO_DIR, { recursive: true });
  const timer = setInterval(() => { tick().catch(() => {}); }, WORKER_INTERVAL_MS);
  if (timer.unref) timer.unref();
  // Первый проход — сразу после старта.
  setTimeout(() => { tick().catch(() => {}); }, 2000);
  console.log('[transcode] воркер запущен');
  return timer;
}
