import { useState } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { navigate } from '@/lib/router';
import { useSEO } from '@/lib/seo';
import { toast } from '@/components/Toast';
import { Lock, CheckCircle, ArrowRight, AlertCircle } from 'lucide-react';
import type { SiteSettings, Category } from '@/lib/types';

interface ResetPasswordPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  token: string;
}

/**
 * Установка нового пароля в оформлении шаблона: панель с двумя полями,
 * проверкой совпадения и экраном успеха.
 */
export function ResetPasswordPage({ settings, categories, token }: ResetPasswordPageProps) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  useSEO({ title: `Новый пароль — ${settings?.site_name ?? 'Объявления'}`, noindex: true });

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (password !== confirm) {
      setError('Пароли не совпадают');
      return;
    }
    if (password.length < 8) {
      setError('Пароль должен быть не короче 8 символов');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Ошибка');
      } else {
        setDone(true);
        toast.success('Пароль успешно изменён');
      }
    } catch {
      setError('Сервер недоступен');
    } finally {
      setLoading(false);
    }
  }

  return (
    <AppLayout settings={settings} categories={categories} onSearch={() => {}}>
      <div className="ok-auth">
        <div className="ok-auth-card">
          <div className="ok-auth-head">
            <span className="ok-auth-icon">
              <Lock size={22} />
            </span>
            <div style={{ minWidth: 0 }}>
              <h1>Новый пароль</h1>
              <p>Придумайте пароль для входа в аккаунт</p>
            </div>
          </div>

          {done ? (
            <>
              <div className="ok-panel" style={{ padding: 18, display: 'flex', gap: 10, marginBottom: 18 }}>
                <CheckCircle size={20} style={{ color: 'var(--success)', flexShrink: 0, marginTop: 2 }} />
                <p className="ok-muted" style={{ fontSize: 13.5, lineHeight: 1.6 }}>
                  Пароль успешно изменён! Теперь войдите с новым паролем.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/signin')}
                className="btn btn-primary"
                style={{ width: '100%' }}
              >
                Войти <ArrowRight size={17} />
              </button>
            </>
          ) : !token ? (
            <div className="ok-error">
              <AlertCircle size={16} />
              <span>Неверная ссылка для восстановления. Запросите новую на странице входа.</span>
            </div>
          ) : (
            <form onSubmit={handleSubmit}>
              {error && (
                <div className="ok-error" role="alert">
                  <AlertCircle size={16} />
                  <span>{error}</span>
                </div>
              )}

              <label className="ok-field">
                <span>Новый пароль <span style={{ color: 'var(--error)' }}>*</span></span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Минимум 8 символов"
                  autoComplete="new-password"
                  required
                  minLength={8}
                />
              </label>

              <label className="ok-field">
                <span>Повторите пароль <span style={{ color: 'var(--error)' }}>*</span></span>
                <input
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Ещё раз"
                  autoComplete="new-password"
                  required
                  minLength={8}
                />
              </label>

              <button type="submit" disabled={loading} className="btn btn-primary" style={{ width: '100%' }}>
                {loading ? (
                  <span className="ok-spinner" />
                ) : (
                  <>
                    Сохранить <ArrowRight size={17} />
                  </>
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
