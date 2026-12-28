import { useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard, Users, FileText, FolderTree, Settings, TrendingUp,
  Eye, Shield, ShieldCheck, Store, Bot, Map, LifeBuoy, Wallet, CreditCard,
  AlertTriangle, Star, ChevronRight, X, Menu as MenuIcon,
  ArrowUpRight, Zap, Tag, Send, Puzzle, UsersRound, Globe, Activity, Clock,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { navigate } from '@/lib/router';
import { useAuth } from '@/lib/auth';
import { getCachedRelease } from '@/lib/updates';

export type AdminSection =
  | 'dashboard'
  | 'ads' | 'categories' | 'classification' | 'companies' | 'companies-mod' | 'verification' | 'complaints' | 'reviews' | 'stories'
  | 'users' | 'telegram' | 'max' | 'team'
  | 'support' | 'paid-services' | 'domains' | 'promos' | 'payments' | 'parser' | 'regions' | 'quick-replies'
  | 'broadcasts' | 'settings' | 'stats' | 'health' | 'cron' | 'seo-landings' | 'home-builder' | 'templates' | 'modules' | 'store';

interface SidebarItem {
  key: AdminSection;
  label: string;
  icon: LucideIcon;
  badge?: number;
}

interface SidebarGroup {
  label: string;
  icon: LucideIcon;
  items: SidebarItem[];
}

type SidebarEntry = SidebarItem | SidebarGroup;

function isGroup(entry: SidebarEntry): entry is SidebarGroup {
  return 'items' in entry;
}

/** Есть ли доступное обновление CMS (кэш из раздела «Магазин»). */
function useUpdateAvailable(): boolean {
  const [available, setAvailable] = useState(() => Boolean(getCachedRelease()));
  useEffect(() => {
    const sync = () => setAvailable(Boolean(getCachedRelease()));
    window.addEventListener('vb:update-status', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('vb:update-status', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return available;
}

const MENU: SidebarEntry[] = [
  { key: 'dashboard', label: 'Дашборд', icon: LayoutDashboard },
  {
    label: 'Маркет',
    icon: Store,
    items: [
      { key: 'ads', label: 'Объявления', icon: FileText },
      { key: 'categories', label: 'Категории', icon: FolderTree },
      { key: 'classification', label: 'Классификация', icon: FolderTree },
      { key: 'companies', label: 'Компании', icon: Store },
      { key: 'companies-mod', label: 'Модерация', icon: AlertTriangle },
      { key: 'verification', label: 'Проверка компаний', icon: ShieldCheck },
      { key: 'complaints', label: 'Жалобы', icon: AlertTriangle },
      { key: 'reviews', label: 'Отзывы', icon: Star },
      { key: 'stories', label: 'Шопсы', icon: Eye },
      { key: 'seo-landings', label: 'SEO-страницы', icon: Globe },
    ],
  },
  {
    label: 'Пользователи',
    icon: Users,
    items: [
      { key: 'users', label: 'Управление', icon: Users },
      { key: 'team', label: 'Команда и роли', icon: UsersRound },
      { key: 'telegram', label: 'Telegram', icon: Bot },
      { key: 'max', label: 'MAX', icon: Bot },
    ],
  },
  {
    label: 'Финансы',
    icon: Wallet,
    items: [
      { key: 'payments', label: 'Платежные системы', icon: CreditCard },
      { key: 'paid-services', label: 'Платные услуги', icon: Zap },
      { key: 'domains', label: 'Домена магазинов', icon: Globe },
      { key: 'promos', label: 'Промокоды', icon: Tag },
    ],
  },
  {
    label: 'Системное',
    icon: Settings,
    items: [
      { key: 'settings', label: 'Настройки', icon: Settings },
      { key: 'templates', label: 'Шаблоны и скрипты', icon: Puzzle },
      { key: 'modules', label: 'Менеджер модулей', icon: Puzzle },
      { key: 'store', label: 'Магазин', icon: Store },
      { key: 'home-builder', label: 'Конструктор', icon: LayoutDashboard },
      { key: 'stats', label: 'Статистика', icon: TrendingUp },
      { key: 'health', label: 'Состояние системы', icon: Activity },
      { key: 'cron', label: 'Планировщик', icon: Clock },
      { key: 'support', label: 'Поддержка', icon: LifeBuoy },
      { key: 'parser', label: 'Парсер', icon: Bot },
      { key: 'regions', label: 'Регионы', icon: Map },
      { key: 'quick-replies', label: 'Быстрые ответы', icon: Zap },
      { key: 'broadcasts', label: 'Рассылки', icon: Send },
    ],
  },
];

function SidebarNavItem({
  item,
  active,
  nested,
}: {
  item: SidebarItem;
  active: boolean;
  nested?: boolean;
}) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      onClick={() => navigate(`/admin/${item.key}`)}
      className={cn('ok-side-item', active && 'active')}
      style={nested ? { fontSize: 13, padding: '8px 11px' } : undefined}
    >
      <Icon size={nested ? 16 : 17} />
      <span style={{ flex: 1, minWidth: 0, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {item.label}
      </span>
      {item.badge != null && item.badge > 0 && (
        <span className="ok-side-count">{item.badge}</span>
      )}
    </button>
  );
}

function SidebarGroupItem({
  group,
  activeSection,
  defaultOpen,
}: {
  group: SidebarGroup;
  activeSection: AdminSection;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const Icon = group.icon;
  const hasActive = group.items.some((i) => i.key === activeSection);

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="ok-side-item"
        style={{ color: hasActive ? 'var(--text)' : undefined }}
        aria-expanded={open}
      >
        <Icon size={17} />
        <span
          style={{
            flex: 1,
            minWidth: 0,
            textAlign: 'left',
            textTransform: 'uppercase',
            letterSpacing: '0.06em',
            fontSize: 10.5,
            fontWeight: 700,
          }}
        >
          {group.label}
        </span>
        <ChevronRight
          size={14}
          style={{
            flexShrink: 0,
            transition: 'transform 0.2s ease',
            transform: open ? 'rotate(90deg)' : undefined,
            color: 'var(--muted)',
          }}
        />
      </button>
      <div
        style={{
          overflow: 'hidden',
          transition: 'max-height 0.2s ease, opacity 0.2s ease',
          maxHeight: open ? 560 : 0,
          opacity: open ? 1 : 0,
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 1,
            margin: '2px 0 4px 20px',
            paddingLeft: 9,
            borderLeft: '1px solid var(--outline)',
          }}
        >
          {group.items.map((item) => (
            <SidebarNavItem
              key={item.key}
              item={item}
              active={activeSection === item.key}
              nested
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export function AdminSidebar({
  activeSection,
  mobileOpen,
  onCloseMobile,
}: {
  activeSection: AdminSection;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}) {
  const { user } = useAuth();
  const updateAvailable = useUpdateAvailable();
  const menu = useMemo(
    () =>
      MENU.map((entry) =>
        isGroup(entry)
          ? {
              ...entry,
              items: entry.items.map((item) =>
                item.key === 'store' && updateAvailable ? { ...item, badge: 1 } : item
              ),
            }
          : entry
      ),
    [updateAvailable]
  );

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden"
          style={{ background: 'rgba(9, 12, 18, 0.55)', backdropFilter: 'blur(3px)' }}
          onClick={onCloseMobile}
        />
      )}

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex w-[260px] flex-col',
          'transition-transform duration-300 ease-out',
          'lg:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        )}
        style={{
          background: 'var(--card)',
          borderRight: '1px solid var(--outline)',
          boxShadow: mobileOpen ? '0 20px 60px rgba(0,0,0,0.35)' : undefined,
        }}
      >
        {/* Brand */}
        <div
          className="flex items-center gap-3 px-4"
          style={{ height: 72, borderBottom: '1px solid var(--outline)' }}
        >
          <div
            style={{
              width: 38,
              height: 38,
              flexShrink: 0,
              display: 'grid',
              placeItems: 'center',
              borderRadius: 12,
              background: 'var(--primary-container)',
              color: 'var(--on-container)',
            }}
          >
            <Shield size={18} />
          </div>
          <div className="flex flex-col" style={{ minWidth: 0 }}>
            <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text)', letterSpacing: '0.01em' }}>
              OKIOK.RU
            </span>
            <span
              style={{
                fontSize: 10,
                fontWeight: 600,
                color: 'var(--muted)',
                textTransform: 'uppercase',
                letterSpacing: '0.09em',
              }}
            >
              Панель управления
            </span>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden"
            style={{
              marginLeft: 'auto',
              padding: 6,
              borderRadius: 9,
              color: 'var(--muted)',
              background: 'none',
              border: 0,
              cursor: 'pointer',
            }}
            aria-label="Закрыть меню"
          >
            <X size={18} />
          </button>
        </div>

        {/* Menu */}
        <nav
          className="flex-1 overflow-y-auto"
          style={{ padding: '12px 10px', display: 'flex', flexDirection: 'column', gap: 2 }}
          aria-label="Разделы админ-панели"
        >
          {menu.map((entry) => {
            if (isGroup(entry)) {
              return (
                <SidebarGroupItem
                  key={entry.label}
                  group={entry}
                  activeSection={activeSection}
                  defaultOpen={entry.items.some((item) => item.key === activeSection)}
                />
              );
            }
            return (
              <SidebarNavItem
                key={entry.key}
                item={entry}
                active={activeSection === entry.key}
              />
            );
          })}
        </nav>

        {/* Footer - user info */}
        <div style={{ borderTop: '1px solid var(--outline)', padding: 10 }}>
          <div className="flex items-center gap-3" style={{ padding: '8px 10px', borderRadius: 12 }}>
            <div
              style={{
                width: 32,
                height: 32,
                flexShrink: 0,
                display: 'grid',
                placeItems: 'center',
                borderRadius: 10,
                background: 'var(--primary-container)',
                color: 'var(--on-container)',
                fontSize: 12,
                fontWeight: 700,
              }}
            >
              {user?.email?.[0]?.toUpperCase() ?? 'A'}
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <p style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {user?.email ?? 'Admin'}
              </p>
              <p style={{ fontSize: 10.5, color: 'var(--muted)' }}>Администратор</p>
            </div>
            <a
              href="/"
              style={{ flexShrink: 0, padding: 6, borderRadius: 9, color: 'var(--muted)' }}
              title="На сайт"
              aria-label="На сайт"
            >
              <ArrowUpRight size={15} />
            </a>
          </div>
        </div>
      </aside>
    </>
  );
}

export function AdminTopbar({
  onToggleMobile,
  activeSection,
}: {
  onToggleMobile?: () => void;
  activeSection?: AdminSection;
}) {
  const sectionLabels: Record<string, string> = {
    dashboard: 'Дашборд',
    ads: 'Объявления',
    categories: 'Категории',
    classification: 'Классификация',
    companies: 'Компании',
    'companies-mod': 'Модерация компаний',
    verification: 'Проверка компаний',
    complaints: 'Жалобы',
    reviews: 'Отзывы',
    stories: 'Шопсы',
    'seo-landings': 'SEO-страницы',
    users: 'Пользователи',
    telegram: 'Telegram',
    max: 'MAX',
    team: 'Команда и роли',
    payments: 'Платежные системы',
    'paid-services': 'Платные услуги',
    domains: 'Домена магазинов',
    settings: 'Настройки',
    templates: 'Шаблоны и скрипты',
    modules: 'Менеджер модулей',
    store: 'Магазин',
    'home-builder': 'Конструктор главной',
    stats: 'Статистика',
    health: 'Состояние системы',
    cron: 'Планировщик',
    support: 'Поддержка',
    parser: 'Парсер',
    regions: 'Регионы',
    'quick-replies': 'Быстрые ответы',
    promos: 'Промокоды',
    broadcasts: 'Рассылки',
  };

  return (
    <header
      className="sticky top-0 z-30 flex items-center gap-4 px-4 lg:px-7"
      style={{
        height: 64,
        borderBottom: '1px solid var(--outline)',
        background: 'color-mix(in srgb, var(--surface) 88%, transparent)',
        backdropFilter: 'blur(14px)',
      }}
    >
      <button
        type="button"
        onClick={onToggleMobile}
        className="lg:hidden"
        style={{
          padding: 7,
          borderRadius: 10,
          color: 'var(--muted)',
          background: 'var(--low)',
          border: '1px solid var(--outline)',
          cursor: 'pointer',
        }}
        aria-label="Открыть меню"
      >
        <MenuIcon size={20} />
      </button>

      <div className="flex items-center gap-2" style={{ minWidth: 0 }}>
        <h2
          style={{
            fontSize: 16,
            fontWeight: 700,
            color: 'var(--text)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {sectionLabels[activeSection ?? ''] ?? 'Админ-панель'}
        </h2>
      </div>

      <div className="flex-1" />

      <div className="flex items-center gap-2">
        <a
          href="/"
          className="flex items-center gap-2"
          style={{
            padding: '7px 12px',
            borderRadius: 11,
            border: '1px solid var(--outline)',
            background: 'var(--low)',
            color: 'var(--muted)',
            fontSize: 12.5,
            fontWeight: 600,
          }}
        >
          <span className="hidden sm:inline">На сайт</span>
          <ArrowUpRight size={14} />
        </a>
      </div>
    </header>
  );
}
