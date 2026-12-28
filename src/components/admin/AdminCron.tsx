import { useCallback, useEffect, useState } from 'react';
import { Clock, Play, RefreshCw } from 'lucide-react';
import { fetchAdminCronJobs, runAdminCronJob, type AdminCronJob } from '@/lib/api';
import { formatDate, getErrorMessage } from '@/lib/utils';

function formatInterval(ms: number | null): string {
  if (!ms) return 'вручную';
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `каждые ${minutes} мин`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? 'каждый час' : `каждые ${hours} ч`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'раз в сутки' : `каждые ${days} дн`;
}

function resultPreview(value: unknown): string {
  if (value == null) return '—';
  try {
    const text = JSON.stringify(value);
    return text.length > 140 ? `${text.slice(0, 140)}…` : text;
  } catch {
    return String(value);
  }
}

/**
 * Крон-менеджер админки: фоновые задачи сервера, время последнего запуска
 * и ручной запуск без SSH. Сами таймеры живут в app.js.
 */
export function AdminCron() {
  const [jobs, setJobs] = useState<AdminCronJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [runningId, setRunningId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setJobs(await fetchAdminCronJobs());
    } catch (e) {
      setError(getErrorMessage(e, 'Не удалось загрузить задачи'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(job: AdminCronJob) {
    setRunningId(job.id);
    try {
      const result = await runAdminCronJob(job.id);
      if (result.skipped) setError(`«${job.title}» уже выполняется`);
      else if (!result.ok) setError(`«${job.title}»: ${result.error ?? 'ошибка'}`);
      else setError('');
    } catch (e) {
      setError(getErrorMessage(e, 'Не удалось запустить задачу'));
    } finally {
      setRunningId(null);
      void load();
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ fontSize: 20 }}>Планировщик</h2>
          <p style={{ color: 'var(--muted)', fontSize: 13 }}>
            Фоновые задачи сервера: состояние и ручной запуск без SSH.
          </p>
        </div>
        <button type="button" className="btn btn-outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={16} className={loading ? 'animate-spin' : undefined} />
          Обновить
        </button>
      </div>

      {error && <p className="ok-field-error">{error}</p>}

      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
        {jobs.map((job) => (
          <div key={job.id} className="ok-form-card" style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
              <Clock size={16} style={{ color: 'var(--primary)' }} /> {job.title}
            </h3>
            <p style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.55 }}>{job.description}</p>
            <p style={{ fontSize: 12, color: 'var(--muted)' }}>
              Период: <strong style={{ color: 'var(--text)' }}>{formatInterval(job.intervalMs)}</strong>
              <br />
              Последний запуск: {job.lastRunAt ? `${formatDate(job.lastRunAt)} (${job.lastDurationMs ?? 0} мс)` : 'ещё не было в этой сессии'}
            </p>
            {job.lastResult != null && (
              <code style={{ fontSize: 11, color: 'var(--muted)', wordBreak: 'break-all' }}>
                {resultPreview(job.lastResult)}
              </code>
            )}
            {job.lastError && <p className="ok-field-error">{job.lastError}</p>}
            <button
              type="button"
              className="btn btn-tonal"
              style={{ alignSelf: 'flex-start', height: 34, padding: '0 14px', fontSize: 12.5 }}
              disabled={runningId === job.id || job.running}
              onClick={() => void run(job)}
            >
              <Play size={14} />
              {runningId === job.id || job.running ? 'Выполняется…' : 'Запустить сейчас'}
            </button>
          </div>
        ))}
        {!loading && jobs.length === 0 && (
          <div className="ok-form-card" style={{ color: 'var(--muted)' }}>Задачи не зарегистрированы.</div>
        )}
      </div>
    </div>
  );
}
