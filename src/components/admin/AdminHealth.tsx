import { useCallback, useEffect, useState } from 'react';
import { Activity, Database, HardDrive, MemoryStick, RefreshCw, Server, Upload } from 'lucide-react';
import { fetchAdminHealth, type AdminHealthData } from '@/lib/api';
import { getErrorMessage } from '@/lib/utils';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Б';
  const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** i;
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d) return `${d} д ${h} ч`;
  if (h) return `${h} ч ${m} мин`;
  return `${m} мин`;
}

const LEVEL_STYLE: Record<string, { dot: string; text: string }> = {
  ok: { dot: 'var(--success)', text: 'var(--success)' },
  info: { dot: 'var(--primary)', text: 'var(--text)' },
  warn: { dot: 'var(--warning)', text: 'var(--warning)' },
  crit: { dot: 'var(--error)', text: 'var(--error)' },
};

function Gauge({ label, percent, hint }: { label: string; percent: number | null; hint?: string }) {
  const value = percent ?? 0;
  const color = value > 95 ? 'var(--error)' : value > 85 ? 'var(--warning)' : 'var(--primary)';
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
        <span style={{ color: 'var(--muted)' }}>{label}</span>
        <strong style={{ color }}>{percent == null ? '—' : `${value}%`}</strong>
      </div>
      <div
        style={{ height: 8, borderRadius: 99, background: 'var(--container)', overflow: 'hidden' }}
        role="progressbar"
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div style={{ width: `${Math.min(100, value)}%`, height: '100%', borderRadius: 99, background: color }} />
      </div>
      {hint && <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>{hint}</p>}
    </div>
  );
}

/**
 * Health-центр админки: нагрузка, память, диск, БД, загрузки и
 * автоматические рекомендации по настройке сервера.
 */
export function AdminHealth() {
  const [data, setData] = useState<AdminHealthData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await fetchAdminHealth());
    } catch (e) {
      setError(getErrorMessage(e, 'Не удалось получить состояние системы'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const diskPct = data?.system.disk
    ? Math.round((data.system.disk.used / data.system.disk.total) * 100)
    : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ fontSize: 20 }}>Состояние системы</h2>
          <p style={{ color: 'var(--muted)', fontSize: 13 }}>
            Нагрузка сервера, объём файлов и базы данных, рекомендации по настройке.
          </p>
        </div>
        <button type="button" className="btn btn-outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={16} className={loading ? 'animate-spin' : undefined} />
          Обновить
        </button>
      </div>

      {error && <p className="ok-field-error">{error}</p>}

      {!data && loading && (
        <div className="ok-form-card" style={{ color: 'var(--muted)' }}>Собираем метрики…</div>
      )}

      {data && (
        <>
          <div
            style={{
              display: 'grid',
              gap: 14,
              gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            }}
          >
            <div className="ok-form-card" style={{ margin: 0 }}>
              <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
                <MemoryStick size={16} style={{ color: 'var(--primary)' }} /> Память
              </h3>
              <Gauge
                label="Занято"
                percent={data.system.memory.used_pct}
                hint={`${formatBytes(data.system.memory.total - data.system.memory.free)} из ${formatBytes(data.system.memory.total)} · процесс ${formatBytes(data.system.memory.rss)}`}
              />
            </div>

            <div className="ok-form-card" style={{ margin: 0 }}>
              <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
                <HardDrive size={16} style={{ color: 'var(--primary)' }} /> Диск
              </h3>
              <Gauge
                label="Занято"
                percent={diskPct}
                hint={
                  data.system.disk
                    ? `свободно ${formatBytes(data.system.disk.free)} из ${formatBytes(data.system.disk.total)}`
                    : 'нет данных'
                }
              />
            </div>

            <div className="ok-form-card" style={{ margin: 0 }}>
              <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
                <Database size={16} style={{ color: 'var(--primary)' }} /> База данных
              </h3>
              <p style={{ fontSize: 22, fontWeight: 700 }}>{formatBytes(data.db.size)}</p>
              <p style={{ fontSize: 12, color: 'var(--muted)' }}>
                {data.db.version} · соединений {data.db.connections}/{data.db.max_connections}
              </p>
            </div>

            <div className="ok-form-card" style={{ margin: 0 }}>
              <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
                <Upload size={16} style={{ color: 'var(--primary)' }} /> Загрузки
              </h3>
              <p style={{ fontSize: 22, fontWeight: 700 }}>{formatBytes(data.uploads_bytes)}</p>
              <p style={{ fontSize: 12, color: 'var(--muted)' }}>медиа пользователей в server/uploads</p>
            </div>

            <div className="ok-form-card" style={{ margin: 0 }}>
              <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
                <Server size={16} style={{ color: 'var(--primary)' }} /> Сервер
              </h3>
              <p style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.7 }}>
                {data.system.platform} · {data.system.arch} · {data.system.cpus} CPU
                <br />
                Нагрузка: {data.system.load.map((n) => n.toFixed(2)).join(' / ')}
                <br />
                Аптайм сервера: {formatUptime(data.system.uptime_os)} · приложения: {formatUptime(data.system.uptime_process)}
                <br />
                Node {data.system.node}
              </p>
            </div>
          </div>

          <div className="ok-form-card" style={{ margin: 0 }}>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
              <Activity size={16} style={{ color: 'var(--primary)' }} /> Рекомендации
            </h3>
            <ul style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
              {data.recommendations.map((r, i) => {
                const style = LEVEL_STYLE[r.level] ?? LEVEL_STYLE.info;
                return (
                  <li key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 13 }}>
                    <span
                      aria-hidden="true"
                      style={{
                        width: 8, height: 8, borderRadius: '50%', marginTop: 5,
                        flexShrink: 0, background: style.dot,
                      }}
                    />
                    <span style={{ color: style.text }}>{r.text}</span>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="ok-form-card" style={{ margin: 0 }}>
            <h3 style={{ fontSize: 14 }}>Самые большие таблицы</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
              {data.db.top_tables.map((t) => (
                <div key={t.name} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                  <code style={{ color: 'var(--text)' }}>{t.name}</code>
                  <span style={{ color: 'var(--muted)' }}>{formatBytes(t.size)}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
