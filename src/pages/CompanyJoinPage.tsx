import type { LegacyAny } from '@/lib/legacyTypes';
import { useEffect, useState } from 'react';
import { joinCompanyByCode } from '@/lib/api';
import { navigate } from '@/lib/router';
import { toast } from '@/components/Toast';
import { CheckCircle, XCircle } from 'lucide-react';

interface CompanyJoinPageProps {
  code: string;
}

/**
 * Вступление в компанию по ссылке из приглашения.
 *
 * Ссылка вида /company/<id>/join/<code> (или /company/join/<code>).
 * Клик по ней — сразу вступление (если авторизован) и переход
 * в кабинет компании. Без кода — 404.
 */
export function CompanyJoinPage({ code }: CompanyJoinPageProps) {
  const [state, setState] = useState<'loading' | 'done' | 'error'>('loading');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!code) { setState('error'); return; }
    joinCompanyByCode(code)
      .then((r) => {
        setState('done');
        setMessage(r.message ?? 'Вы вступили в компанию');
        toast.success(r.message ?? 'Вы вступили в компанию');
      })
      .catch((e: LegacyAny) => {
        setState('error');
        setMessage(e?.message ?? 'Приглашение недействительно');
      });
  }, [code]);

  return (
    <div className="ok-result">
      <div className="ok-result-card">
        {state === 'loading' && (
          <>
            <span className="ok-spinner" style={{ width: 34, height: 34, margin: '0 auto 16px' }} />
            <h1>Проверяем приглашение…</h1>
            <p>Это займёт пару секунд.</p>
          </>
        )}

        {state === 'done' && (
          <>
            <div className="ok-result-icon success">
              <CheckCircle size={34} />
            </div>
            <h1>Вы в компании!</h1>
            <p>{message}</p>
            <button type="button" onClick={() => navigate('/dashboard/company')} className="btn btn-primary">
              Перейти в кабинет компании
            </button>
          </>
        )}

        {state === 'error' && (
          <>
            <div className="ok-result-icon error">
              <XCircle size={34} />
            </div>
            <h1>Приглашение недействительно</h1>
            <p>{message}</p>
            <p style={{ fontSize: 12, marginTop: -12 }}>
              Ссылка могла истечь (действует 7 дней) или уже быть использована.
              Попросите владельца компании выслать новую.
            </p>
            <button type="button" onClick={() => navigate('/')} className="btn btn-outline">
              На главную
            </button>
          </>
        )}
      </div>
    </div>
  );
}
