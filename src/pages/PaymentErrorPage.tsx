import { useEffect } from 'react';
import { useSEO } from '@/lib/seo';
import { navigate } from '@/lib/router';
import { XCircle } from 'lucide-react';

export function PaymentErrorPage() {
  useSEO({ title: 'Ошибка оплаты', noindex: true });

  useEffect(() => {
    const timer = setTimeout(() => navigate('/wallet'), 5000);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="ok-result">
      <div className="ok-result-card">
        <div className="ok-result-icon error">
          <XCircle size={34} />
        </div>
        <h1>Ошибка оплаты</h1>
        <p>
          Платёж не был проведён. Попробуйте ещё раз или выберите другой способ
          оплаты.
        </p>
        <button type="button" onClick={() => navigate('/wallet')} className="btn btn-primary">
          Попробовать снова
        </button>
      </div>
    </div>
  );
}

export default PaymentErrorPage;
