import type { LegacyAnyArray } from '@/lib/legacyTypes';
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Link2, Unlink, Check, MessageCircle } from 'lucide-react';
import { toast } from '@/components/Toast';
import {
  getMaxLinkStatus,
  initMaxAuthLink,
  getMaxAuthStatus,
  completeMaxAuth,
  unlinkMax,
  getMaxNotificationSettings,
  saveMaxNotificationSettings,
  type MaxAuthStart,
} from '@/lib/api';
import { cn, getErrorMessage } from '@/lib/utils';

export function MaxNotificationSettingsPanel() {
  const [linked, setLinked] = useState(false);
  const [accounts, setAccounts] = useState<LegacyAnyArray>([]);
  const [settings, setSettings] = useState<{ max_enabled: boolean; categories: Record<string, boolean> }>({ max_enabled: false, categories: {} });
  const [loading, setLoading] = useState(true);
  const [linkSession, setLinkSession] = useState<MaxAuthStart | null>(null);
  const [linkQr, setLinkQr] = useState('');
  const [linking, setLinking] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const status = await getMaxLinkStatus();
      setLinked(status.linked);
      setAccounts(status.accounts ?? []);
      const s = await getMaxNotificationSettings();
      setSettings({ max_enabled: !!s.max_enabled, categories: s.categories ?? {} });
    } catch { /* ignore */ }
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  // Опрос подтверждения привязки в боте MAX.
  useEffect(() => {
    if (!linkSession || !linking) return;
    const timer = window.setInterval(async () => {
      try {
        const st = await getMaxAuthStatus(linkSession.id);
        if (st.status === 'confirmed') {
          await completeMaxAuth(linkSession.id, linkSession.token);
          setLinking(false);
          setLinkSession(null);
          setLinkQr('');
          toast.success('MAX привязан к аккаунту');
          load();
        } else if (st.status === 'expired') {
          setLinking(false);
          setLinkSession(null);
          setLinkQr('');
          toast.error('Ссылка истекла. Попробуйте ещё раз.');
        }
      } catch { /* сетевые ошибки не прерывают опрос */ }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [linkSession, linking]);

  async function handleLink() {
    try {
      const session = await initMaxAuthLink('web');
      setLinkSession(session);
      setLinking(true);
      try {
        setLinkQr(await QRCode.toDataURL(session.link, { margin: 1, width: 180 }));
      } catch {
        setLinkQr('');
      }
      window.open(session.link, '_blank');
    } catch (e) {
      toast.error(getErrorMessage(e, 'Ошибка'));
    }
  }

  async function handleUnlink() {
    try {
      await unlinkMax();
      setLinked(false);
      setAccounts([]);
      setLinkSession(null);
      toast.success('MAX отвязан');
    } catch (e) {
      toast.error(getErrorMessage(e, 'Ошибка'));
    }
  }

  async function save() {
    setSaving(true);
    try {
      await saveMaxNotificationSettings({ max_enabled: settings.max_enabled, categories: settings.categories });
      toast.success('Настройки MAX сохранены');
    } catch (e) {
      toast.error(getErrorMessage(e, 'Ошибка'));
    }
    setSaving(false);
  }

  if (loading) return <div className="h-40 animate-pulse rounded-xl bg-[color:var(--low)]" />;

  const primary = accounts.find((a) => a.is_primary) ?? accounts[0];

  return (
    <div className="card p-5">
      <h3 className="mb-4 font-semibold text-[color:var(--text)]">Уведомления в MAX</h3>

      {/* Linking */}
      <div className="mb-5 rounded-xl border border-[color:var(--outline)] bg-[color:var(--low)] p-4">
        {linked && primary ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-500/15 text-blue-400">
                <Link2 size={18} />
              </div>
              <div>
                <p className="flex items-center gap-1.5 text-sm font-semibold text-[color:var(--text)]">
                  <Check size={14} className="text-emerald-400" /> Подключено
                </p>
                <p className="text-xs text-[color:var(--muted)]">
                  {primary.max_username || primary.max_first_name || 'MAX пользователь'}
                </p>
              </div>
            </div>
            <button onClick={handleUnlink} className="btn-secondary shrink-0">
              <Unlink size={16} /> Отвязать
            </button>
          </div>
        ) : linkSession ? (
          <div className="text-center">
            {linkQr && (
              <img
                src={linkQr}
                alt="QR-код для привязки MAX"
                width={180}
                height={180}
                className="mx-auto mb-3 rounded-lg bg-white"
              />
            )}
            <p className="mb-2 text-sm text-[color:var(--muted)]">Откройте бота в MAX и нажмите «Старт»:</p>
            <a href={linkSession.link} target="_blank" rel="noreferrer" className="break-all text-xs text-blue-400">
              {linkSession.link}
            </a>
            <p className="mt-2 text-xs text-[color:var(--muted)]">Ожидаем подтверждение…</p>
            <button
              onClick={() => {
                setLinking(false);
                setLinkSession(null);
                setLinkQr('');
              }}
              className="btn-secondary mt-3"
            >
              Отмена
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[color:var(--container)] text-[color:var(--muted)]">
                <MessageCircle size={18} />
              </div>
              <div>
                <p className="text-sm font-medium text-[color:var(--muted)]">MAX не подключён</p>
                <p className="text-xs text-[color:var(--muted)]">Привяжите аккаунт, чтобы получать уведомления</p>
              </div>
            </div>
            <button onClick={handleLink} className="btn-primary shrink-0">
              <Link2 size={16} /> Привязать
            </button>
          </div>
        )}
      </div>

      {/* Toggle */}
      <label className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[color:var(--outline)] bg-[color:var(--low)] p-3">
        <div>
          <p className="text-sm font-medium text-[color:var(--text)]">Получать уведомления в MAX</p>
          <p className="text-xs text-[color:var(--muted)]">Общий переключатель канала</p>
        </div>
        <button
          type="button"
          onClick={() => setSettings({ ...settings, max_enabled: !settings.max_enabled })}
          aria-pressed={settings.max_enabled}
          className={cn('relative h-7 w-12 shrink-0 rounded-full transition-colors', settings.max_enabled ? 'bg-blue-500' : 'bg-[color:var(--outline)]')}
        >
          <span className={cn('absolute top-1 h-5 w-5 rounded-full bg-white transition-all', settings.max_enabled ? 'left-6' : 'left-1')} />
        </button>
      </label>

      <button onClick={save} disabled={saving} className="btn-primary w-full sm:w-auto">
        {saving ? 'Сохранение...' : 'Сохранить настройки'}
      </button>
    </div>
  );
}
