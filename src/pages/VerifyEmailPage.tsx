import type { LegacyAny } from '@/lib/legacyTypes';
import { useState, useEffect, useRef } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { useRouter, navigate } from '@/lib/router';
import { useSEO } from '@/lib/seo';
import { post } from '@/lib/http';
import { Mail, ShieldCheck, CheckCircle2, XCircle, Loader2, ArrowRight } from 'lucide-react';
import type { SiteSettings, Category } from '@/lib/types';

interface VerifyEmailPageProps {
  settings: SiteSettings | null;
  categories: Category[];
}

type Status = 'loading' | 'success' | 'error';

const RESEND_COOLDOWN = 60; // seconds

/**
 * Подтверждение email в оформлении шаблона: состояния загрузки, успеха
 * и ошибки с ручным вводом кода и повторной отправкой письма.
 */
export function VerifyEmailPage({ settings, categories }: VerifyEmailPageProps) {
  const { route } = useRouter();
  const token = route.query.get('token');

  const [status, setStatus] = useState<Status>('loading');
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const cooldownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const redirectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useSEO({ title: 'Подтверждение email — OkiOk', noindex: true });

  useEffect(() => {
    return () => {
      if (cooldownRef.current) clearInterval(cooldownRef.current);
      if (redirectTimer.current) clearTimeout(redirectTimer.current);
    };
  }, []);

  // If a token is present in the URL, verify immediately on mount.
  useEffect(() => {
    if (!token) {
      setStatus('error');
      setMessage('Ссылка не содержит токена подтверждения. Попробуйте ввести код или запросить письмо повторно.');
      return;
    }
    let cancelled = false;
    post<{ message?: string; email?: string; already?: boolean }>('/auth/verify-email', { token })
      .then((res) => {
        if (cancelled) return;
        setStatus('success');
        setMessage(res.message || 'Email подтверждён');
        if (res.email) setEmail(res.email);
        // Redirect to login after 3 seconds.
        redirectTimer.current = setTimeout(() => navigate('/signin'), 3000);
      })
      .catch((e: LegacyAny) => {
        if (cancelled) return;
        setStatus('error');
        setMessage(e?.message ?? 'Не удалось подтвердить email');
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  function startResendCooldown() {
    setResendCooldown(RESEND_COOLDOWN);
    if (cooldownRef.current) clearInterval(cooldownRef.current);
    cooldownRef.current = setInterval(() => {
      setResendCooldown((s) => {
        if (s <= 1) {
          if (cooldownRef.current) clearInterval(cooldownRef.current);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
  }

  // Manual code entry path (used when the token was absent/invalid but the
  // user still has the 6-digit code from the email).
  async function handleCodeSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email || !code || code.trim().length < 4) {
      setMessage('Введите email и код из письма');
      return;
    }
    setSubmitting(true);
    try {
      await post('/auth/verify-email', { email, code: code.trim() });
      setStatus('success');
      setMessage('Email подтверждён! Вы будете перенаправлены ко входу.');
      redirectTimer.current = setTimeout(() => navigate('/signin'), 3000);
    } catch (err: LegacyAny) {
      setStatus('error');
      setMessage(err?.message ?? 'Неверный код подтверждения');
    } finally {
      setSubmitting(false);
    }
  }

  // Re-send the verification email for a given address.
  async function handleResend() {
    if (resendCooldown > 0) return;
    if (!email) {
      setMessage('Введите email, на который отправить новое письмо');
      return;
    }
    setMessage('');
    try {
      await post('/auth/resend-verification', { email });
      setMessage('Новое письмо отправлено. Проверьте почту и нажмите ссылку или введите код.');
      startResendCooldown();
    } catch (err: LegacyAny) {
      setMessage(err?.message ?? 'Не удалось отправить письмо');
    }
  }

  return (
    <AppLayout settings={settings} categories={categories} onSearch={() => {}} hideFooter>
      <div className="ok-auth">
        <div className="ok-auth-card">
          {/* Loading state */}
          {status === 'loading' && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, padding: '34px 0' }}>
              <Loader2 size={38} style={{ color: 'var(--primary)', animation: 'ok-spin .8s linear infinite' }} />
              <p className="ok-muted" style={{ fontSize: 13.5 }}>Подтверждаем ваш email…</p>
            </div>
          )}

          {/* Success state */}
          {status === 'success' && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, padding: '26px 0', textAlign: 'center' }}>
              <span
                style={{
                  width: 64, height: 64, display: 'grid', placeItems: 'center', borderRadius: '50%',
                  background: 'color-mix(in srgb, var(--success) 16%, transparent)', color: 'var(--success)',
                }}
              >
                <CheckCircle2 size={34} />
              </span>
              <div>
                <h1 style={{ fontSize: 21, letterSpacing: '-0.02em', margin: 0 }}>Email подтверждён!</h1>
                <p className="ok-muted" style={{ marginTop: 8, fontSize: 13.5, lineHeight: 1.6 }}>{message}</p>
              </div>
              <p className="ok-auth-note">Через 3 секунды вы будете перенаправлены на страницу входа…</p>
              <button
                type="button"
                onClick={() => navigate('/signin')}
                className="btn btn-tonal"
              >
                Перейти ко входу <ArrowRight size={16} />
              </button>
            </div>
          )}

          {/* Error state */}
          {status === 'error' && (
            <div style={{ paddingTop: 8 }}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, textAlign: 'center', marginBottom: 20 }}>
                <span
                  style={{
                    width: 64, height: 64, display: 'grid', placeItems: 'center', borderRadius: '50%',
                    background: 'var(--error-bg)', color: 'var(--error)',
                  }}
                >
                  <XCircle size={34} />
                </span>
                <div>
                  <h1 style={{ fontSize: 20, letterSpacing: '-0.02em', margin: 0 }}>Не удалось подтвердить email</h1>
                  <p className="ok-muted" style={{ marginTop: 8, fontSize: 13.5, lineHeight: 1.6 }}>{message}</p>
                </div>
              </div>

              {/* Manual code entry fallback */}
              <form onSubmit={handleCodeSubmit} className="ok-auth-group">
                <p style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <ShieldCheck size={16} /> Ввести код из письма
                </p>

                <label className="ok-field">
                  Email
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="email@example.com"
                    autoComplete="email"
                  />
                </label>

                <label className="ok-field" style={{ marginBottom: 0 }}>
                  Код подтверждения
                  <input
                    type="text"
                    inputMode="numeric"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="ok-code-input"
                  />
                </label>

                <button type="submit" disabled={submitting} className="btn btn-primary" style={{ width: '100%', marginTop: 14 }}>
                  {submitting ? <span className="ok-spinner" /> : 'Подтвердить'}
                </button>
              </form>

              {/* Re-send */}
              <div className="ok-auth-alt">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, marginBottom: 4 }}>
                  <Mail size={15} style={{ color: 'var(--primary)' }} />
                  <span>Не пришло письмо?</span>
                </div>
                {resendCooldown > 0 ? (
                  <span>Отправить повторно через {resendCooldown} сек</span>
                ) : (
                  <button type="button" onClick={handleResend}>Отправить письмо повторно</button>
                )}
              </div>

              <div className="ok-auth-alt" style={{ marginTop: 4 }}>
                <button type="button" onClick={() => navigate('/signin')}>Перейти ко входу</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </AppLayout>
  );
}
