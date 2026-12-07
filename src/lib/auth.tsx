/* eslint-disable react-refresh/only-export-components -- rule only affects dev Fast Refresh; splitting exports is a separate refactor */
import { getErrorMessage } from '@/lib/utils';
import type { LegacyAnyRecord } from '@/lib/legacyTypes';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiRequest, get, post } from '@/lib/http';
import { getToken, setToken, verifyEmailRequest, type VerifyEmailResponse } from '@/lib/api';
import { navigate } from '@/lib/router';
import { resetFavoritesCache, setFavoritesUser } from '@/hooks/useFavorites';
import type { Profile, UserRole } from '@/lib/types';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  phone: string;
  role: UserRole;
  business_name: string | null;
  business_logo: string | null;
  business_description: string | null;
  is_blocked: boolean;
  email_verified: boolean;
  birthday: string | null;
  created_at: string;
}

export interface Session {
  user: AuthUser | null;
}

export type AccountMode = 'personal' | 'company';
const MODE_KEY = 'board_account_mode';

interface AuthContextValue {
  session: Session | null;
  user: AuthUser | null;
  profile: Profile | null;
  loading: boolean;
  isAdmin: boolean;
  isOperator: boolean;
  isStaff: boolean;
  isBusiness: boolean;
  /** Режим аккаунта: физлицо или компания */
  accountMode: AccountMode;
  setAccountMode: (m: AccountMode) => void;
  /** ID текущей компании пользователя (null если нет компании) */
  myCompanyId: string | null;
  signIn: (email: string, password: string) => Promise<{ error: string | null; requiresVerification?: boolean }>;
  signUp: (email: string, password: string, name: string, phone: string, accountType?: 'individual' | 'company', company?: LegacyAnyRecord) => Promise<{ error: string | null; requiresVerification?: boolean }>;
  verifyEmail: (email: string, code: string) => Promise<{ error: string | null; already?: boolean }>;
  resendCode: (email: string) => Promise<{ error: string | null }>;
  resendVerification: (email: string) => Promise<{ error: string | null }>;
  verifyEmailByToken: (token: string) => Promise<{ error: string | null; email?: string; already?: boolean }>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<{ error: string | null }>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function readStoredMode(): AccountMode {
  try { return localStorage.getItem(MODE_KEY) === 'company' ? 'company' : 'personal'; } catch { return 'personal'; }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [accountMode, setAccountModeState] = useState<AccountMode>(readStoredMode);
  const [myCompanyId, setMyCompanyId] = useState<string | null>(null);

  const setAuthUser = (u: AuthUser | null) => {
    setUser(u);
    setProfile(u as unknown as Profile | null);
  };

  const setAccountMode = useCallback((m: AccountMode) => {
    setAccountModeState(m);
    try { localStorage.setItem(MODE_KEY, m); } catch {
      // Приватный режим/запрет localStorage — режим просто не сохраняется.
    }
  }, []);

  useEffect(() => {
    let settled = false;
    const finish = (u: AuthUser | null, clearToken = false) => {
      if (settled) return;
      settled = true;
      if (clearToken) {
        const token = getToken();
        if (token) setToken(null);
      }
      setAuthUser(u);
      setLoading(false);
    };

    // Страховка: слабая сеть/ретраи не должны держать весь UI на лоадере.
    const safety = window.setTimeout(() => finish(null), 8000);

    // Передаём Bearer-токен, если он есть: cookie работает только в том же
    // браузере, а мобильный/сторонний клиент держит токен в localStorage.
    // Фоновая проверка: ошибки/401 не должны всплывать глобальным toast.
    const token = getToken();
    apiRequest<{ user: AuthUser }>('GET', '/auth/me', {
      token: token ?? undefined,
      notifyOnError: false,
      retries: 1,
    })
      .then(({ user: u }) => finish(u))
      .catch(() => finish(null, true))
      .finally(() => {
        window.clearTimeout(safety);
      });
  }, []);

  // Избранное привязано к user.id. Раньше mountedRef в useFavorites блокировал
  // загрузку после логина — теперь смена id сбрасывает стор и запускает fetch.
  useEffect(() => {
    setFavoritesUser(user?.id ?? null);
  }, [user?.id]);

  // Загружаем компанию пользователя после логина
  const userId = user?.id;
  useEffect(() => {
    if (!userId) { setMyCompanyId(null); return; }
    import('@/lib/api').then(({ fetchMyCompanies }) =>
      fetchMyCompanies().then((companies) => {
        const id = companies.length > 0 ? companies[0].id : null;
        setMyCompanyId(id);
        if (!id) setAccountMode('personal');
      }).catch(() => setMyCompanyId(null))
    ).catch(() => setMyCompanyId(null));
  }, [userId, setAccountMode]);

  // Сброс режима если компании нет
  useEffect(() => {
    if (!myCompanyId && accountMode === 'company') {
      setAccountMode('personal');
    }
  }, [myCompanyId, accountMode, setAccountMode]);

  const signIn = async (email: string, password: string) => {
    try {
      const res = await post<{ user: AuthUser; requiresVerification?: boolean }>('/auth/login', {
        email,
        password,
      });
      if (res.requiresVerification) {
        return { error: null, requiresVerification: true };
      }
      setAuthUser(res.user);
      // Избранное предыдущего пользователя не должно протечь новому.
      setFavoritesUser(res.user?.id ?? null);
      resetFavoritesCache();
      return { error: null };
    } catch (e) {
      return { error: getErrorMessage(e, 'Ошибка входа') };
    }
  };

  const signUp = async (email: string, password: string, name: string, phone: string, accountType?: 'individual' | 'company', company?: LegacyAnyRecord) => {
    try {
      const res = await post<{ user?: AuthUser; requiresVerification?: boolean }>('/auth/register', {
        email,
        password,
        name,
        phone,
        account_type: accountType,
        company,
      });
      if (res.requiresVerification) {
        return { error: null, requiresVerification: true };
      }
      setAuthUser(res.user!);
      setFavoritesUser(res.user?.id ?? null);
      resetFavoritesCache();
      return { error: null };
    } catch (e) {
      return { error: getErrorMessage(e, 'Ошибка регистрации') };
    }
  };

  /**
   * Общая обработка ответа /verify-email. Ветка already:true НЕ выдаёт сессию:
   * знание email не доказывает владение аккаунтом, поэтому мы не сохраняем
   * токен и не авторизуем пользователя локально — только уходим на /signin.
   * Redirect отложен в macrotask, чтобы переопределить навигацию вызывающей
   * страницы («goAfterAuth» в AuthPage) после успешного подтверждения.
   */
  function applyVerifyResult(res: VerifyEmailResponse): {
    error: string | null;
    already?: boolean;
    email?: string;
  } {
    if (res.already) {
      setTimeout(() => navigate('/signin'), 0);
      return { error: null, already: true, email: res.email };
    }
    if (res.token) setToken(res.token);
    if (res.user) setAuthUser(res.user as unknown as AuthUser);
    // Обычный переход по ссылке из письма возвращает только { message, email }
    // и НЕ авторизует — пользователь входит обычным способом.
    return { error: null, email: res.email };
  }

  const verifyEmail = async (email: string, code: string) => {
    try {
      const res = await verifyEmailRequest({ email, code: code.trim() });
      return applyVerifyResult(res);
    } catch (e) {
      return { error: getErrorMessage(e, 'Ошибка подтверждения') };
    }
  };

  const resendCode = async (email: string) => {
    try {
      await post('/auth/resend-code', { email });
      return { error: null };
    } catch (e) {
      return { error: getErrorMessage(e, 'Ошибка отправки кода') };
    }
  };

  const resendVerification = async (email: string) => {
    try {
      await post('/auth/resend-verification', { email });
      return { error: null };
    } catch (e) {
      return { error: getErrorMessage(e, 'Ошибка отправки письма') };
    }
  };

  const verifyEmailByToken = async (token: string) => {
    try {
      const res = await verifyEmailRequest({ token });
      return applyVerifyResult(res);
    } catch (e) {
      return { error: getErrorMessage(e, 'Ошибка подтверждения') };
    }
  };

  const signOut = async () => {
    try {
      // Bearer нужен мобильным/сторонним клиентам без cookie: сервер
      // отзовёт именно ту сессию, которой мы здесь вышли.
      await post('/auth/logout', undefined, getToken() ?? undefined);
    } catch {
      // ignore
    }
    setToken(null);
    setAuthUser(null);
    setMyCompanyId(null);
    setAccountMode('personal');
    // Сначала снимаем привязку стора к старому user.id, иначе
    // resetFavoritesCache() успеет подгрузить избранное предыдущего юзера.
    setFavoritesUser(null);
    resetFavoritesCache();
  };

  const resetPassword = async (email: string) => {
    try {
      await post('/auth/forgot-password', { email });
      return { error: null };
    } catch (e) {
      return { error: getErrorMessage(e, 'Ошибка отправки') };
    }
  };

  const refreshProfile = async () => {
    try {
      const { user: u } = await get<{ user: AuthUser }>('/auth/me', getToken() ?? undefined);
      setAuthUser(u);
    } catch {
      // ignore
    }
  };

  const session: Session | null = user ? { user } : null;

  const value: AuthContextValue = {
    session,
    user,
    profile,
    loading,
    isAdmin: profile?.role === 'admin',
    isOperator: profile?.role === 'operator',
    isStaff: profile?.role === 'admin' || profile?.role === 'operator',
    isBusiness:
      profile?.role === 'business' ||
      profile?.role === 'admin' ||
      profile?.role === 'company_owner' ||
      profile?.role === 'company_moderator',
    accountMode,
    setAccountMode,
    myCompanyId,
    signIn,
    signUp,
    verifyEmail,
    resendCode,
    resendVerification,
    verifyEmailByToken,
    signOut,
    resetPassword,
    refreshProfile,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export function hasRole(profile: Profile | null, ...roles: UserRole[]): boolean {
  return !!profile && roles.includes(profile.role);
}
