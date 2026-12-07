
import { getErrorMessage } from '@/lib/utils';
import { useState, useEffect } from 'react';
import { toast } from '@/components/Toast';
import { Play, Square, RefreshCw, Bot } from 'lucide-react';
import { getMaxBotStatus, startMaxBot, stopMaxBot } from '@/lib/api';
import type { MaxBotStatus } from '@/lib/api';

export function AdminMaxPanel() {
  const [botStatus, setBotStatus] = useState<MaxBotStatus | null>(null);
  const [loading, setLoading] = useState(false);

  async function loadStatus() {
    try {
      const status = await getMaxBotStatus();
      setBotStatus(status);
    } catch {
      setBotStatus(null);
    }
  }

  useEffect(() => {
    loadStatus();
  }, []);

  async function handleStart() {
    setLoading(true);
    try {
      const result = await startMaxBot();
      if (result.ok) {
        toast.success('MAX бот запущен');
        await loadStatus();
      } else {
        toast.error('Не удалось запустить MAX бота');
      }
    } catch (err) {
      toast.error(getErrorMessage(err, 'Ошибка'));
    }
    setLoading(false);
  }

  async function handleStop() {
    setLoading(true);
    try {
      const result = await stopMaxBot();
      if (result.ok) {
        toast.success('MAX бот остановлен');
        await loadStatus();
      }
    } catch (err) {
      toast.error(getErrorMessage(err, 'Ошибка'));
    }
    setLoading(false);
  }

  const rows: { label: string; value: string; tone?: 'ok' | 'warn' | 'bad' }[] = [
    {
      label: 'Статус',
      value: botStatus?.running ? 'Работает' : 'Остановлен',
      tone: botStatus?.running ? 'ok' : 'bad',
    },
    {
      label: 'Токен',
      value: botStatus?.tokenSet ? 'Настроен' : 'Не задан',
      tone: botStatus?.tokenSet ? 'ok' : 'bad',
    },
    { label: 'Режим', value: 'Long Polling' },
    {
      label: 'Админ Chat ID',
      value: botStatus?.adminChatId ? 'Настроен' : 'Не задан',
      tone: botStatus?.adminChatId ? 'ok' : 'warn',
    },
  ];

  const toneColor = (tone?: 'ok' | 'warn' | 'bad') =>
    tone === 'ok' ? 'var(--success)' : tone === 'warn' ? '#b07800' : tone === 'bad' ? 'var(--error)' : 'var(--text)';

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
            <p className="ok-eyebrow">Интеграции</p>
            <h1 style={{ fontSize: 26 }}>MAX Bot</h1>
            <p>Управление ботом VK MAX мессенджера</p>
          </div>
        </div>
        <div className="ok-toolbar">
          <button type="button" onClick={loadStatus} disabled={loading} className="btn btn-outline">
            <RefreshCw size={16} /> Обновить
          </button>
        </div>
      </div>

      <section className="ok-panel" style={{ marginBottom: 14 }}>
        <div className="ok-panel-head">
          <h2>Статус бота</h2>
        </div>

        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
          {rows.map((row) => (
            <div
              key={row.label}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '12px 14px',
                borderRadius: 14,
                background: 'var(--low)',
                border: '1px solid var(--outline)',
              }}
            >
              <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{row.label}</span>
              <span style={{ fontSize: 13, fontWeight: 650, color: toneColor(row.tone) }}>{row.value}</span>
            </div>
          ))}
        </div>

        {botStatus?.lastError && (
          <div
            style={{
              marginTop: 12,
              padding: '11px 14px',
              borderRadius: 14,
              background: 'var(--error-bg)',
              color: 'var(--error)',
              fontSize: 13,
            }}
          >
            {botStatus.lastError}
          </div>
        )}

        <div className="ok-form-actions" style={{ marginTop: 16 }}>
          <button type="button" onClick={handleStart} disabled={loading} className="btn btn-primary">
            <Play size={16} /> Запустить
          </button>
          <button type="button" onClick={handleStop} disabled={loading} className="btn btn-outline">
            <Square size={16} /> Остановить
          </button>
        </div>
      </section>

      <section className="ok-panel">
        <div className="ok-panel-head">
          <h2>Настройка</h2>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13.5, color: 'var(--muted)', lineHeight: 1.65 }}>
          <p>
            Токен MAX бота и Admin Chat ID задаются в разделе «Настройки» → «Telegram / MAX».
          </p>
          <p>Бот использует Long Polling для получения обновлений.</p>
          <p>Пользователи могут привязать аккаунт MAX через бота или через личный кабинет на сайте.</p>
        </div>
      </section>
    </div>
  );
}
