import { useState } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { useAuth } from '@/lib/auth';
import { navigate } from '@/lib/router';
import { useSEO } from '@/lib/seo';
import { toast } from '@/components/Toast';
import { Mail, ArrowRight, CheckCircle2 } from 'lucide-react';
import type { SiteSettings, Category } from '@/lib/types';

interface ForgotPasswordPageProps {
  settings: SiteSettings | null;
  categories: Category[];
}

/**
 * Восстановление пароля в оформлении шаблона: панель с полем email и
 * подтверждением отправки письма.
 */
export function ForgotPasswordPage({ settings, categories }: ForgotPasswordPageProps) {
  const { resetPassword } = useAuth();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  useSEO({ title: `Восстановление пароля — ${settings?.site_name ?? 'Объявления'}`, noindex: true });

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    const { error } = await resetPassword(email);
    setLoading(false);
    if (error) {
      toast.error(error);
    } else {
      setSent(true);
      toast.success('Инструкции отправлены на email');
    }
  }

  return (
    <AppLayout settings={settings} categories={categories} onSearch={() => {}}>
      <div className="ok-auth">
        <div className="ok-auth-card">
          <div className="ok-auth-head">
            <span className="ok-auth-icon">
              <Mail size={22} />
            </span>
            <div style={{ minWidth: 0 }}>
              <h1>Восстановление пароля</h1>
              <p>Пришлём ссылку для сброса пароля</p>
            </div>
          </div>

          {sent ? (
            <div className="ok-panel" style={{ padding: 18, display: 'flex', gap: 10 }}>
              <CheckCircle2 size={20} style={{ color: 'var(--success)', flexShrink: 0, marginTop: 2 }} />
              <p className="ok-muted" style={{ fontSize: 13.5, lineHeight: 1.6 }}>
                Письмо с инструкциями отправлено на <b style={{ color: 'var(--text)' }}>{email}</b>.
                Проверьте почту и следуйте ссылке для восстановления пароля.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit}>
              <label className="ok-field">
                <span>Email <span style={{ color: 'var(--error)' }}>*</span></span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="email@example.com"
                  autoComplete="email"
                  required
                />
              </label>

              <button type="submit" disabled={loading} className="btn btn-primary" style={{ width: '100%' }}>
                {loading ? (
                  <span className="ok-spinner" />
                ) : (
                  <>Отправить <ArrowRight size={17} /></>
                )}
              </button>
            </form>
          )}

          <div className="ok-auth-alt">
            <button type="button" onClick={() => navigate('/signin')}>
              ← Вернуться ко входу
            </button>
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
