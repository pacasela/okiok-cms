import { useEffect } from 'react';
import { useSEO } from '@/lib/seo';
import { navigate } from '@/lib/router';
import { CheckCircle } from 'lucide-react';

export function PaymentSuccessPage() {
  useSEO({ title: 'Оплата прошла успешно', noindex: true });

  useEffect(() => {
    const timer = setTimeout(() => navigate('/wallet'), 5000);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="ok-result">
      <div className="ok-result-card">
        <div className="ok-result-icon success">
          <CheckCircle size={34} />
        </div>
        <h1>Оплата прошла успешно</h1>
        <p>
          Средства зачислены на ваш баланс. Через несколько секунд вы будете
          перенаправлены в кошелёк.
        </p>
        <button type="button" onClick={() => navigate('/wallet')} className="btn btn-primary">
          Перейти в кошелёк
        </button>
      </div>
    </div>
  );
}

export default PaymentSuccessPage;
