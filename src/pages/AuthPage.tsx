import { useState, useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import { AppLayout } from '@/components/AppLayout';
import { useAuth } from '@/lib/auth';
import { navigate, useRouter } from '@/lib/router';
import { useSEO } from '@/lib/seo';
import { toast } from '@/components/Toast';
import { Lock, ArrowRight, ShieldCheck, User, Building2, AlertCircle } from 'lucide-react';
import { PasswordInput } from '@/components/ui/PasswordInput';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { cn, getErrorMessage } from '@/lib/utils';
import { initMaxAuth, getMaxAuthStatus, completeMaxAuth, type MaxAuthStart } from '@/lib/api';
import type { SiteSettings, Category } from '@/lib/types';

interface AuthPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  mode: 'signin' | 'signup';
}

const RESEND_COOLDOWN = 60; // seconds

/**
 * Вход и регистрация в оформлении шаблона: центрированная панель,
 * поля .ok-field, сегментированный выбор типа аккаунта и экран
 * подтверждения email. Вся логика авторизации прежняя.
 */
export function AuthPage({ settings, categories, mode }: AuthPageProps) {
  const { signIn, signUp, verifyEmail, resendCode, refreshProfile } = useAuth();
  const { route } = useRouter();
  const isSignUp = mode === 'signup';
  // Возврат к исходному действию после входа/регистрации (например, /create)
  const nextUrl = route.query.get('next');
  const goAfterAuth = () => navigate(nextUrl || '/dashboard');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // account type selection (signup only)
  const [accountType, setAccountType] = useState<'individual' | 'company'>('individual');
  // company form fields (signup as company)
  const [companyName, setCompanyName] = useState('');
  const [companyInn, setCompanyInn] = useState('');
  const [companyWebsite, setCompanyWebsite] = useState('');
  const [companyDescription, setCompanyDescription] = useState('');
  const [companyLogo, setCompanyLogo] = useState('');
  const [companyPhone, setCompanyPhone] = useState('');

  // Email-verification flow state.
  const [verifyEmailAddress, setVerifyEmailAddress] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const cooldownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Вход через MAX: одноразовая сессия + опрос подтверждения в боте.
  const [maxSession, setMaxSession] = useState<MaxAuthStart | null>(null);
  const [maxQr, setMaxQr] = useState('');
  const [maxState, setMaxState] = useState<'idle' | 'waiting' | 'expired' | 'error'>('idle');
  const [maxError, setMaxError] = useState('');

  async function startMaxAuth() {
    setMaxError('');
    setMaxState('waiting');
    try {
      const session = await initMaxAuth('web');
      setMaxSession(session);
      try {
        setMaxQr(await QRCode.toDataURL(session.link, { margin: 1, width: 220 }));
      } catch {
        setMaxQr('');
      }
      // На смартфоне сразу открываем MAX по deep link.
      if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
        window.location.href = session.link;
      }
    } catch (e) {
      setMaxState('error');
      setMaxError(getErrorMessage(e, 'Не удалось начать вход через MAX'));
    }
  }

  function cancelMaxAuth() {
    setMaxSession(null);
    setMaxState('idle');
    setMaxQr('');
  }

  useEffect(() => {
    if (!maxSession || maxState !== 'waiting') return;
    let cancelled = false;
    const tick = async () => {
      try {
        const st = await getMaxAuthStatus(maxSession.id);
        if (cancelled) return;
        if (st.status === 'confirmed') {
          const result = await completeMaxAuth(maxSession.id, maxSession.token);
          if (cancelled) return;
          cancelMaxAuth();
          await refreshProfile();
          toast.success(result.linked ? 'MAX привязан' : 'Вход через MAX выполнен');
          goAfterAuth();
        } else if (st.status === 'expired') {
          setMaxState('expired');
        }
      } catch {
        // Сетевые ошибки не прерывают опрос.
      }
    };
    const timer = window.setInterval(tick, 2000);
    void tick();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maxSession, maxState]);

  useEffect(() => {
    return () => {
      if (cooldownRef.current) clearInterval(cooldownRef.current);
    };
  }, []);

  useSEO({
    title: `${isSignUp ? 'Регистрация' : 'Вход'} — ${settings?.site_name ?? 'Объявления'}`,
    description: isSignUp ? 'Создайте аккаунт для размещения объявлений.' : 'Войдите в личный кабинет.',
    noindex: true,
  });

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);

    if (isSignUp) {
      if (name.trim().length < 2) {
        setError('Введите имя (минимум 2 символа)');
        setLoading(false);
        return;
      }
      if (password.length < 8) {
        setError('Пароль должен быть не менее 8 символов');
        setLoading(false);
        return;
      }
      if (accountType === 'company' && companyName.trim().length < 2) {
        setError('Введите название компании');
        setLoading(false);
        return;
      }
      const { error, requiresVerification } = await signUp(email, password, name, phone, accountType, {
        name: companyName,
        inn: companyInn,
        website: companyWebsite,
        description: companyDescription,
        logo: companyLogo,
        phone: companyPhone || phone,
      });
      if (error) {
        setError(error);
        setLoading(false);
      } else if (requiresVerification) {
        setVerifyEmailAddress(email);
        startResendCooldown();
        setLoading(false);
      } else {
        toast.success(accountType === 'company' ? 'Аккаунт создан! Компания отправлена на модерацию.' : 'Аккаунт создан! Добро пожаловать.');
        goAfterAuth();
      }
    } else {
      const { error, requiresVerification } = await signIn(email, password);
      if (error) {
        setError(error === 'Invalid login credentials' ? 'Неверный email или пароль' : error);
        setLoading(false);
      } else if (requiresVerification) {
        setVerifyEmailAddress(email);
        startResendCooldown();
        setLoading(false);
      } else {
        toast.success('Вы вошли в систему');
        goAfterAuth();
      }
    }
  }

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

  async function handleVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    if (!verifyEmailAddress) return;
    if (!code || code.trim().length < 4) {
      setError('Введите код из письма');
      return;
    }
    setVerifying(true);
    setError('');
    const { error } = await verifyEmail(verifyEmailAddress, code.trim());
    if (error) {
      setError(error);
      setVerifying(false);
    } else {
      toast.success('Email подтверждён! Добро пожаловать.');
      goAfterAuth();
    }
  }

  async function handleResend() {
    if (!verifyEmailAddress || resendCooldown > 0) return;
    setError('');
    const { error } = await resendCode(verifyEmailAddress);
    if (error) {
      setError(error);
    } else {
      toast.success('Новый код отправлен на ваш email');
      startResendCooldown();
    }
  }

  // ---- Email verification screen ----
  if (verifyEmailAddress) {
    return (
      <AppLayout settings={settings} categories={categories} onSearch={() => {}} hideFooter>
        <div className="ok-auth">
          <div className="ok-auth-card">
            <div className="ok-auth-head">
              <span className="ok-auth-icon">
                <ShieldCheck size={24} />
              </span>
              <div style={{ minWidth: 0 }}>
                <h1>Подтвердите email</h1>
                <p>
                  Мы отправили код на <b style={{ color: 'var(--text)' }}>{verifyEmailAddress}</b>
                </p>
              </div>
            </div>

            <form onSubmit={handleVerifyCode}>
              <label className="ok-field">
                Код из письма
                <input
                  type="text"
                  inputMode="numeric"
                  autoFocus
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="ok-code-input"
                  required
                />
              </label>
              <p className="ok-auth-note" style={{ marginTop: -8, marginBottom: 16 }}>
                Код действителен 15 минут
              </p>

              {error && (
                <div className="ok-error" role="alert">
                  <AlertCircle size={16} />
                  <span>{error}</span>
                </div>
              )}

              <button type="submit" disabled={verifying} className="btn btn-primary" style={{ width: '100%' }}>
                {verifying ? (
                  <span className="ok-spinner" />
                ) : (
                  <>
                    Подтвердить email
                    <ArrowRight size={17} />
                  </>
                )}
              </button>

              <div className="ok-auth-alt">
                {resendCooldown > 0 ? (
                  <span>Отправить повторно через {resendCooldown} сек</span>
                ) : (
                  <button type="button" onClick={handleResend}>
                    Отправить повторно
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout settings={settings} categories={categories} onSearch={() => {}} hideFooter>
      <div className="ok-auth">
        <div className={cn('ok-auth-card', isSignUp && accountType === 'company' && 'wide')}>
          <h1>{isSignUp ? 'Создать аккаунт' : 'Вход в систему'}</h1>
          <p className="ok-auth-sub">
            {isSignUp ? 'Зарегистрируйтесь, чтобы размещать объявления' : 'Войдите в личный кабинет'}
          </p>

          <form onSubmit={handleSubmit}>
            {isSignUp && (
              <>
                <div className="ok-field">
                  <span>Тип аккаунта</span>
                  <SegmentedControl
                    ariaLabel="Тип аккаунта"
                    value={accountType}
                    onChange={setAccountType}
                    options={[
                      { value: 'individual', label: 'Физ. лицо', icon: <User size={17} /> },
                      { value: 'company', label: 'Компания', icon: <Building2 size={17} /> },
                    ]}
                  />
                </div>

                <label className="ok-field">
                  <span>Имя <span style={{ color: 'var(--error)' }}>*</span></span>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Как вас зовут"
                    required
                  />
                </label>
              </>
            )}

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

            {isSignUp && (
              <label className="ok-field">
                Телефон
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+7 900 000-00-00"
                  autoComplete="tel"
                />
              </label>
            )}

            {/* Company-specific fields (signup as company) */}
            {isSignUp && accountType === 'company' && (
              <div className="ok-auth-group">
                <p>Данные компании</p>

                <label className="ok-field">
                  <span>Название компании <span style={{ color: 'var(--error)' }}>*</span></span>
                  <input
                    type="text"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="ООО «Пример»"
                    required
                  />
                </label>

                <div className="ok-form-row">
                  <label className="ok-field">
                    ИНН / ОГРН
                    <input
                      type="text"
                      value={companyInn}
                      onChange={(e) => setCompanyInn(e.target.value)}
                      placeholder="ИНН или ОГРН"
                    />
                  </label>
                  <label className="ok-field">
                    Сайт
                    <input
                      type="url"
                      value={companyWebsite}
                      onChange={(e) => setCompanyWebsite(e.target.value)}
                      placeholder="https://example.com"
                    />
                  </label>
                </div>

                <label className="ok-field">
                  Контактный телефон
                  <input
                    type="tel"
                    value={companyPhone}
                    onChange={(e) => setCompanyPhone(e.target.value)}
                    placeholder="+7 900 000-00-00"
                  />
                </label>

                <label className="ok-field">
                  Ссылка на логотип
                  <input
                    type="url"
                    value={companyLogo}
                    onChange={(e) => setCompanyLogo(e.target.value)}
                    placeholder="https://…/logo.png"
                  />
                </label>

                <label className="ok-field" style={{ marginBottom: 0 }}>
                  Описание
                  <textarea
                    value={companyDescription}
                    onChange={(e) => setCompanyDescription(e.target.value)}
                    rows={3}
                    placeholder="Кратко о вашей компании"
                  />
                </label>
              </div>
            )}

            <div className="ok-field">
              <label htmlFor="auth-password">
                <span>Пароль <span style={{ color: 'var(--error)' }}>*</span></span>
              </label>
              <PasswordInput
                id="auth-password"
                leadingIcon={<Lock size={18} />}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isSignUp ? 'Минимум 8 символов' : 'Ваш пароль'}
                autoComplete={isSignUp ? 'new-password' : 'current-password'}
                required
              />
            </div>

            {error && (
              <div className="ok-error" role="alert">
                <AlertCircle size={16} />
                <span>{error}</span>
              </div>
            )}

            <button type="submit" disabled={loading} className="btn btn-primary" style={{ width: '100%' }}>
              {loading ? (
                <span className="ok-spinner" />
              ) : (
                <>
                  {isSignUp ? 'Зарегистрироваться' : 'Войти'}
                  <ArrowRight size={17} />
                </>
              )}
            </button>
          </form>

          <div style={{ marginTop: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                <span style={{ flex: 1, height: 1, background: 'var(--outline)' }} />
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>или</span>
                <span style={{ flex: 1, height: 1, background: 'var(--outline)' }} />
              </div>
              <button
                type="button"
                className="btn btn-outline"
                style={{ width: '100%' }}
                onClick={startMaxAuth}
                disabled={maxState === 'waiting'}
              >
                Войти через MAX
              </button>
              {maxSession && (
                <div
                  style={{
                    marginTop: 12,
                    padding: 14,
                    borderRadius: 14,
                    border: '1px solid var(--outline)',
                    background: 'var(--low)',
                    textAlign: 'center',
                  }}
                >
                  {maxQr && (
                    <img
                      src={maxQr}
                      alt="QR-код для входа через MAX"
                      width={200}
                      height={200}
                      style={{ background: '#fff', borderRadius: 10, margin: '0 auto 8px' }}
                    />
                  )}
                  <p style={{ fontSize: 13, marginBottom: 6 }}>
                    Откройте бота в MAX и нажмите «Старт».
                  </p>
                  <a
                    href={maxSession.link}
                    target="_blank"
                    rel="noreferrer"
                    style={{ fontSize: 12, wordBreak: 'break-all', color: 'var(--primary)' }}
                  >
                    {maxSession.link}
                  </a>
                  <p className={maxState === 'expired' ? 'ok-error' : 'ok-muted'} style={{ fontSize: 12.5, marginTop: 8 }}>
                    {maxState === 'expired' ? 'Ссылка истекла. Попробуйте ещё раз.' : 'Ожидаем подтверждение…'}
                  </p>
                  <button type="button" className="btn btn-ghost" onClick={cancelMaxAuth}>
                    Отмена
                  </button>
                </div>
              )}
              {maxError && <p className="ok-error" style={{ marginTop: 8 }}>{maxError}</p>}
            </div>

          <div className="ok-auth-alt">
            {isSignUp ? (
              <>
                Уже есть аккаунт?{' '}
                <button type="button" onClick={() => navigate('/signin')}>Войти</button>
              </>
            ) : (
              <>
                Нет аккаунта?{' '}
                <button type="button" onClick={() => navigate('/signup')}>Регистрация</button>
                <span className="sep">·</span>
                <button type="button" onClick={() => navigate('/forgot')}>Забыли пароль?</button>
              </>
            )}
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
