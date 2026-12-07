-- ---------------------------------------------------------------------------
-- 066: серверный транскодинг видео (H.264 720p + HLS)
--
-- Загруженные пользователями ролики приходили «как есть»: 20–30 МБ на
-- 30 секунд, часто с кодеком/поворотом, которые не переваривает браузер.
-- Теперь каждый видеофайл ставится в очередь на перекодирование в
-- H.264 720p (MP4 с faststart) и HLS, а готовые URL подставляются в
-- существующие записи.
-- ---------------------------------------------------------------------------

ALTER TABLE user_stories ADD COLUMN IF NOT EXISTS hls_url text;
ALTER TABLE company_stories ADD COLUMN IF NOT EXISTS hls_url text;

CREATE TABLE IF NOT EXISTS video_transcode_jobs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Исходник: путь на диске и публичный URL (относительный и абсолютный
  -- варианты нужны, потому что старые записи хранят '/uploads/...', а
  -- новые — 'https://okiok.ru/uploads/...').
  source_path      text NOT NULL,
  source_url       text NOT NULL,
  source_url_abs   text,
  status           text NOT NULL DEFAULT 'queued', -- queued|processing|done|failed|skipped
  attempts         int NOT NULL DEFAULT 0,
  error            text,
  output_url       text,
  hls_url          text,
  poster_url       text,
  duration_seconds numeric,
  width            int,
  height           int,
  source_bytes     bigint,
  output_bytes     bigint,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  started_at       timestamptz,
  finished_at      timestamptz
);

CREATE INDEX IF NOT EXISTS idx_video_transcode_status
  ON video_transcode_jobs (status, created_at);

CREATE INDEX IF NOT EXISTS idx_video_transcode_source
  ON video_transcode_jobs (source_url);

-- Не создавать дубли задач на один и тот же файл, пока он не обработан.
CREATE UNIQUE INDEX IF NOT EXISTS uq_video_transcode_pending
  ON video_transcode_jobs (source_url)
  WHERE status IN ('queued', 'processing');
