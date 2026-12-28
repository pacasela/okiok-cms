import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Eye,
  EyeOff,
  GripVertical,
  Save,
  Settings,
  SlidersHorizontal,
  Star,
  X,
} from 'lucide-react';
import { AppLayout } from '@/components/AppLayout';
import { ListingCard, ListingCardSkeleton } from '@/components/ListingCard';
import { ListingGrid } from '@/components/ListingGrid';
import { CategoryGrid, CategoryGridSkeleton } from '@/components/CategoryGrid';
import { CategorySlider } from '@/components/CategorySlider';
import { AutoRow } from '@/components/AutoRow';
import { useSEO } from '@/lib/seo';
import { navigate } from '@/lib/router';
import { useAuth } from '@/lib/auth';
import {
  fetchFeaturedListings,
  fetchShopPromoCompanies,
  getHomeConfig,
  saveHomeConfig,
} from '@/lib/api';
import type { HomeConfig, HomeModule } from '@/lib/api';
import type { Category, SiteSettings, Listing, Company } from '@/lib/types';
import { ShopStoreCard, ShopStoreCardSkeleton } from '@/components/ShopStoreCard';
import { useListings } from '@/hooks/useListings';
import { toast } from '@/components/Toast';
import { ModuleSlot } from '@/lib/okiokModules';

interface HomePageProps {
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (query: string, city: string) => void;
}

type HomeSort = 'new' | 'cheap' | 'expensive';

const DEFAULT_CONFIG: HomeConfig = {
  modules: [
    { id: 'hero', type: 'hero', enabled: true, order: 0, title: 'Баннер', settings: { heroTitle: 'Найдите всё, что нужно', heroSubtitle: 'Покупайте и продавайте на OkiOk', showCTA: true, ctaText: 'Разместить объявление', showPaidButton: true, paidButtonText: 'Платные услуги' } },
    { id: 'categories', type: 'categories', enabled: true, order: 1, title: 'Каталог', settings: { sectionTitle: 'Каталог', slider: false, maxItems: 12, showAllLink: true, allLinkText: 'Все категории', bordered: true } },
    { id: 'companies', type: 'companies', enabled: true, order: 2, title: 'Шопы', settings: { sectionTitle: 'Шопы', gradient: true } },
    { id: 'premium', type: 'premium', enabled: true, order: 3, title: 'Премиум-магазины', settings: { sectionTitle: 'Премиум-магазины', cardWidth: 200, showRating: true, showDescription: true } },
    { id: 'featured', type: 'featured', enabled: true, order: 4, title: 'VIP', settings: { sectionTitle: 'VIP-объявления', showAllLink: true, allLinkText: 'Смотреть все', cardWidth: 240, maxItems: 10 } },
    { id: 'listings', type: 'listings', enabled: true, order: 5, title: 'Новые объявления', settings: { sectionTitle: 'Новые объявления', showAllLink: true, allLinkText: 'Все объявления', showLoadMore: true, limit: 20 } },
  ],
  global: { sectionSpacing: 'mb-8 sm:mb-10', buttonStyle: 'primary', sectionRadius: 'rounded-3xl' },
};

function gS(m: HomeModule, k: string): string { return String(m.settings[k] ?? ''); }
function gB(m: HomeModule, k: string): boolean { return m.settings[k] !== false && m.settings[k] !== 'false'; }
/** Включено только явно (для опций, у которых дефолт — выключено). */
function isOn(m: HomeModule, k: string): boolean {
  const v = m.settings[k];
  return v === true || v === 'true';
}
function gN(m: HomeModule, k: string, fb: number): number { const v = m.settings[k]; return typeof v === 'number' ? v : Number(v) || fb; }

function InlineText({ value, onSave, editing, className }: { value: string; onSave: (v: string) => void; editing: boolean; className?: string }) {
  if (!editing) return <span className={className}>{value}</span>;
  return (
    <span
      contentEditable
      suppressContentEditableWarning
      className={`${className ?? ''} cursor-text rounded px-1 outline-none ring-1 ring-transparent transition hover:ring-[var(--primary-container)] focus:ring-[var(--primary)]`}
      onBlur={(e) => { const t = e.currentTarget.textContent ?? value; if (t !== value) onSave(t); }}
    >
      {value}
    </span>
  );
}

