
import { getErrorMessage } from '@/lib/utils';
import { useEffect, useState } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { Breadcrumbs } from '@/components/Breadcrumbs';
import { toast } from '@/components/Toast';
import { useAuth } from '@/lib/auth';
import { navigate, redirectToAuthCurrent } from '@/lib/router';
import { useSEO } from '@/lib/seo';
import { safePaymentUrl } from '@/lib/url';
import {
  fetchActivePaymentProviders,
  fetchMyPaymentTransactions,
  initiateTopup,
  applyPromoCode,
  getExportUrl,
} from '@/lib/api';
import type { PaymentProvider, PaymentTransaction, SiteSettings, Category } from '@/lib/types';
import { formatPrice, cn } from '@/lib/utils';
import { Wallet, Plus, CreditCard, ShieldCheck, ArrowLeft, CheckCircle, XCircle, Tag, Download } from 'lucide-react';

interface WalletPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (q: string, c: string) => void;
}

/**
 * Кошелёк в оформлении шаблона: заголовок, карточка баланса, промокод,
 * пополнение и история операций. Платёжная логика прежняя.
 */
export function WalletPage({ settings, categories, onSearch }: WalletPageProps) {
  const { user, profile, refreshProfile } = useAuth();
  useSEO({ title: `Кошелёк — ${settings?.site_name ?? 'Объявления'}`, noindex: true });

  const [providers, setProviders] = useState<PaymentProvider[]>([]);
  const [transactions, setTransactions] = useState<PaymentTransaction[]>([]);
  const [selected, setSelected] = useState<string>('');
  const [amount, setAmount] = useState<string>('100');
  const [busy, setBusy] = useState(false);
  const [paymentResult, setPaymentResult] = useState<'success' | 'failed' | null>(null);
  const [promoCode, setPromoCode] = useState('');
  const [promoBusy, setPromoBusy] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const status = params.get('payment');
    if (status === 'success' || status === 'failed') {
      setPaymentResult(status);
      if (status === 'success') {
        toast.success('Баланс успешно пополнен');
      } else {
        toast.error('Оплата не прошла. Попробуйте ещё раз.');
      }
      window.history.replaceState({}, '', window.location.pathname);
      refreshProfile().catch(() => {});
    }
  }, [refreshProfile]);

  useEffect(() => {
    fetchActivePaymentProviders().then((p) => {
      setProviders(p);
      if (p.length > 0) setSelected(p[0].code);
    }).catch(() => {});
    fetchMyPaymentTransactions().then(setTransactions).catch(() => {});
  }, []);

  // Редирект — только в эффекте (navigate во время рендера — нарушение правил React).
  useEffect(() => {
    if (!user) redirectToAuthCurrent();
  }, [user]);

  if (!user) return null;

  async function handleTopup() {
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error('Введите корректную сумму');
      return;
    }
    if (!selected) {
      toast.error('Выберите платёжную систему');
      return;
    }
    setBusy(true);
    try {
      const result = await initiateTopup(selected, amt);
      const paymentUrl = safePaymentUrl(result?.payment_url);
      if (paymentUrl) {
        window.location.href = paymentUrl;
        return;
      }
      if (result?.payment_url && !paymentUrl) {
        toast.error('Платёжный провайдер вернул некорректную ссылку');
        return;
      }
      if (result?.test_mode) {
        toast.success('Баланс пополнен (тестовый режим)');
        await refreshProfile();
        const txs = await fetchMyPaymentTransactions();
        setTransactions(txs);
      }
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось пополнить баланс'));
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyPromo() {
    if (!promoCode.trim()) return;
    setPromoBusy(true);
    try {
      const result = await applyPromoCode(promoCode.trim());
      toast.success(result?.message ?? 'Промокод применён');
      setPromoCode('');
      await refreshProfile();
    } catch (e) {
      toast.error(getErrorMessage(e, 'Промокод не применён'));
    }
    setPromoBusy(false);
  }

  const balance = Number(profile?.balance ?? 0);

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
      <div style={{ maxWidth: 860, margin: '0 auto' }}>
        <Breadcrumbs items={[{ label: 'Кошелёк' }]} />

        <div className="ok-page-head">
          <div style={{ minWidth: 0 }}>
            <p className="ok-eyebrow">Баланс</p>
            <h1>Кошелёк</h1>
            <p>Пополнение и история платежей</p>
          </div>
          <div className="ok-toolbar">
            <button type="button" onClick={() => navigate('/dashboard/profile')} className="btn btn-outline">
              <ArrowLeft size={16} /> В кабинет
            </button>
          </div>
        </div>

        {paymentResult === 'success' && (
          <div
            className="ok-panel"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              marginBottom: 16,
              borderColor: 'color-mix(in srgb, var(--success) 40%, var(--outline))',
              background: 'color-mix(in srgb, var(--success) 10%, var(--card))',
            }}
          >
            <CheckCircle size={26} style={{ flexShrink: 0, color: 'var(--success)' }} />
            <div>
              <b style={{ color: 'var(--success)' }}>Оплата прошла успешно</b>
              <p className="ok-muted" style={{ fontSize: 13 }}>Средства зачислены на ваш баланс.</p>
            </div>
          </div>
        )}
        {paymentResult === 'failed' && (
          <div
            className="ok-panel"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              marginBottom: 16,
              borderColor: 'color-mix(in srgb, var(--error) 40%, var(--outline))',
              background: 'var(--error-bg)',
            }}
          >
            <XCircle size={26} style={{ flexShrink: 0, color: 'var(--error)' }} />
            <div>
              <b style={{ color: 'var(--error)' }}>Оплата не прошла</b>
              <p className="ok-muted" style={{ fontSize: 13 }}>Попробуйте ещё раз или выберите другой способ оплаты.</p>
            </div>
          </div>
        )}

        {/* Balance */}
        <div className="ok-wallet-balance">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, opacity: 0.85 }}>
            <Wallet size={18} /> Доступный баланс
          </div>
          <div className="ok-wallet-amount">{formatPrice(balance, 'RUB')}</div>
          <p style={{ fontSize: 12.5, opacity: 0.8 }}>
            Используется для оплаты платных услуг (продвижения)
          </p>
        </div>

        <div className="ok-wallet-grid">
          {/* Promo code */}
          <section className="ok-panel">
            <div className="ok-panel-head">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Tag size={16} /> Промокод
              </h2>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleApplyPromo()}
                placeholder="Введите промокод"
                className="ok-filter-input"
                style={{ height: 44, flex: 1 }}
              />
              <button
                type="button"
                onClick={handleApplyPromo}
                disabled={promoBusy || !promoCode.trim()}
                className="btn btn-tonal"
                style={{ flexShrink: 0 }}
              >
                {promoBusy ? <span className="ok-spinner" /> : 'Применить'}
              </button>
            </div>
          </section>

          {/* Top up */}
          <section className="ok-panel">
            <div className="ok-panel-head">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <CreditCard size={18} /> Пополнение баланса
              </h2>
            </div>

            {providers.length === 0 ? (
              <p className="ok-muted" style={{ fontSize: 13 }}>
                Платёжные системы пока не настроены администратором.
              </p>
            ) : (
              <>
                <div className="ok-field">
                  <span>Платёжная система</span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {providers.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSelected(p.code)}
                        className={cn('ok-chip', selected === p.code && 'selected')}
                        aria-pressed={selected === p.code}
                      >
                        {p.name}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="ok-field">
                  Сумма (RUB)
                  <input
                    type="number"
                    min="1"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </label>

                <button type="button" onClick={handleTopup} disabled={busy} className="btn btn-primary" style={{ width: '100%' }}>
                  {busy ? <span className="ok-spinner" /> : <><Plus size={18} /> Пополнить</>}
                </button>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 10, fontSize: 11.5, color: 'var(--muted)' }}>
                  <ShieldCheck size={14} /> Безопасная оплата через Т-Банк
                </div>
              </>
            )}
          </section>
        </div>

        {/* History */}
        <section className="ok-panel" style={{ marginTop: 14 }}>
          <div className="ok-panel-head">
            <h2>История пополнений</h2>
          </div>
          {transactions.length === 0 ? (
            <p className="ok-muted" style={{ fontSize: 13 }}>Пока нет операций.</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {transactions.map((t) => (
                <div key={t.id} className="ok-tx-row">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                      {t.provider_name ?? 'Платёж'} {t.currency}
                    </div>
                    <div className="ok-muted" style={{ fontSize: 11.5 }}>
                      {new Date(t.created_at).toLocaleString('ru-RU')}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--success)' }}>
                      +{formatPrice(t.amount, t.currency)}
                    </div>
                    <div className="ok-muted" style={{ fontSize: 11.5 }}>{statusLabel(t.status)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Export */}
        <section className="ok-panel" style={{ marginTop: 14 }}>
          <div className="ok-panel-head">
            <h2>Экспорт данных</h2>
          </div>
          <div className="ok-toolbar">
            <a href={getExportUrl('listings')} className="btn btn-outline" download>
              <Download size={16} /> Мои объявления (CSV)
            </a>
            <a href={getExportUrl('orders')} className="btn btn-outline" download>
              <Download size={16} /> Мои сделки (CSV)
            </a>
          </div>
        </section>
      </div>
    </AppLayout>
  );
}

function statusLabel(s: string): string {
  switch (s) {
    case 'paid': return 'Оплачено';
    case 'pending': return 'Ожидает';
    case 'failed': return 'Ошибка';
    case 'canceled': return 'Отменено';
    default: return s;
  }
}
