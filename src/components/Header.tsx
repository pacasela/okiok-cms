import { useEffect, useRef, useState } from 'react';
import {
  Heart,
  MessageSquare,
  LayoutDashboard,
  LogOut,
  User as UserIcon,
  Shield,
  Sun,
  Moon,
  Building2,
  Search,
  LayoutGrid,
  Plus,
  ChevronDown,
  ChevronRight,
  Wallet,
  Bell,
  Headphones,
  Check,
  MapPin,
  Palette,
  Tag,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { navigate, useRouter, getCurrentPath } from '@/lib/router';
import { useTheme, THEME_META } from '@/lib/theme';
import { cn, formatPrice } from '@/lib/utils';
import type { SiteSettings, Category } from '@/lib/types';
import { useFavorites } from '@/hooks/useFavorites';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { CatalogDialog } from './CatalogDialog';
import { CreateTypeModal } from './CreateTypeButton';
import { MessagesButton } from './MessagesButton';
import { NotificationsBell } from './NotificationsBell';
import { RegionDialog } from './RegionDialog';
import { ThemeDialog } from './ThemeDialog';
import { socket } from '@/lib/socket';

interface HeaderProps {
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (query: string, city: string) => void;
  initialQuery?: string;
  initialCity?: string;
}

const CITY_KEY = 'selected_city';

/**
 * Header — шапка OkiOk в точной структуре шаблона:
 * бренд → «Каталог» (tonal) → регион (outline) → действия
 * (избранное, сообщения, тема, профиль, «Разместить»).
 *
 * На мобильных каталог, регион, профиль и «Разместить» скрыты по правилам
 * шаблона — их заменяет нижняя навигация.
 */
export function Header({ settings, categories, onSearch, initialQuery = '', initialCity = '' }: HeaderProps) {
  const { user, profile, signOut, isAdmin, isOperator, myCompanyId } = useAuth();
  const { theme } = useTheme();
  const { favorites } = useFavorites();
  const { route } = useRouter();

  const [userMenuOpen, setUserMenuOpen] = useState(false);
  // На мобильных меню профиля открывается снизу шторкой (удобнее выпадашки),
  // на десктопе остаётся компактный поповер.
  const isMobile = useMediaQuery('(max-width: 760px)');
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [createTypeOpen, setCreateTypeOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [regionOpen, setRegionOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [city, setCity] = useState(() => {
    if (typeof window === 'undefined' || initialCity) return initialCity;
    // localStorage может быть заблокирован политикой браузера/приватным
    // режимом — исключение здесь роняло весь сайт через ErrorBoundary.
    try {
      return localStorage.getItem(CITY_KEY) || '';
    } catch {
      return '';
    }
  });

  const userRef = useRef<HTMLDivElement>(null);
  const mobileSearchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mobileSearchOpen) mobileSearchRef.current?.focus();
  }, [mobileSearchOpen]);

  // Connect WebSocket when user is logged in, disconnect on logout.
  useEffect(() => {
    if (user) {
      socket.reset();
      socket.connect();
    } else {
      socket.disconnect();
    }
    return () => {
      socket.disconnect();
    };
  }, [user]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (userRef.current && !userRef.current.contains(e.target as Node)) setUserMenuOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Мобильная шторка профиля: Escape закрывает, фон не прокручивается.
  useEffect(() => {
    if (!userMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setUserMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    const lockScroll = isMobile;
    const previousOverflow = document.body.style.overflow;
    if (lockScroll) document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      if (lockScroll) document.body.style.overflow = previousOverflow;
    };
  }, [userMenuOpen, isMobile]);

  const siteName = settings?.site_name ?? 'OkiOk';

  function go(path: string) {
    setCatalogOpen(false);
    setUserMenuOpen(false);
    navigate(path);
  }

  function applyCity(next: string) {
    setCity(next);
    try {
      if (next) localStorage.setItem(CITY_KEY, next);
      else localStorage.removeItem(CITY_KEY);
    } catch {
      /* ignore */
    }
    onSearch(searchQuery, next);
  }

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    onSearch(searchQuery.trim(), city);
    setMobileSearchOpen(false);
  }

  const activeCategorySlug = route.path.startsWith('/category/')
    ? route.path.split('/')[2]
    : undefined;

  const favoritesCount = user ? favorites.length : 0;
  const initial = profile?.name?.[0] ?? user?.email?.[0]?.toUpperCase() ?? '';

  const themeEntry = (
    <button
      type="button"
      onClick={() => {
        setUserMenuOpen(false);
        setThemeOpen(true);
      }}
      className="flex w-full items-center gap-3 px-5 py-2.5 text-sm font-medium text-[var(--text)] transition-colors hover:bg-[var(--container)]"
    >
      {theme === 'light' ? (
        <Moon size={16} className="text-[var(--primary)]" />
      ) : (
        <Sun size={16} className="text-[var(--primary)]" />
      )}
      Цветовая тема
    </button>
  );

  return (
    <header className="ok-topbar">
      <div className="ok-header-inner">
        <button
          type="button"
          className="ok-brand"
          onClick={() => go('/')}
          aria-label={`${siteName} — главная`}
        >
          <span className="ok-wordmark">
            Oki<span>Ok</span>
            <span className="ok-brand-check" aria-hidden="true">
              <Check />
            </span>
          </span>
          <span className="ok-brand-caption">Доска объявлений</span>
        </button>

        <button
          type="button"
          onClick={() => setCatalogOpen(true)}
          aria-label="Каталог"
          aria-haspopup="dialog"
          className="btn btn-tonal ok-catalog-button"
        >
          <LayoutGrid size={19} />
          Каталог
        </button>

        <button
          type="button"
          onClick={() => setRegionOpen(true)}
          className="btn btn-outline ok-region-button"
          aria-label={`Регион: ${city || 'все регионы'}`}
        >
          <MapPin size={17} />
          <span className="max-w-[140px] truncate">{city || 'Все регионы'}</span>
          <ChevronDown size={15} />
        </button>

        <form
          className="ok-header-search ok-header-search-desktop"
          role="search"
          onSubmit={submitSearch}
        >
          <button type="submit" className="ok-header-search-submit" aria-label="Найти">
            <Search />
          </button>
          <input
            type="search"
            name="q"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Поиск объявлений"
            aria-label="Поиск объявлений"
            autoComplete="off"
          />
        </form>

        <div className="ok-header-actions">
          <button
            type="button"
            onClick={() => setMobileSearchOpen((o) => !o)}
            aria-label="Поиск"
            aria-expanded={mobileSearchOpen}
            className="ok-icon-btn ok-search-toggle"
          >
            <Search />
          </button>
          <button
            type="button"
            onClick={() => go('/dashboard/favorites')}
            aria-label="Избранное"
            title="Избранное"
            className="ok-icon-btn ok-header-fav"
          >
            <Heart />
            {favoritesCount > 0 && (
              <span className="ok-counter">{favoritesCount > 99 ? '99+' : favoritesCount}</span>
            )}
          </button>

          <MessagesButton className="ok-desktop-chat" />

          {/* Колокольчик уведомлений: виден и на десктопе, и на мобильных.
              Сам компонент возвращает null, если пользователь не вошёл. */}
          <NotificationsBell />

          <button
            type="button"
            onClick={() => setThemeOpen(true)}
            aria-label="Выбрать цветовую тему"
            title="Цветовая тема"
            className="ok-icon-btn"
          >
            {theme === 'light' ? <Moon /> : <Sun />}
          </button>

          <div ref={userRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setUserMenuOpen((o) => !o)}
              aria-label="Личный кабинет"
              aria-expanded={userMenuOpen}
              className="ok-icon-btn ok-profile-header"
            >
              {user && initial ? (
                <span
                  style={{
                    fontSize: 14,
                    fontWeight: 700,
                    color: 'var(--primary)',
                    lineHeight: 1,
                  }}
                >
                  {initial}
                </span>
              ) : (
                <UserIcon />
              )}
            </button>

            {userMenuOpen && (
              <>
                {isMobile && (
                  // Затемнение под мобильной шторкой: тап закрывает меню.
                  <div
                    className="ok-profile-sheet-backdrop"
                    onClick={() => setUserMenuOpen(false)}
                    aria-hidden="true"
                  />
                )}
                <div
                  className={
                    isMobile
                      ? 'ok-profile-sheet'
                      : 'ok-profile-menu absolute right-0 top-full z-30 mt-3 max-h-[calc(100vh-6rem)] w-[280px] overflow-y-auto rounded-[20px] border border-[var(--outline)] bg-[var(--surface)] shadow-[var(--shadow)] animate-scale-in'
                  }
                  role={isMobile ? 'dialog' : undefined}
                  aria-modal={isMobile ? true : undefined}
                  aria-label={isMobile ? 'Меню профиля' : undefined}
                >
                {isMobile && (
                  // Полоска-«ручка» сверху шторки — по тапу закрывает меню.
                  <button
                    type="button"
                    className="ok-sheet-handle"
                    aria-label="Закрыть меню"
                    onClick={() => setUserMenuOpen(false)}
                  />
                )}
                {user ? (
                  <>
                    <div className="ok-menu-user">
                      <div className="ok-menu-user-avatar">{initial}</div>
                      <div className="ok-menu-user-info">
                        <p className="ok-menu-user-name">{profile?.name || 'Пользователь'}</p>
                        <p className="ok-menu-user-email">{user.email}</p>
                        <span
                          className={cn(
                            'ok-menu-user-role',
                            profile?.role === 'admin'
                              ? 'bg-[var(--error-bg)] text-[var(--error)]'
                              : profile?.role === 'operator'
                                ? 'bg-[var(--primary-container)] text-[var(--on-container)]'
                                : profile?.role === 'business'
                                  ? 'bg-[var(--warning-bg)] text-[var(--warning)]'
                                  : 'bg-[var(--container)] text-[var(--muted)]'
                          )}
                        >
                          {profile?.role === 'admin'
                            ? 'Админ'
                            : profile?.role === 'operator'
                              ? 'Оператор'
                              : profile?.role === 'business'
                                ? 'Бизнес'
                                : 'Физлицо'}
                        </span>
                      </div>
                    </div>

                    <MenuLink
                      icon={Wallet}
                      iconClass="ok-menu-row-icon--success"
                      label={formatPrice(profile?.balance ?? 0, 'RUB')}
                      sub="Баланс кошелька"
                      onClick={() => go('/wallet')}
                    />

                    <div className="ok-menu-list">
                      <MenuLink icon={LayoutDashboard} label="Личный кабинет" onClick={() => go('/dashboard')} />
                      <MenuLink icon={Heart} label="Избранное" onClick={() => go('/dashboard/favorites')} />
                      <MenuLink icon={MessageSquare} label="Сообщения" onClick={() => go('/messages')} />
                      <MenuLink icon={Bell} label="Уведомления" onClick={() => go('/notifications')} />
                      <MenuLink
                        icon={MapPin}
                        label="Город"
                        sub={city || 'Все регионы'}
                        onClick={() => {
                          setUserMenuOpen(false);
                          setRegionOpen(true);
                        }}
                      />
                      <MenuLink
                        icon={Palette}
                        label="Цветовая тема"
                        sub={THEME_META[theme]?.label ?? 'Светлая'}
                        onClick={() => {
                          setUserMenuOpen(false);
                          setThemeOpen(true);
                        }}
                      />
                      {myCompanyId && (
                        <MenuLink
                          icon={Building2}
                          label="Магазин"
                          sub={
                            getCurrentPath().includes('/dashboard/company')
                              ? 'Перейти к физлицу'
                              : 'Кабинет компании'
                          }
                          onClick={() => {
                            const isOnCompany = getCurrentPath().includes('/dashboard/company');
                            go(isOnCompany ? '/dashboard' : '/dashboard/company');
                          }}
                        />
                      )}
                      {isAdmin && <MenuLink icon={Shield} label="Админ-панель" onClick={() => go('/admin')} />}
                      {isOperator && (
                        <MenuLink icon={Headphones} label="Панель оператора" onClick={() => go('/operator')} />
                      )}
                      <MenuLink icon={Tag} label="Тарифы и продвижение" onClick={() => go('/pricing')} />
                      <MenuLink icon={Headphones} label="Поддержка" onClick={() => go('/support')} />
                    </div>

                    <div className="ok-menu-footer">
                      <MenuLink
                        icon={LogOut}
                        label="Выйти"
                        danger
                        onClick={() => {
                          signOut();
                          go('/');
                        }}
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div className="px-5 py-4 text-center">
                      <UserIcon size={32} className="mx-auto mb-2 text-[var(--muted)]" />
                      <p className="text-sm text-[var(--muted)]">
                        Войдите, чтобы пользоваться всеми возможностями
                      </p>
                    </div>
                    <div className="space-y-2 border-t border-[var(--outline)] px-5 pb-4 pt-3">
                      <button
                        type="button"
                        onClick={() => go('/signin')}
                        className="btn btn-primary w-full"
                      >
                        Войти
                      </button>
                      <button
                        type="button"
                        onClick={() => go('/signin')}
                        className="btn btn-outline w-full"
                      >
                        Регистрация
                      </button>
                    </div>
                    <div className="border-t border-[var(--outline)] py-1.5">{themeEntry}</div>
                  </>
                )}
                </div>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setCreateTypeOpen(true)}
            aria-label="Разместить объявление"
            className="btn btn-primary ok-header-post"
          >
            <Plus size={19} />
            <span className="hidden whitespace-nowrap sm:inline">Разместить</span>
          </button>
        </div>
      </div>

      {mobileSearchOpen && (
        <div className="ok-header-search-row">
          <form className="ok-header-search" role="search" onSubmit={submitSearch}>
            <button type="submit" className="ok-header-search-submit" aria-label="Найти">
              <Search />
            </button>
            <input
              ref={mobileSearchRef}
              type="search"
              name="q"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск объявлений"
              aria-label="Поиск объявлений"
              autoComplete="off"
            />
          </form>
        </div>
      )}

      <CreateTypeModal open={createTypeOpen} onClose={() => setCreateTypeOpen(false)} />
      <CatalogDialog
        open={catalogOpen}
        onClose={() => setCatalogOpen(false)}
        categories={categories}
        activeSlug={activeCategorySlug}
      />
      <ThemeDialog open={themeOpen} onClose={() => setThemeOpen(false)} />
      <RegionDialog
        open={regionOpen}
        onClose={() => setRegionOpen(false)}
        value={city}
        onChange={applyCity}
      />
    </header>
  );
}

function MenuLink({
  icon: Icon,
  label,
  sub,
  onClick,
  danger,
  iconClass,
}: {
  icon: typeof UserIcon;
  label: string;
  sub?: string;
  onClick: () => void;
  danger?: boolean;
  iconClass?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn('ok-menu-row', danger && 'ok-menu-row--danger')}
    >
      <Icon size={20} className={cn('ok-menu-row-icon', iconClass)} />
      <span className="ok-menu-row-text">
        <b>{label}</b>
        {sub && <small>{sub}</small>}
      </span>
      <ChevronRight size={16} className="ok-menu-chevron" />
    </button>
  );
}
