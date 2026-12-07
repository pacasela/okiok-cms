import type { LegacyAny, LegacyAnyArray } from '@/lib/legacyTypes';
import { useEffect, useState, useCallback } from 'react';
import { toast } from '@/components/Toast';
import { OkModal } from '@/components/ui/OkModal';
import { useAuth } from '@/lib/auth';
import { useSEO } from '@/lib/seo';
import {
  fetchParserSettings, saveParserSettings, toggleParser,
  runParserNow, stopParser, fetchParserStatus,
  fetchParserLogs, fetchParserStats, fetchParserImported, fetchParserAccounts,
  fetchAdminRegions, createRegion, updateAdminRegion, deleteAdminRegion,
  createCity, updateAdminCity, deleteAdminCity,
  type Region,
} from '@/lib/api';
import { cn, formatDate } from '@/lib/utils';
import { safeExternalUrl } from '@/lib/url';
import {
  Play, Square, Power, RotateCw, Save, Activity, AlertTriangle,
  Bot, ListChecks, Database, Eye, UserPlus, Plus, Trash2, Edit, MapPin, Check,
} from 'lucide-react';

const STATUS_LABELS: Record<string, string> = {
  stopped: 'Остановлен',
  running: 'Работает',
  paused: 'Пауза',
  error: 'Ошибка',
};

const STATUS_TONES: Record<string, { bg: string; color: string }> = {
  stopped: { bg: 'var(--container)', color: 'var(--muted)' },
  running: { bg: 'color-mix(in srgb, var(--success) 18%, transparent)', color: 'var(--success)' },
  paused: { bg: 'color-mix(in srgb, #b07800 18%, transparent)', color: '#b07800' },
  error: { bg: 'var(--error-bg)', color: 'var(--error)' },
};

const DEFAULT_CATEGORIES = ['auto', 'nedvizhimost', 'elektronika', 'bytovaya-tehnika'];

type ParserTab = 'status' | 'settings' | 'logs' | 'imported' | 'accounts';

export function AdminParserPage() {
  const { user, isAdmin } = useAuth();
  const [tab, setTab] = useState<ParserTab>('status');

  useSEO({ title: 'Парсер объявлений — Админ', noindex: true });

  if (!user || !isAdmin) {
    return (
      <div className="ok-panel" style={{ textAlign: 'center', padding: '48px 20px' }}>
        <AlertTriangle size={44} style={{ color: 'var(--error)', margin: '0 auto 14px' }} />
        <h1 style={{ fontSize: 26 }}>Доступ запрещён</h1>
        <p className="ok-muted" style={{ marginTop: 8 }}>Только для администраторов</p>
      </div>
    );
  }

  const tabs = [
    { key: 'status' as ParserTab, label: 'Статус', icon: Activity },
    { key: 'settings' as ParserTab, label: 'Настройки', icon: Bot },
    { key: 'logs' as ParserTab, label: 'Лог', icon: ListChecks },
    { key: 'imported' as ParserTab, label: 'Импортировано', icon: Database },
    { key: 'accounts' as ParserTab, label: 'Аккаунты', icon: UserPlus },
  ];

  return (
    <div>
      <div className="ok-page-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 13, minWidth: 0 }}>
          <span
            style={{
              width: 46,
              height: 46,
              flexShrink: 0,
              display: 'grid',
              placeItems: 'center',
              borderRadius: 14,
              background: 'var(--primary-container)',
              color: 'var(--on-container)',
            }}
          >
            <Bot size={22} />
          </span>
          <div style={{ minWidth: 0 }}>
            <p className="ok-eyebrow">Импорт</p>
            <h1 style={{ fontSize: 26 }}>Парсер объявлений</h1>
            <p>Источник dnr.red, расписание и журнал импорта</p>
          </div>
        </div>
      </div>

      <div className="ok-tabs" role="tablist" aria-label="Разделы парсера">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn('ok-chip', tab === t.key && 'selected')}
          >
            <t.icon size={15} /> {t.label}
          </button>
        ))}
      </div>

      {tab === 'status' && <ParserStatus onGoSettings={() => setTab('settings')} />}
      {tab === 'settings' && <ParserSettings />}
      {tab === 'logs' && <ParserLogs />}
      {tab === 'imported' && <ParserImported />}
      {tab === 'accounts' && <ParserAccounts />}
    </div>
  );
}

