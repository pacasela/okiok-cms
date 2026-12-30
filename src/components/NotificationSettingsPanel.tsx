
import { useEffect, useState } from 'react';
import { toast } from '@/components/Toast';
import { fetchNotificationSettings, updateNotificationSettings } from '@/lib/api';
import type { NotificationSettings } from '@/lib/types';
import { cn, getErrorMessage } from '@/lib/utils';
import { Mail, Globe } from 'lucide-react';
import { PushRegistration } from './PushRegistration';

/**
 * NotificationSettingsPanel — переключатели каналов уведомлений
 * (push / email) для текущего пользователя.
 * Используется в личном кабинете.
 */
export function NotificationSettingsPanel() {
  // telegram/max из состояния убраны вместе с переключателями: сервер их
  // больше не принимает, и держать их здесь значило бы предлагать
  // неработающий тумблер.
  const [settings, setSettings] = useState<NotificationSettings>({ email: true, site: true });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchNotificationSettings()
      .then((s) => { if (!cancelled) setSettings(s); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  async function toggle(key: keyof NotificationSettings) {
    const next = { ...settings, [key]: !settings[key] };
    setSettings(next);
    setSaving(true);
    try {
      const saved = await updateNotificationSettings({ [key]: next[key] });
      setSettings({ ...next, ...saved });
      toast.success('Настройки уведомлений обновлены');
    } catch (e) {
      setSettings(settings); // revert
      toast.error(getErrorMessage(e, 'Ошибка'));
    }
    setSaving(false);
  }

  // Каналы оставлены два: пуши в приложение (RuStore) и письма.
  // Telegram снят полностью — бот, маршруты и колонки в БД удалены,
  // переключатель вёл бы в никуда. MAX не трогаем: у него отдельный канал
  // и своя панель настроек.
  const items = [
    { key: 'site' as const, label: 'Уведомления в приложении', desc: 'Push через RuStore', icon: Globe },
    { key: 'email' as const, label: 'Email', desc: 'Письма на почту (позже)', icon: Mail },
  ];

  if (loading) return <div className="h-24 animate-pulse rounded-xl bg-[color:var(--low)]" />;

  return (
    <div className="card divide-y divide-[color:var(--outline)]">
      <div className="flex items-center gap-3 p-4">
        <Globe size={18} className="text-gold-400" />
        <h3 className="font-semibold text-[color:var(--text)]">Каналы уведомлений</h3>
        {saving && <span className="ml-auto text-xs text-[color:var(--muted)]">Сохранение...</span>}
      </div>
      {items.map((item) => {
        const Icon = item.icon;
        const value = settings[item.key];
        return (
          <div key={item.key} className="flex items-center justify-between gap-4 p-4">
            <div className="flex items-start gap-3">
              <Icon size={18} className={cn('mt-0.5', value ? 'text-gold-400' : 'text-[color:var(--muted)]')} />
              <div>
                <p className="font-medium text-[color:var(--text)]">{item.label}</p>
                <p className="text-xs text-[color:var(--muted)]">{item.desc}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => toggle(item.key)}
              aria-pressed={value}
              className={cn(
                'relative h-7 w-12 shrink-0 rounded-full transition-colors',
                value ? 'bg-gold-400' : 'bg-[color:var(--outline)]'
              )}
            >
              <span
                className={cn(
                  'absolute top-1 h-5 w-5 rounded-full bg-white transition-all',
                  value ? 'left-6' : 'left-1'
                )}
              />
            </button>
          </div>
        );
      })}
      {/* Web Push подключён к тому же SW, что и PWA (без второго SW на '/'). */}
      <div className="p-4">
        <PushRegistration />
      </div>
    </div>
  );
}