function SectionBar({ title, enabled, modIdx, total, editing, onUp, onDown, onToggle, onSettings }: {
  title: string; enabled: boolean; modIdx: number; total: number; editing: boolean;
  onUp: () => void; onDown: () => void; onToggle: () => void; onSettings: () => void;
}) {
  if (!editing) return null;
  return (
    <div
      className={`flex items-center gap-1.5 rounded-t-[14px] border-b border-[var(--outline)] bg-[var(--low)] px-3 py-1.5 text-xs ${!enabled ? 'opacity-50' : ''}`}
    >
      <GripVertical size={12} className="shrink-0 text-[var(--muted)]" />
      <span className="shrink-0 font-medium text-[var(--muted)]">{title}</span>
      <div className="ml-auto flex items-center gap-0.5">
        <button type="button" onClick={onUp} disabled={modIdx <= 0} className="rounded p-1 text-[var(--muted)] hover:bg-[var(--container)] hover:text-[var(--text)] disabled:opacity-25"><ArrowUp size={13} /></button>
        <button type="button" onClick={onDown} disabled={modIdx >= total - 1} className="rounded p-1 text-[var(--muted)] hover:bg-[var(--container)] hover:text-[var(--text)] disabled:opacity-25"><ArrowDown size={13} /></button>
        <button type="button" onClick={onToggle} className="rounded p-1 text-[var(--muted)] hover:bg-[var(--container)] hover:text-[var(--text)]">{enabled ? <Eye size={13} /> : <EyeOff size={13} />}</button>
        <button type="button" onClick={onSettings} className="rounded p-1 text-[var(--muted)] hover:bg-[var(--container)] hover:text-[var(--text)]"><Settings size={13} /></button>
      </div>
    </div>
  );
}

