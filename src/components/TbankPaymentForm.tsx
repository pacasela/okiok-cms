import type { LegacyAny } from '@/lib/legacyTypes';
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { initiateTopup } from '@/lib/api';
import { safePaymentUrl } from '@/lib/url';

declare global {
  interface Window {
    PaymentIntegration?: {
      init: (config: LegacyAny) => Promise<LegacyAny>;
    };
  }
}

interface TbankPaymentFormProps {
  terminalKey: string;
  amount: number;
  onClose: () => void;
  onSuccess: () => void;
  onFail: () => void;
}

export function TbankPaymentForm({ terminalKey, amount, onClose, onSuccess, onFail }: TbankPaymentFormProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let integration: LegacyAny = null;

    async function init() {
      try {
        if (!window.PaymentIntegration) {
          await loadSdk();
        }
        if (!window.PaymentIntegration || cancelled) return;

        integration = await window.PaymentIntegration.init({
          terminalKey,
          product: 'eacq',
          features: { payment: {} },
        });

        if (cancelled) return;

        await integration.payments.setPaymentStartCallback(async () => {
          const res = await initiateTopup('tbank', amount);
          const paymentUrl = safePaymentUrl(res?.payment_url);
          if (paymentUrl) return paymentUrl;
          throw new Error('Платёжный провайдер вернул некорректную ссылку');
        });

        if (cancelled) return;

        const container = containerRef.current;
        if (!container) return;

        await integration.payments.mount(container);

        if (!cancelled) setLoading(false);
      } catch (err: LegacyAny) {
        if (!cancelled) {
          setError(err?.message ?? 'Ошибка загрузки платёжной формы');
          setLoading(false);
        }
      }
    }

    init();

    return () => {
      cancelled = true;
      if (integration?.payments?.unmount) {
        integration.payments.unmount().catch(() => {});
      }
    };
  }, [terminalKey, amount]);

  useEffect(() => {
    function onMessage(e: MessageEvent) {
      // Exact-host check: String.includes would also match spoofed origins like
      // https://evil-tbank.ru.attacker.io — only real T-Bank domains are trusted.
      let host = '';
      try {
        host = new URL(e.origin).hostname;
      } catch {
        return;
      }
      const allowed = ['tbank.ru', 'tinkoff.ru', 't-static.ru', 'securepay.ru'];
      if (!allowed.some((d) => host === d || host.endsWith(`.${d}`))) return;
      try {
        const data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
        if (data?.type === 'payment-success' || data?.status === 'CONFIRMED' || data?.status === 'AUTHORIZED') {
          onSuccess();
        } else if (data?.type === 'payment-fail' || data?.status === 'REJECTED' || data?.status === 'CANCELED') {
          onFail();
        }
      } catch {
        // Сообщения от других источников могут быть не JSON — игнорируем.
      }
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onSuccess, onFail]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="relative mx-4 w-full max-w-md rounded-2xl bg-[color:var(--surface)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[color:var(--outline)] px-6 py-4">
          <div>
            <h3 className="text-lg font-semibold text-[color:var(--text)]">Оплата</h3>
            <p className="text-sm text-[color:var(--muted)]">{amount} ₽</p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-[color:var(--muted)] hover:bg-[color:var(--low)] hover:text-[color:var(--text)]">
            <X size={20} />
          </button>
        </div>

        {loading && (
          <div className="flex flex-col items-center justify-center py-10">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#34d399] border-t-transparent" />
            <p className="mt-3 text-sm text-[color:var(--muted)]">Загрузка способов оплаты...</p>
          </div>
        )}

        {error && (
          <div className="px-6 py-8 text-center">
            <p className="text-sm text-[color:var(--error)]">{error}</p>
            <button onClick={onClose} className="mt-4 text-sm text-[color:var(--muted)] hover:text-[color:var(--text)]">Закрыть</button>
          </div>
        )}

        <div
          ref={containerRef}
          className={loading || error ? 'hidden' : ''}
          style={{ padding: '16px 24px', minHeight: 200 }}
        />
      </div>
    </div>
  );
}

function loadSdk(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector('script[src*="integrationjs"]')) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://integrationjs.t-static.ru/integration.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Не удалось загрузить скрипт Т-Банка'));
    document.body.appendChild(script);
  });
}
