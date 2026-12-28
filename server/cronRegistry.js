/**
 * Реестр фоновых задач (крон-менеджер админки).
 *
 * Задачи регистрируются при старте приложения (app.js) вместе с их
 * таймерами. Реестр даёт админке список задач, время последнего запуска
 * в текущей сессии и ручной запуск «сейчас» без SSH.
 *
 * Состояние хранится в памяти процесса: после перезапуска сервиса
 * lastRunAt снова пустой — это нормально, задачи перезапускаются сами.
 */
const jobs = new Map();

export function registerCronJob({ id, title, description = '', intervalMs = null, run }) {
  if (!id || typeof run !== 'function') return;
  jobs.set(id, {
    id,
    title,
    description,
    intervalMs,
    run,
    running: false,
    lastRunAt: null,
    lastDurationMs: null,
    lastResult: null,
    lastError: null,
  });
}

/** Публичное (для админки) описание задач без самих функций. */
export function listCronJobs() {
  return [...jobs.values()].map(({ run, ...rest }) => rest);
}

/**
 * Ручной запуск задачи. Возвращает { id, ok, durationMs, result|error }
 * или null, если задачи с таким id нет. Повторный запуск во время
 * выполнения не дублируется.
 */
export async function runCronJob(id) {
  const job = jobs.get(id);
  if (!job) return null;
  if (job.running) return { id, ok: false, skipped: true, error: 'Задача уже выполняется' };

  job.running = true;
  const started = Date.now();
  try {
    const result = await job.run();
    job.lastResult = result === undefined ? null : JSON.parse(JSON.stringify(result));
    job.lastError = null;
    return { id, ok: true, durationMs: Date.now() - started, result: job.lastResult };
  } catch (err) {
    job.lastError = err?.message || String(err);
    return { id, ok: false, durationMs: Date.now() - started, error: job.lastError };
  } finally {
    job.running = false;
    job.lastRunAt = new Date().toISOString();
    job.lastDurationMs = Date.now() - started;
  }
}