function SettingsPanel({ mod, onChange, onClose }: { mod: HomeModule; onChange: (id: string, k: string, v: string | number | boolean) => void; onClose: () => void }) {
  const fields: { k: string; l: string; t: 'text' | 'toggle' | 'number' }[] = (() => {
    switch (mod.type) {
      case 'hero': return [
        { k: 'heroTitle', l: 'Заголовок', t: 'text' }, { k: 'heroSubtitle', l: 'Подзаголовок', t: 'text' },
        { k: 'showCTA', l: 'CTA кнопка', t: 'toggle' }, { k: 'ctaText', l: 'Текст CTA', t: 'text' },
        { k: 'showPaidButton', l: 'Кнопка услуг', t: 'toggle' }, { k: 'paidButtonText', l: 'Текст кнопки', t: 'text' },
      ];
      case 'categories': return [
        { k: 'sectionTitle', l: 'Заголовок', t: 'text' },
        { k: 'slider', l: 'Слайдер вместо сетки', t: 'toggle' },
        { k: 'maxItems', l: 'Макс. элементов (сетка)', t: 'number' },
        { k: 'showAllLink', l: 'Ссылка Все', t: 'toggle' },
        { k: 'allLinkText', l: 'Текст ссылки', t: 'text' },
        { k: 'bordered', l: 'Рамка', t: 'toggle' },
      ];
      case 'stories':
      case 'companies': return [{ k: 'sectionTitle', l: 'Заголовок', t: 'text' }, { k: 'gradient', l: 'Градиент', t: 'toggle' }];
      case 'premium': return [
        { k: 'sectionTitle', l: 'Заголовок', t: 'text' }, { k: 'cardWidth', l: 'Ширина карточки (px)', t: 'number' },
        { k: 'showRating', l: 'Рейтинг', t: 'toggle' }, { k: 'showDescription', l: 'Описание', t: 'toggle' },
      ];
      case 'featured': return [
        { k: 'sectionTitle', l: 'Заголовок', t: 'text' }, { k: 'showAllLink', l: 'Ссылка Все', t: 'toggle' },
        { k: 'allLinkText', l: 'Текст ссылки', t: 'text' }, { k: 'cardWidth', l: 'Ширина карточки (px)', t: 'number' },
        { k: 'maxItems', l: 'Макс. элементов', t: 'number' },
      ];
      case 'listings': return [
        { k: 'sectionTitle', l: 'Заголовок', t: 'text' }, { k: 'showAllLink', l: 'Ссылка Все', t: 'toggle' },
        { k: 'allLinkText', l: 'Текст ссылки', t: 'text' }, { k: 'showLoadMore', l: 'Кнопка Еще', t: 'toggle' }, { k: 'limit', l: 'Лимит', t: 'number' },
      ];
      default: return [];
    }
  })();

  return (
    <div className="fixed right-0 top-0 z-[60] h-full w-72 overflow-y-auto border-l border-[var(--outline)] bg-[var(--surface)] p-4 shadow-[var(--shadow)] sm:w-80 sm:p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-base text-[var(--text)] sm:text-lg">{mod.title}</h3>
        <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--container)] hover:text-[var(--text)]"><X size={16} /></button>
      </div>
      <div className="space-y-3 sm:space-y-4">
        {fields.map((f) => {
          if (f.t === 'toggle') {
            const on = gB(mod, f.k);
            return (
              <label key={f.k} className="flex items-center justify-between gap-3">
                <span className="text-sm text-[var(--muted)]">{f.l}</span>
                <button type="button" onClick={() => onChange(mod.id, f.k, !on)} className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${on ? 'bg-[var(--primary)]' : 'bg-[var(--outline)]'}`}>
                  <span className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-[var(--surface)] shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
                </button>
              </label>
            );
          }
          return (
            <label key={f.k} className="block">
              <span className="mb-1 block text-sm text-[var(--muted)]">{f.l}</span>
              <input type={f.t} value={String(mod.settings[f.k] ?? '')}
                onChange={(e) => onChange(mod.id, f.k, f.t === 'number' ? Number(e.target.value) : e.target.value)}
                className="input" />
            </label>
          );
        })}
      </div>
    </div>
  );
}

export function HomePage({ settings, categories, onSearch }: HomePageProps) {
  const { isAdmin } = useAuth();

  const [featured, setFeatured] = useState<Listing[]>([]);
  const [shopStores, setShopStores] = useState<Company[]>([]);
  const [shopsLoading, setShopsLoading] = useState(true);
  const [featuredLoading, setFeaturedLoading] = useState(true);
  const [sort, setSort] = useState<HomeSort>('new');

  const { listings: fresh, loading: freshLoading, loadingMore, hasMore, loadMore } = useListings({
    limit: 20,
    orderBy: sort === 'new' ? 'created_at' : 'price',
    ascending: sort === 'cheap',
    // VIP не дублируем в обычной ленте: они уже в карусели выше.
    excludeFeatured: true,
  });

  const [editMode, setEditMode] = useState(false);
  const [homeConfig, setHomeConfig] = useState<HomeConfig>(DEFAULT_CONFIG);
  const [panelId, setPanelId] = useState<string | null>(null);

  useEffect(() => { let c = false; getHomeConfig().then((cfg) => { if (!c && cfg?.modules?.length) setHomeConfig(cfg); }).catch(() => {}); return () => { c = true; }; }, []);

  useEffect(() => { let c = false; fetchFeaturedListings(10).then((l) => { if (!c) setFeatured(l); }).catch(() => {}).finally(() => { if (!c) setFeaturedLoading(false); }); return () => { c = true; }; }, []);

  useEffect(() => {
    let c = false;
    fetchShopPromoCompanies(12)
      .then((items) => { if (!c) setShopStores(items); })
      .catch(() => {})
      .finally(() => { if (!c) setShopsLoading(false); });
    return () => { c = true; };
  }, []);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { if (entries[0].isIntersecting && hasMore && !loadingMore) loadMore(); }, { rootMargin: '400px' });
    io.observe(el); return () => io.disconnect();
  }, [hasMore, loadingMore, loadMore]);

  useSEO({
    title: `${settings?.site_name ?? 'OkiOk'} — ${settings?.hero_subtitle ?? 'найдите всё, что нужно'}`,
    description: settings?.hero_subtitle ?? 'Купля-продажа товаров, недвижимость, авто, услуги. Размещайте бесплатные объявления.',
  });

  function modById(id: string): HomeModule { return homeConfig.modules.find((m) => m.id === id) ?? DEFAULT_CONFIG.modules.find((m) => m.id === id)!; }
  const sorted = useMemo(() => [...homeConfig.modules].sort((a, b) => a.order - b.order), [homeConfig]);
  const modIdx = (id: string) => sorted.findIndex((m) => m.id === id);

  const setSetting = useCallback((id: string, k: string, v: string | number | boolean) => {
    setHomeConfig((p) => ({ ...p, modules: p.modules.map((m) => m.id === id ? { ...m, settings: { ...m.settings, [k]: v } } : m) }));
  }, []);
  const moveMod = useCallback((id: string, d: -1 | 1) => {
    setHomeConfig((p) => {
      const ms = [...p.modules].sort((a, b) => a.order - b.order);
      const i = ms.findIndex((m) => m.id === id); if (i < 0) return p;
      const t = i + d; if (t < 0 || t >= ms.length) return p;
      const tmp = ms[i].order; ms[i] = { ...ms[i], order: ms[t].order }; ms[t] = { ...ms[t], order: tmp };
      return { ...p, modules: ms };
    });
  }, []);
  const toggleMod = useCallback((id: string) => {
    setHomeConfig((p) => ({ ...p, modules: p.modules.map((m) => m.id === id ? { ...m, enabled: !m.enabled } : m) }));
  }, []);

  const doSave = useCallback(async () => { try { await saveHomeConfig(homeConfig); toast.success('Сохранено'); setEditMode(false); } catch { toast.error('Ошибка сохранения'); } }, [homeConfig]);
  const doCancel = useCallback(() => { setEditMode(false); setPanelId(null); getHomeConfig().then((c) => { if (c?.modules?.length) setHomeConfig(c); }).catch(() => {}); }, []);

  // Старый конфиг мог хранить модуль «stories» — продолжаем его читать,
  // но новые сохранения уже используют «companies».
  const shopsCfgId = homeConfig.modules.some((m) => m.id === 'companies') ? 'companies' : 'stories';
  const hm = modById('hero'), cm = modById('categories'), smod = modById(shopsCfgId), fm = modById('featured'), lm = modById('listings');
  const rootCats = useMemo(() => categories.filter((x) => !x.parent_id && x.is_active), [categories]);
  const topCats = useMemo(() => rootCats.slice(0, gN(cm, 'maxItems', 12)), [rootCats, cm]);
  // Порядок и ротацию (продвигаемых и обычных) задаёт сервер
  // (/api/services/shop-companies). Старые сохранённые заголовки
  // «Шопсы» / «Шопы (Магазины)» приводим к новому названию блока.
  const shops = shopStores;
  const storedShopsTitle = gS(smod, 'sectionTitle');
  const shopsTitle = !storedShopsTitle || storedShopsTitle === 'Шопсы' || storedShopsTitle === 'Шопы (Магазины)'
    ? 'Шопы'
    : storedShopsTitle;
  const vipLimit = gN(fm, 'maxItems', 10);

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch}>

      {isAdmin && !editMode && (
        <button
          type="button"
          onClick={() => setEditMode(true)}
          className="ok-admin-edit fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-full border border-[var(--outline)] bg-[var(--surface)] px-4 py-2.5 text-sm font-medium text-[var(--text)] shadow-[var(--shadow)] transition hover:border-[var(--primary)]"
        >
          <Settings size={16} /> Редактировать
        </button>
      )}

      {isAdmin && editMode && (
        <div className="fixed left-1/2 top-3 z-[70] flex -translate-x-1/2 items-center gap-2 rounded-[18px] border border-[var(--outline)] bg-[var(--surface)] px-4 py-2 shadow-[var(--shadow)]">
          <span className="text-xs font-medium text-[var(--muted)] sm:text-sm">Редактирование</span>
          <button type="button" onClick={doSave} className="btn btn-primary" style={{ height: 34, padding: '0 14px', fontSize: 12 }}><Save size={13} /> Сохранить</button>
          <button type="button" onClick={doCancel} className="btn btn-outline" style={{ height: 34, padding: '0 14px', fontSize: 12 }}><X size={13} /> Отмена</button>
        </div>
      )}

      {panelId && <SettingsPanel mod={modById(panelId)} onChange={setSetting} onClose={() => setPanelId(null)} />}

      {/* ═══ HERO ═══ */}
      {/* Ровно один h1 на странице: скрытый заголовок. Видимый заголовок hero
          ниже — h2 (стили общие), поэтому h1 остаётся, даже если hero скрыт
          модулем или конструктором. */}
      <h1 className="sr-only">
        {settings?.site_name ?? 'OkiOk'} — доска объявлений и магазины
      </h1>
      <ModuleSlot
        name="home.hero"
        props={{ config: hm, settings, editMode }}
        fallback={
          hm.enabled && (
            <section className={`ok-hero ${editMode ? 'ring-1 ring-dashed ring-[var(--primary)]/40' : ''}`} aria-labelledby="hero-title">
              <SectionBar title={hm.title} enabled={hm.enabled} modIdx={modIdx('hero')} total={sorted.length} editing={editMode} onUp={() => moveMod('hero', -1)} onDown={() => moveMod('hero', 1)} onToggle={() => toggleMod('hero')} onSettings={() => setPanelId('hero')} />
              <span className="ok-hero-circle" aria-hidden="true" />
              <div className="ok-hero-content">
                <h2 id="hero-title">
                  <InlineText value={gS(hm, 'heroTitle') || 'Найдите всё, что нужно'} onSave={(v) => setSetting('hero', 'heroTitle', v)} editing={editMode} />
                </h2>
                <p>
                  <InlineText value={gS(hm, 'heroSubtitle') || 'Покупайте и продавайте на OkiOk'} onSave={(v) => setSetting('hero', 'heroSubtitle', v)} editing={editMode} />
                </p>
              </div>
            </section>
          )
        }
      />

      {/* ═══ CATALOG ═══ */}
      {cm.enabled && (
        <section className={`ok-section ${editMode ? 'rounded-[14px] ring-1 ring-dashed ring-[var(--primary)]/40' : ''}`} aria-labelledby="catalog-title">
          <SectionBar title={cm.title} enabled={cm.enabled} modIdx={modIdx('categories')} total={sorted.length} editing={editMode} onUp={() => moveMod('categories', -1)} onDown={() => moveMod('categories', 1)} onToggle={() => toggleMod('categories')} onSettings={() => setPanelId('categories')} />
          <div className="ok-section-heading">
            <h2 id="catalog-title">
              <InlineText value={gS(cm, 'sectionTitle') || 'Каталог'} onSave={(v) => setSetting('categories', 'sectionTitle', v)} editing={editMode} />
            </h2>
            {gB(cm, 'showAllLink') && (
              <button type="button" className="ok-text-btn" onClick={() => navigate('/catalog')}>
                <InlineText value={gS(cm, 'allLinkText') || 'Все категории'} onSave={(v) => setSetting('categories', 'allLinkText', v)} editing={editMode} />
                <ArrowRight />
              </button>
            )}
          </div>
          {categories.length > 0 ? (
            // Слайдер по умолчанию: категорий много, сетка из 12 всё равно
            // не помещает их все. Админ может вернуть сетку в настройках модуля.
            isOn(cm, 'slider') ? (
              <CategorySlider categories={rootCats} />
            ) : (
              <CategoryGrid categories={topCats} />
            )
          ) : (
            <CategoryGridSkeleton />
          )}
        </section>
      )}

      {/* Рекламная площадка между каталогом и шопами: без кампаний слот не занимает места. */}
      <ModuleSlot name="home.afterCategories" />

      {/* ═══ ШОПЫ (МАГАЗИНЫ) — карусель с ротацией ═══ */}
      {smod.enabled && (shopsLoading || shops.length > 0) && (
        <section className={`ok-section ok-shops-section ${editMode ? 'rounded-[14px] ring-1 ring-dashed ring-[var(--primary)]/40' : ''}`} aria-labelledby="shops-title">
          <SectionBar title={smod.title} enabled={smod.enabled} modIdx={modIdx(shopsCfgId)} total={sorted.length} editing={editMode} onUp={() => moveMod(shopsCfgId, -1)} onDown={() => moveMod(shopsCfgId, 1)} onToggle={() => toggleMod(shopsCfgId)} onSettings={() => setPanelId(shopsCfgId)} />
          <div className="ok-section-heading">
            <h2 id="shops-title">
              <InlineText value={shopsTitle} onSave={(v) => setSetting(shopsCfgId, 'sectionTitle', v)} editing={editMode} />
            </h2>
            <button type="button" className="ok-text-btn" onClick={() => navigate('/stores')}>
              Все магазины <ArrowRight />
            </button>
          </div>
          {(() => {
            // Всегда горизонтальная карусель: при 1–2 магазинах раньше
            // включался режим «pair/single» на всю ширину, и карточки были
            // огромными. Теперь как у VIP-объявлений.
            const layout = 'carousel';
            const skeletonCount = 3;
            const content = shopsLoading
              ? Array.from({ length: skeletonCount }).map((_, i) => <ShopStoreCardSkeleton key={i} layout="carousel" />)
              : shops.map((company) => <ShopStoreCard key={company.id} company={company} layout={layout} />);

            if (layout === 'carousel') {
              return (
                <AutoRow className="ok-shop-showcase-strip" label="Шопы" intervalMs={4200} showIndicators>
                  {content}
                </AutoRow>
              );
            }

            return (
              <div className={`ok-shop-showcase-strip ok-shop-showcase-strip--${layout}`} role="group" aria-label="Шопы">
                {content}
              </div>
            );
          })()}
        </section>
      )}

      {/* ═══ VIP ═══ */}
      {fm.enabled && (featuredLoading || featured.length > 0) && (
        <section className={`ok-section ${editMode ? 'rounded-[14px] ring-1 ring-dashed ring-[var(--primary)]/40' : ''}`} aria-labelledby="vip-title">
          <SectionBar title={fm.title} enabled={fm.enabled} modIdx={modIdx('featured')} total={sorted.length} editing={editMode} onUp={() => moveMod('featured', -1)} onDown={() => moveMod('featured', 1)} onToggle={() => toggleMod('featured')} onSettings={() => setPanelId('featured')} />
          <div className="ok-section-heading">
            <h2 id="vip-title">
              <span className="ok-heading-icon"><Star style={{ fill: 'currentColor' }} /></span>
              <InlineText value={gS(fm, 'sectionTitle') || 'VIP-объявления'} onSave={(v) => setSetting('featured', 'sectionTitle', v)} editing={editMode} />
            </h2>
            {gB(fm, 'showAllLink') && (
              <button type="button" className="ok-text-btn" onClick={() => navigate('/search?featured=true')}>
                <InlineText value={gS(fm, 'allLinkText') || 'Смотреть все'} onSave={(v) => setSetting('featured', 'allLinkText', v)} editing={editMode} />
                <ArrowRight />
              </button>
            )}
          </div>
          <AutoRow className="ok-vip-row" label="VIP-объявления" intervalMs={5200} showIndicators>
            {featuredLoading
              ? Array.from({ length: 4 }).map((_, i) => <ListingCardSkeleton key={i} />)
              : featured.slice(0, vipLimit).map((l) => <ListingCard key={l.id} listing={l} />)}
          </AutoRow>
        </section>
      )}

      {/* ═══ NEW LISTINGS ═══ */}
      {lm.enabled && (
        <section className={`ok-section ${editMode ? 'rounded-[14px] ring-1 ring-dashed ring-[var(--primary)]/40' : ''}`} aria-labelledby="listings-title">
          <SectionBar title={lm.title} enabled={lm.enabled} modIdx={modIdx('listings')} total={sorted.length} editing={editMode} onUp={() => moveMod('listings', -1)} onDown={() => moveMod('listings', 1)} onToggle={() => toggleMod('listings')} onSettings={() => setPanelId('listings')} />
          <div className="ok-section-heading">
            <h2 id="listings-title">
              <InlineText value={gS(lm, 'sectionTitle') || 'Новые объявления'} onSave={(v) => setSetting('listings', 'sectionTitle', v)} editing={editMode} />
            </h2>
            <div className="ok-listing-controls">
              <button type="button" className="ok-chip selected" onClick={() => navigate('/search')}>
                <InlineText value={gS(lm, 'allLinkText') || 'Все'} onSave={(v) => setSetting('listings', 'allLinkText', v)} editing={editMode} />
              </button>
              <button type="button" className="ok-icon-btn ok-desktop-filter" aria-label="Фильтры" onClick={() => navigate('/search?filters=1')}>
                <SlidersHorizontal />
              </button>
              <label className="ok-sort-label">
                <span className="sr-only">Сортировка</span>
                <select value={sort} onChange={(e) => setSort(e.target.value as HomeSort)}>
                  <option value="new">Сначала новые</option>
                  <option value="cheap">Сначала дешевле</option>
                  <option value="expensive">Сначала дороже</option>
                </select>
              </label>
            </div>
          </div>

          <ListingGrid
            listings={fresh}
            loading={freshLoading}
            loadingMore={loadingMore}
            hasMore={hasMore}
            onLoadMore={loadMore}
            empty={(
              <div className="ok-empty-state">
                <SearchPlaceholder />
                <h3>Пока ничего не нашлось</h3>
                <p>Попробуйте другой запрос или измените фильтры.</p>
                <button type="button" className="btn btn-primary" onClick={() => navigate('/search')}>Показать все объявления</button>
              </div>
            )}
          />

          {gB(lm, 'showLoadMore') && hasMore && (
            <div ref={sentinelRef} className="mt-8 flex justify-center">
              <button type="button" onClick={loadMore} disabled={loadingMore} className="btn btn-outline">
                {loadingMore ? 'Загрузка...' : 'Показать ещё'}
              </button>
            </div>
          )}
        </section>
      )}
    </AppLayout>
  );
}

function SearchPlaceholder() {
  return (
    <svg viewBox="0 0 24 24" width="42" height="42" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}
