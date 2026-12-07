import type { LegacyAny, LegacyAnyArray } from '@/lib/legacyTypes';
import { useCallback, useEffect, useState } from 'react';
import { toast } from '@/components/Toast';
import { cn } from '../../lib/utils';
import { Send, Users, FlaskConical, Play, XCircle } from 'lucide-react';
import {
  getBroadcasts,
  createBroadcast,
  previewBroadcast,
  testBroadcast,
  // sendBroadcast переименован: локальный обработчик кнопки выше носит то же
  // имя, а одноимённый импорт внутри модуля разрешить нельзя.
  sendBroadcast as sendBroadcastRow,
  cancelBroadcast,
} from '../../lib/api';

/**
 * Рассылки из админки. Канал один — push (RuStore).
 *
 * Раньше экран был вкладкой внутри AdminTelegramPanel и слал в Telegram,
 * поэтому удаление Telegram уносило рассылку вместе с собой. Теперь это
 * самостоятельная панель: адреса живут в server/routes/broadcasts.js и не
 * зависят от наличия других мессенджеров.
 */
export default function AdminBroadcastsPanel() {
  const [broadcasts, setBroadcasts] = useState<LegacyAnyArray>([]);
  const [form, setForm] = useState({
    title: '',
    message: '',
    category: 'marketing',
  });
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setBroadcasts(await getBroadcasts());
    } catch {
      /* молча: пустой список не повод показывать ошибку на весь экран */
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function create() {
    if (!form.title || !form.message) {
      toast.error('Заполните название и текст');
      return;
    }
    try {
      await createBroadcast({
        title: form.title,
        message: form.message,
        category: form.category,
        audience: {},
        channels: ['push'],
      });
      toast.success('Рассылка создана');
      setForm({ title: '', message: '', category: 'marketing' });
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  // Кнопки превью/теста держат busyId, иначе двойной клик отправляет
  // две волны подряд — а send идёт в фоне и повторный запуск не отменяем.
  async function preview(b: LegacyAny) {
    setBusyId(b.id);
    try {
      const r = await previewBroadcast(b.id);
      toast.info(`Ожидаемые получатели: ${r.estimated_recipients}`);
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    } finally {
      setBusyId(null);
    }
  }

  async function test(b: LegacyAny) {
    setBusyId(b.id);
    try {
      await testBroadcast(b.id);
      toast.success('Тест отправлен на ваше устройство');
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    } finally {
      setBusyId(null);
    }
  }

  async function send(b: LegacyAny) {
    if (!window.confirm(`Запустить рассылку «${b.title}»? Отправка идёт всем получателям.`)) {
      return;
    }
    setBusyId(b.id);
    try {
      await sendBroadcastRow(b.id);
      toast.success('Рассылка запущена');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    } finally {
      setBusyId(null);
    }
  }

  async function cancel(b: LegacyAny) {
    setBusyId(b.id);
    try {
      await cancelBroadcast(b.id);
      toast.success('Отменена');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="skeleton" style={{ height: 180, borderRadius: 20 }} />
        <div className="skeleton" style={{ height: 110, borderRadius: 20 }} />
      </div>
    );
  }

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
            <Send size={22} />
          </span>
          <div style={{ minWidth: 0 }}>
            <p className="ok-eyebrow">Коммуникации</p>
            <h1 style={{ fontSize: 26 }}>Рассылки</h1>
            <p>Push-уведомления пользователям приложения</p>
          </div>
        </div>
        <div className="ok-toolbar">
          <span className="badge">{broadcasts.length} рассылок</span>
        </div>
      </div>

      <section className="ok-panel" style={{ marginBottom: 14 }}>
        <div className="ok-panel-head">
          <h2>Новая рассылка</h2>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
          <label className="ok-field">
            Заголовок уведомления
            <input
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="Например: Новые объявления в вашем городе"
            />
          </label>
          <label className="ok-field">
            Категория
            <input
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              placeholder="marketing"
            />
          </label>
          <label className="ok-field">
            Текст уведомления
            <textarea
              value={form.message}
              onChange={(e) => setForm({ ...form, message: e.target.value })}
              rows={4}
              placeholder="Текст уведомления"
              style={{ resize: 'vertical', minHeight: 96 }}
            />
          </label>
          <div className="ok-form-actions">
            <button type="button" onClick={create} className="btn btn-primary">
              <Send size={16} /> Создать
            </button>
          </div>
          <p className="ok-form-note">
            Получают только те, у кого установлено приложение, вошедший в аккаунт, и
            не выключены уведомления. Тестовая отправка идёт на ваше устройство.
          </p>
        </div>
      </section>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {broadcasts.map((b) => (
          <article key={b.id} className="ok-panel" style={{ padding: 16 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ minWidth: 0 }}>
                <p style={{ fontSize: 14, fontWeight: 650, color: 'var(--text)' }}>{b.title}</p>
                <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
                  {b.status} · {b.created_by_name || ''}
                </p>
              </div>
              <span
                className={cn('badge')}
                style={
                  b.status === 'sent'
                    ? { background: 'color-mix(in srgb, var(--success) 16%, transparent)', color: 'var(--success)' }
                    : b.status === 'failed'
                      ? { background: 'var(--error-bg)', color: 'var(--error)' }
                      : undefined
                }
              >
                {b.status}
              </span>
            </div>
            <p style={{ marginTop: 8, whiteSpace: 'pre-wrap', fontSize: 13.5, color: 'var(--muted)', lineHeight: 1.6 }}>
              {b.message}
            </p>
            <div style={{ marginTop: 12, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <button type="button" onClick={() => preview(b)} disabled={busyId === b.id} className="btn btn-outline btn-sm">
                <Users size={15} /> Сколько получателей
              </button>
              <button type="button" onClick={() => test(b)} disabled={busyId === b.id} className="btn btn-outline btn-sm">
                <FlaskConical size={15} /> Тест себе
              </button>
              {b.status === 'draft' && (
                <button type="button" onClick={() => send(b)} disabled={busyId === b.id} className="btn btn-primary btn-sm">
                  <Play size={15} /> Запустить
                </button>
              )}
              {(b.status === 'draft' || b.status === 'sending') && (
                <button type="button" onClick={() => cancel(b)} disabled={busyId === b.id} className="btn btn-outline btn-sm">
                  <XCircle size={15} /> Отменить
                </button>
              )}
              <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                Отправлено: {b.sent_count ?? 0}
                {b.total_recipients ? ` / ${b.total_recipients}` : ''}
                {' · '}пропущено: {b.skipped_count ?? '—'}
              </span>
            </div>
          </article>
        ))}
        {broadcasts.length === 0 && (
          <div className="ok-empty-inline" style={{ textAlign: 'center' }}>
            <Send size={28} />
            <p>Рассылок нет</p>
            <p style={{ fontSize: 12.5 }}>Создайте первую рассылку в форме выше.</p>
          </div>
        )}
      </div>
    </div>
  );
}