// =================== Status ===================
function ParserStatus({ onGoSettings }: { onGoSettings: () => void }) {
  const [status, setStatus] = useState<LegacyAny>(null);
  const [stats, setStats] = useState<LegacyAnyArray>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const [s, st] = await Promise.all([fetchParserStatus(), fetchParserStats(7)]);
      setStatus(s);
      setStats(st);
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Не удалось загрузить статус');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function runNow() {
    try {
      await runParserNow();
      toast.success('Команда запуска поставлена в очередь');
      setTimeout(load, 3000);
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Ошибка запуска');
    }
  }

  async function stopNow() {
    try {
      await stopParser();
      toast.success('Команда остановки поставлена в очередь');
      setTimeout(load, 3000);
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Ошибка остановки');
    }
  }

  const maxToday = status?.processed_today > 0 ? status.processed_today : 1;
  const today = stats[stats.length - 1];
  const statusTone = STATUS_TONES[status?.status ?? 'stopped'] ?? STATUS_TONES.stopped;
  const chartMax = Math.max(1, ...stats.map((d) => d.imported ?? 0));

  if (loading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="skeleton" style={{ height: 120, borderRadius: 20 }} />
        <div className="skeleton" style={{ height: 200, borderRadius: 20 }} />
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
        <section className="ok-panel">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>Состояние</span>
            <span
              className="badge"
              style={{ background: statusTone.bg, color: statusTone.color }}
            >
              {STATUS_LABELS[status?.status ?? 'stopped']}
            </span>
          </div>
          <div style={{ marginTop: 10, fontSize: 13.5 }}>
            {status?.is_enabled ? (
              <span style={{ color: 'var(--success)' }}>Парсер включён</span>
            ) : (
              <span style={{ color: 'var(--muted)' }}>Парсер выключен</span>
            )}
          </div>
          {status?.last_error ? (
            <p style={{ marginTop: 10, fontSize: 12, color: 'var(--error)', overflowWrap: 'anywhere' }}>
              Последняя ошибка: {status.last_error}
            </p>
          ) : null}
        </section>

        <section className="ok-panel">
          <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>Обработано сегодня</div>
          <div style={{ marginTop: 6, fontSize: 30, fontWeight: 750, letterSpacing: '-0.03em' }}>
            {status?.processed_today ?? 0}
            <span style={{ marginLeft: 6, fontSize: 15, fontWeight: 400, color: 'var(--muted)' }}>
              / {status?.max_per_day ?? 0}
            </span>
          </div>
          <div
            style={{
              marginTop: 10,
              height: 8,
              borderRadius: 99,
              background: 'var(--container)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                height: '100%',
                borderRadius: 99,
                background: 'var(--primary)',
                width: `${Math.min(100, ((status?.processed_today ?? 0) / maxToday) * 100)}%`,
              }}
            />
          </div>
        </section>

        <section className="ok-panel">
          <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>Импортировано за 7 дней</div>
          <div style={{ marginTop: 6, fontSize: 30, fontWeight: 750, letterSpacing: '-0.03em' }}>
            {stats.reduce((s, d) => s + (d.imported ?? 0), 0)}
          </div>
          {today ? (
            <p style={{ marginTop: 6, fontSize: 12, color: 'var(--muted)' }}>
              Сегодня: {today.imported ?? 0}
            </p>
          ) : null}
        </section>
      </div>

      <section className="ok-panel">
        <div className="ok-panel-head" style={{ marginBottom: 12 }}>
          <h2 style={{ fontSize: 16 }}>Импорт по дням</h2>
        </div>
        {stats.length === 0 ? (
          <p className="ok-muted" style={{ fontSize: 13 }}>Пока нет данных</p>
        ) : (
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, height: 120 }}>
            {stats.map((d) => (
              <div key={d.day} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 10, color: 'var(--muted)' }}>{d.imported ?? 0}</span>
                <div
                  style={{
                    width: '100%',
                    borderTopLeftRadius: 6,
                    borderTopRightRadius: 6,
                    background: 'var(--primary)',
                    opacity: 0.85,
                    height: `${Math.max(4, ((d.imported ?? 0) / chartMax) * 88)}px`,
                  }}
                />
                <span style={{ fontSize: 10, color: 'var(--muted)' }}>{String(d.day).slice(5)}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="ok-panel">
        <div className="ok-form-actions">
          <button type="button" onClick={runNow} className="btn btn-primary">
            <Play size={16} /> Запустить сейчас
          </button>
          <button type="button" onClick={stopNow} className="btn btn-outline">
            <Square size={16} /> Остановить
          </button>
          <button type="button" onClick={onGoSettings} className="btn btn-outline">
            Настроить парсер
          </button>
        </div>
      </section>
    </div>
  );
}

// =================== Settings ===================
function ParserSettings() {
  const [settings, setSettings] = useState<LegacyAny>(null);
  const [form, setForm] = useState<LegacyAny>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [regions, setRegions] = useState<Region[]>([]);

  useEffect(() => {
    (async () => {
      try {
        const [s, regs] = await Promise.all([fetchParserSettings(), fetchAdminRegions()]);
        setSettings(s);
        setRegions(regs);
        setForm({
          source_url: s.source_url,
          source_categories: Array.isArray(s.source_categories) ? s.source_categories : [],
          source_cities: Array.isArray(s.source_cities) ? s.source_cities : [],
          listings_per_hour: s.listings_per_hour,
          max_per_day: s.max_per_day,
          time_start: s.time_start,
          time_end: s.time_end,
          delay_min_sec: s.delay_min_sec,
          delay_max_sec: s.delay_max_sec,
          proxies: Array.isArray(s.proxies) ? s.proxies : [],
          captcha_service: s.captcha_service,
          captcha_api_key: s.captcha_api_key,
          new_listing_status: s.new_listing_status,
          is_enabled: s.is_enabled,
          city_publish_filter: s.city_publish_filter ?? {},
        });
      } catch (err: LegacyAny) {
        toast.error(err?.message ?? 'Ошибка загрузки настроек');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    try {
      const saved = await saveParserSettings(form);
      setSettings(saved);
      toast.success('Настройки сохранены');
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Ошибка сохранения');
    } finally {
      setSaving(false);
    }
  }

  async function toggle() {
    if (!settings) return;
    try {
      const next = await toggleParser(!settings.is_enabled);
      setSettings(next);
      setForm({ ...form, is_enabled: next.is_enabled });
      toast.success(next.is_enabled ? 'Парсер включён' : 'Парсер выключен');
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Ошибка');
    }
  }

  if (loading) return <p className="ok-muted" style={{ fontSize: 13 }}>Загрузка…</p>;
  if (!form) return <p style={{ fontSize: 13, color: 'var(--error)' }}>Не удалось загрузить настройки</p>;

  return (
    <form onSubmit={save} className="ok-panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <span style={{ fontSize: 13.5, fontWeight: 650 }}>Парсер</span>
        <button
          type="button"
          onClick={toggle}
          className={cn('btn', settings?.is_enabled ? 'btn-primary' : 'btn-outline')}
        >
          <Power size={16} />
          {settings?.is_enabled ? 'Включён' : 'Выключен'}
        </button>
      </div>

      <label className="ok-field">
        URL источника (dnr.red)
        <input
          value={form.source_url}
          onChange={(e) => setForm({ ...form, source_url: e.target.value })}
        />
      </label>

      <label className="ok-field">
        Категории источника (по одному ключу на строку)
        <textarea
          rows={4}
          value={(form.source_categories || []).join('\n')}
          onChange={(e) => setForm({ ...form, source_categories: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })}
          placeholder={DEFAULT_CATEGORIES.join('\n')}
        />
        <small style={{ fontSize: 12, color: 'var(--muted)', fontWeight: 400 }}>Пусто = парсить все категории</small>
      </label>

      <label className="ok-field">
        Фильтр городов источника (по одному на строку, пусто = все)
        <textarea
          rows={3}
          value={(form.source_cities || []).join('\n')}
          onChange={(e) => setForm({ ...form, source_cities: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })}
        />
        <small style={{ fontSize: 12, color: 'var(--muted)', fontWeight: 400 }}>
          Объявления из городов вне этого списка будут пропущены.
        </small>
      </label>

      <div>
        <p style={{ fontSize: 12.5, fontWeight: 650 }}>Привязка города источника к городу вашего сайта</p>
        <p style={{ marginTop: 4, marginBottom: 10, fontSize: 12, color: 'var(--muted)' }}>
          Укажите, в какой локальный город публиковать объявления из каждого города источника.
          Оставьте пустым — город источника сохранится как есть.
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {(form.source_cities || []).map((sc: string) => {
            const current = (form.city_publish_filter || {})[sc] || '';
            return (
              <div key={sc} style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <span
                  style={{
                    width: 160,
                    flexShrink: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    fontSize: 13,
                  }}
                >
                  {sc}
                </span>
                <select
                  className="input"
                  value={current}
                  onChange={(e) => setForm({
                    ...form,
                    city_publish_filter: { ...(form.city_publish_filter || {}), [sc]: e.target.value },
                  })}
                >
                  <option value="">{sc} (как есть)</option>
                  {regions.map((r) => (
                    <optgroup key={r.id} label={r.name}>
                      {(r.cities || []).map((c) => (
                        <option key={c.id} value={c.name}>{c.name}</option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
            );
          })}
          {(!form.source_cities || form.source_cities.length === 0) && (
            <p style={{ fontSize: 12, color: 'var(--muted)' }}>
              Сначала укажите города источника выше, чтобы настроить привязку.
            </p>
          )}
        </div>
      </div>

      <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        <label className="ok-field">
          В час
          <input type="number" min="1" max="100" value={form.listings_per_hour}
            onChange={(e) => setForm({ ...form, listings_per_hour: Number(e.target.value) })} />
        </label>
        <label className="ok-field">
          За сутки
          <input type="number" min="1" value={form.max_per_day}
            onChange={(e) => setForm({ ...form, max_per_day: Number(e.target.value) })} />
        </label>
        <label className="ok-field">
          Старт (HH:MM)
          <input value={form.time_start}
            onChange={(e) => setForm({ ...form, time_start: e.target.value })} />
        </label>
        <label className="ok-field">
          Стоп (HH:MM)
          <input value={form.time_end}
            onChange={(e) => setForm({ ...form, time_end: e.target.value })} />
        </label>
        <label className="ok-field">
          Задержка мин (сек)
          <input type="number" min="1" value={form.delay_min_sec}
            onChange={(e) => setForm({ ...form, delay_min_sec: Number(e.target.value) })} />
        </label>
        <label className="ok-field">
          Задержка макс (сек)
          <input type="number" min="1" value={form.delay_max_sec}
            onChange={(e) => setForm({ ...form, delay_max_sec: Number(e.target.value) })} />
        </label>
        <label className="ok-field">
          Статус объявлений
          <select value={form.new_listing_status}
            onChange={(e) => setForm({ ...form, new_listing_status: e.target.value })}>
            <option value="active">Сразу активны</option>
            <option value="pending">На модерации</option>
          </select>
        </label>
      </div>

      <label className="ok-field">
        Прокси (по одному на строку, пусто = без прокси)
        <textarea
          rows={3}
          value={(form.proxies || []).join('\n')}
          onChange={(e) => setForm({ ...form, proxies: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })}
          placeholder="http://user:pass@host:port"
        />
      </label>

      <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
        <label className="ok-field">
          Сервис капчи
          <select value={form.captcha_service}
            onChange={(e) => setForm({ ...form, captcha_service: e.target.value })}>
            <option value="none">Выключен</option>
            <option value="2captcha">2Captcha</option>
            <option value="anti-captcha">Anti-Captcha</option>
          </select>
        </label>
        <label className="ok-field">
          API ключ капчи
          <input value={form.captcha_api_key}
            onChange={(e) => setForm({ ...form, captcha_api_key: e.target.value })} />
        </label>
      </div>

      <div className="ok-form-actions">
        <button type="submit" disabled={saving} className="btn btn-primary">
          <Save size={16} />
          {saving ? 'Сохранение…' : 'Сохранить'}
        </button>
      </div>
    </form>
  );
}

// =================== Logs ===================
function ParserLogs() {
  const [logs, setLogs] = useState<LegacyAnyArray>([]);
  const [level, setLevel] = useState('all');

  const load = useCallback(async () => {
    try {
      const l = await fetchParserLogs(level);
      setLogs(l);
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Ошибка загрузки лога');
    }
  }, [level]);

  useEffect(() => { load(); }, [load]);

  const levelColor: Record<string, string> = {
    info: 'var(--success)',
    warn: '#b07800',
    error: 'var(--error)',
    debug: 'var(--primary)',
  };

  return (
    <section className="ok-panel">
      <div style={{ marginBottom: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
          {['all', 'info', 'warn', 'error'].map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => setLevel(l)}
              className={cn('ok-chip', level === l && 'selected')}
            >
              {l === 'all' ? 'Все' : l}
            </button>
          ))}
        </div>
        <button type="button" onClick={load} className="btn btn-outline btn-sm">
          <RotateCw size={14} /> Обновить
        </button>
      </div>
      <div style={{ maxHeight: 420, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2, fontSize: 12 }}>
        {logs.length === 0 ? (
          <p style={{ color: 'var(--muted)' }}>Лог пуст</p>
        ) : (
          logs.map((l) => (
            <div
              key={l.id}
              style={{
                display: 'flex',
                gap: 8,
                padding: '5px 0',
                borderBottom: '1px solid color-mix(in srgb, var(--outline) 60%, transparent)',
              }}
            >
              <span style={{ flexShrink: 0, color: 'var(--muted)' }}>{formatDate(l.created_at)}</span>
              <span style={{ flexShrink: 0, fontWeight: 700, textTransform: 'uppercase', color: levelColor[l.level] ?? 'var(--muted)' }}>
                {l.level}
              </span>
              <span style={{ overflowWrap: 'anywhere' }}>{l.message}</span>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

// =================== Imported ===================
function ParserImported() {
  const [rows, setRows] = useState<LegacyAnyArray>([]);

  useEffect(() => {
    (async () => {
      try {
        setRows(await fetchParserImported());
      } catch (err: LegacyAny) {
        toast.error(err?.message ?? 'Ошибка загрузки');
      }
    })();
  }, []);

  return (
    <section className="ok-panel" style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ textAlign: 'left', fontSize: 11.5, color: 'var(--muted)' }}>
            <th style={{ paddingBottom: 8, paddingRight: 12 }}>Объявление</th>
            <th style={{ paddingBottom: 8, paddingRight: 12 }}>Телефон</th>
            <th style={{ paddingBottom: 8, paddingRight: 12 }}>Статус</th>
            <th style={{ paddingBottom: 8 }}>Дата</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td colSpan={4} style={{ padding: '14px 0', color: 'var(--muted)' }}>Ещё ничего не импортировано</td></tr>
          ) : (
            rows.map((r) => (
              <tr key={r.id} style={{ borderTop: '1px solid color-mix(in srgb, var(--outline) 60%, transparent)' }}>
                <td style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', padding: '8px 12px 8px 0' }}>
                  {safeExternalUrl(r.source_url, { allowHttp: true }) ? (
                    <a href={safeExternalUrl(r.source_url, { allowHttp: true })!} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--primary)' }}>
                      <Eye size={13} /> {r.source_title || '—'}
                    </a>
                  ) : (
                    r.source_title || '—'
                  )}
                </td>
                <td style={{ padding: '8px 12px 8px 0' }}>{r.source_phone || '—'}</td>
                <td style={{ padding: '8px 12px 8px 0' }}>
                  <span
                    className="badge"
                    style={
                      r.status === 'imported'
                        ? { background: 'color-mix(in srgb, var(--success) 16%, transparent)', color: 'var(--success)' }
                        : r.status === 'skipped'
                          ? { background: 'color-mix(in srgb, #b07800 16%, transparent)', color: '#b07800' }
                          : { background: 'var(--error-bg)', color: 'var(--error)' }
                    }
                  >
                    {r.status}
                  </span>
                </td>
                <td style={{ padding: '8px 0', fontSize: 12, color: 'var(--muted)' }}>{formatDate(r.imported_at)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </section>
  );
}

// =================== Regions & Cities ===================
// Admin manages a hierarchy: region (like oblast) -> cities.
// This is used both for the site geography and for the parser's
// city filtering so listings publish to the correct local city.
export function AdminRegionsPage() {
  const [regions, setRegions] = useState<Region[]>([]);
  const [loading, setLoading] = useState(true);
  const [newRegion, setNewRegion] = useState('');
  const [newCity, setNewCity] = useState<Record<string, string>>({});
  const [editRegion, setEditRegion] = useState<Region | null>(null);
  const [editCity, setEditCity] = useState<LegacyAny>(null);
  const [editRegionName, setEditRegionName] = useState('');
  const [editCityName, setEditCityName] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    try {
      setRegions(await fetchAdminRegions());
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Ошибка загрузки регионов');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function addRegion(e: React.FormEvent) {
    e.preventDefault();
    if (!newRegion.trim()) return;
    try {
      await createRegion(newRegion.trim());
      setNewRegion('');
      toast.success('Регион добавлен');
      await load();
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Ошибка');
    }
  }

  async function addCity(e: React.FormEvent, regionId: string) {
    e.preventDefault();
    const name = (newCity[regionId] || '').trim();
    if (!name) return;
    try {
      await createCity(regionId, name);
      setNewCity({ ...newCity, [regionId]: '' });
      toast.success('Город добавлен');
      await load();
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Ошибка');
    }
  }

  async function saveRegionEdit() {
    if (!editRegion) return;
    try {
      await updateAdminRegion(editRegion.id, { name: editRegionName.trim() });
      setEditRegion(null);
      toast.success('Регион обновлён');
      await load();
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Ошибка');
    }
  }

  async function saveCityEdit() {
    if (!editCity) return;
    try {
      await updateAdminCity(editCity.id, { name: editCityName.trim() });
      setEditCity(null);
      toast.success('Город обновлён');
      await load();
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Ошибка');
    }
  }

  async function removeRegion(id: string) {
    if (!confirm('Удалить регион вместе со всеми городами?')) return;
    try {
      await deleteAdminRegion(id);
      toast.success('Регион удалён');
      await load();
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Ошибка');
    }
  }

  async function removeCity(id: string) {
    try {
      await deleteAdminCity(id);
      toast.success('Город удалён');
      await load();
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Ошибка');
    }
  }

  if (loading) return <p className="ok-muted" style={{ fontSize: 13 }}>Загрузка…</p>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="ok-page-head" style={{ margin: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 13, minWidth: 0 }}>
          <span
            style={{
              width: 46,
              height: 46,
              flexShrink: 0,
              display: 'grid',
              placeItems: 'center',
              borderRadius: 14,
              background: 'var(--primary-container)',
              color: 'var(--on-container)',
            }}
          >
            <MapPin size={22} />
          </span>
          <div style={{ minWidth: 0 }}>
            <p className="ok-eyebrow">География</p>
            <h1 style={{ fontSize: 26 }}>Регионы и города</h1>
            <p>Используются на сайте и в фильтрах парсера</p>
          </div>
        </div>
      </div>

      <form onSubmit={addRegion} className="ok-panel" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <input
          className="input"
          style={{ flex: '1 1 240px' }}
          placeholder="Название нового региона (например, Донецкая область)"
          value={newRegion}
          onChange={(e) => setNewRegion(e.target.value)}
        />
        <button type="submit" className="btn btn-primary"><Plus size={16} />Добавить регион</button>
      </form>

      {regions.length === 0 ? (
        <div className="ok-panel" style={{ textAlign: 'center' }}>
          <div className="ok-empty-inline">
            <MapPin size={28} />
            <p>Регионы ещё не добавлены</p>
            <p style={{ fontSize: 12.5 }}>Создайте первый регион, затем добавьте в него города.</p>
          </div>
        </div>
      ) : (
        regions.map((r) => (
          <section key={r.id} className="ok-panel">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                <MapPin size={18} style={{ color: 'var(--primary)', flexShrink: 0 }} />
                <span style={{ fontWeight: 650, overflowWrap: 'anywhere' }}>{r.name}</span>
                <span className="badge">{r.cities?.length ?? 0} городов</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <button
                  type="button"
                  onClick={() => { setEditRegion(r); setEditRegionName(r.name); }}
                  className="btn btn-outline btn-sm"
                  title="Переименовать"
                  aria-label={`Переименовать регион ${r.name}`}
                >
                  <Edit size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => removeRegion(r.id)}
                  className="btn btn-outline btn-sm"
                  style={{ color: 'var(--error)' }}
                  title="Удалить"
                  aria-label={`Удалить регион ${r.name}`}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </div>

            <div style={{ marginTop: 10 }}>
              <button
                type="button"
                onClick={() => setExpanded({ ...expanded, [r.id]: !expanded[r.id] })}
                className="ok-text-btn"
              >
                {expanded[r.id] ? 'Скрыть города' : 'Показать города'}
              </button>
            </div>

            {expanded[r.id] && (
              <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <form onSubmit={(e) => addCity(e, r.id)} style={{ display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap' }}>
                  <input
                    className="input"
                    style={{ flex: '1 1 200px' }}
                    placeholder="Название города"
                    value={newCity[r.id] || ''}
                    onChange={(e) => setNewCity({ ...newCity, [r.id]: e.target.value })}
                  />
                  <button type="submit" className="btn btn-outline btn-sm"><Plus size={14} />Город</button>
                </form>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {r.cities?.map((c) => (
                    <div
                      key={c.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 5,
                        borderRadius: 12,
                        background: 'var(--low)',
                        border: '1px solid var(--outline)',
                        padding: '5px 9px',
                        fontSize: 13,
                      }}
                    >
                      {editCity?.id === c.id ? (
                        <input
                          className="input"
                          style={{ height: 30, width: 130, padding: '2px 8px', fontSize: 13, minHeight: 0 }}
                          value={editCityName}
                          autoFocus
                          onChange={(e) => setEditCityName(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveCityEdit(); } if (e.key === 'Escape') setEditCity(null); }}
                        />
                      ) : (
                        <span>{c.name}</span>
                      )}
                      <button
                        type="button"
                        onClick={() => { setEditCity(c); setEditCityName(c.name); }}
                        style={{ background: 'none', border: 0, padding: 2, color: 'var(--muted)', cursor: 'pointer' }}
                        title="Редактировать"
                        aria-label={`Переименовать город ${c.name}`}
                      >
                        <Edit size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeCity(c.id)}
                        style={{ background: 'none', border: 0, padding: 2, color: 'var(--muted)', cursor: 'pointer' }}
                        title="Удалить"
                        aria-label={`Удалить город ${c.name}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                  {(!r.cities || r.cities.length === 0) && (
                    <span style={{ fontSize: 12, color: 'var(--muted)' }}>Городов пока нет</span>
                  )}
                </div>
              </div>
            )}
          </section>
        ))
      )}

      <OkModal open={!!editRegion} onClose={() => setEditRegion(null)} title="Переименовать регион">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <label className="ok-field">
            Название региона
            <input
              value={editRegionName}
              autoFocus
              onChange={(e) => setEditRegionName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveRegionEdit(); } }}
            />
          </label>
          <div className="ok-form-actions">
            <button type="button" onClick={() => setEditRegion(null)} className="btn btn-outline">Отмена</button>
            <button type="button" onClick={saveRegionEdit} className="btn btn-primary">
              <Check size={16} /> Сохранить
            </button>
          </div>
        </div>
      </OkModal>
    </div>
  );
}

// =================== Accounts ===================
function ParserAccounts() {
  const [rows, setRows] = useState<LegacyAnyArray>([]);

  useEffect(() => {
    (async () => {
      try {
        setRows(await fetchParserAccounts());
      } catch (err: LegacyAny) {
        toast.error(err?.message ?? 'Ошибка загрузки');
      }
    })();
  }, []);

  return (
    <section className="ok-panel" style={{ overflowX: 'auto' }}>
      <p style={{ marginBottom: 12, fontSize: 12, color: 'var(--muted)' }}>
        Технические аккаунты, созданные парсером. Пароли не передаются в API и не отображаются — при необходимости их можно сбросить стандартным флоу восстановления.
      </p>
      <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ textAlign: 'left', fontSize: 11.5, color: 'var(--muted)' }}>
            <th style={{ paddingBottom: 8, paddingRight: 12 }}>Email</th>
            <th style={{ paddingBottom: 8, paddingRight: 12 }}>Пароль</th>
            <th style={{ paddingBottom: 8, paddingRight: 12 }}>Продавец</th>
            <th style={{ paddingBottom: 8, paddingRight: 12 }}>Объявление</th>
            <th style={{ paddingBottom: 8 }}>Создан</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td colSpan={5} style={{ padding: '14px 0', color: 'var(--muted)' }}>Аккаунты пока не созданы</td></tr>
          ) : (
            rows.map((r, i) => (
              <tr key={i} style={{ borderTop: '1px solid color-mix(in srgb, var(--outline) 60%, transparent)' }}>
                <td style={{ padding: '8px 12px 8px 0', fontFamily: 'monospace', fontSize: 12, color: 'var(--primary)' }}>{r.generated_email}</td>
                <td style={{ padding: '8px 12px 8px 0', fontFamily: 'monospace', fontSize: 12, color: 'var(--muted)' }}>
                  {r.has_password ? '••••••••' : '—'}
                </td>
                <td style={{ padding: '8px 12px 8px 0' }}>{r.seller_name || '—'}</td>
                <td style={{ padding: '8px 12px 8px 0', fontSize: 12 }}>{r.source_title || '—'}</td>
                <td style={{ padding: '8px 0', fontSize: 12, color: 'var(--muted)' }}>{formatDate(r.imported_at)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </section>
  );
}
