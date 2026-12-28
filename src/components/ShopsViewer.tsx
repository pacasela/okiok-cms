import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  BadgeCheck,
  ChevronUp,
  Eye,
  Loader2,
  ShoppingBag,
  SlidersHorizontal,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import {
  toggleStoryLike,
  subscribeCompany,
  unsubscribeCompany,
  subscribeUser,
  unsubscribeUser,
  startProductConversation,
  incrementStoryViews,
  incrementUserStoryViews,
} from '@/lib/api';
import { navigate } from '@/lib/router';
import { cn, formatCount, formatPrice, getErrorMessage } from '@/lib/utils';
import { toast } from '@/components/Toast';
import type { ShopFeedItem } from '@/lib/types';
import type { ShopsFeedTab } from '@/lib/api';
import { ShopSlide } from '@/components/shops/ShopSlide';
import { ShopsRail } from '@/components/shops/ShopsRail';
import { ShopCommentsSheet } from '@/components/shops/ShopCommentsSheet';
import { ShopProductSheet } from '@/components/shops/ShopProductSheet';
import { ShopFiltersSheet } from '@/components/shops/ShopFiltersSheet';

const SOUND_KEY = 'okiok_shops_sound';
const HINT_KEY = 'okiok_shops_hint_seen';

type Sheet = 'comments' | 'product' | 'filters' | null;

interface ShopsViewerProps {
  items: ShopFeedItem[];
  activeTab: ShopsFeedTab;
  onTabChange: (tab: ShopsFeedTab) => void;
  onUpdate: (items: ShopFeedItem[]) => void;
  startId?: string | null;
  onBack: () => void;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  error: boolean;
  onLoadMore: () => void;
  onReload: () => void;
  ensureItem: (id: string) => Promise<boolean>;
  /** Фильтры ленты. */
  city: string;
  setCity: (city: string) => void;
  categoryId: string;
  setCategoryId: (id: string) => void;
  applyFilters: () => void;
  resetFilters: () => void;
}

/**
 * Полноэкранная лента шопсов в стиле TikTok / YouTube Shorts / VK Клипов:
 * вертикальный снап-скролл, автоплей активного видео, рейл действий справа,
 * шторка комментариев, карточка товара из видео и бесконечная догрузка.
 */
export function ShopsViewer({
  items,
  activeTab,
  onTabChange,
  onUpdate,
  startId,
  onBack,
  loading,
  loadingMore,
  hasMore,
  error,
  onLoadMore,
  onReload,
  ensureItem,
  city,
  setCity,
  categoryId,
  setCategoryId,
  applyFilters,
  resetFilters,
}: ShopsViewerProps) {
  const { user } = useAuth();
  const containerRef = useRef<HTMLDivElement>(null);
  const phoneRef = useRef<HTMLDivElement>(null);
  const captionRef = useRef<HTMLDivElement>(null);
  const videoRefs = useRef(new Map<string, HTMLVideoElement>());

  const [active, setActive] = useState(0);
  // Реальные размеры «телефона» и подписи: рейл привязывается к подписи и
  // масштабируется, если не влезает по высоте (короткие окна десктопа).
  const [phoneH, setPhoneH] = useState(0);
  const [captionH, setCaptionH] = useState(0);
  const [muted, setMuted] = useState(() => {
    try {
      return localStorage.getItem(SOUND_KEY) !== '1';
    } catch {
      return true;
    }
  });
  const [playing, setPlaying] = useState(true);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [showHint, setShowHint] = useState(false);

  const activeItem = items[active];

  // Меряем «телефон» и нижнюю подпись; ResizeObserver ловит смену слайда,
  // раскрытие длинного текста и карточку товара.
  useEffect(() => {
    const el = phoneRef.current;
    if (!el) return;
    const update = () => setPhoneH(el.clientHeight);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = captionRef.current;
    if (!el) return;
    const update = () => setCaptionH(el.offsetHeight);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeItem?.id]);

  // Блокируем прокрутку страницы под лентой.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const scrollTo = useCallback((idx: number, behavior: ScrollBehavior = 'smooth') => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTo({ top: idx * el.clientHeight, behavior });
  }, []);

  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el || el.clientHeight === 0) return;
    const idx = Math.round(el.scrollTop / el.clientHeight);
    setActive((prev) => (prev === idx ? prev : idx));
  }, []);

  // Автовоспроизведение активного слайда, остальные — на паузу.
  useEffect(() => {
    const current = items[active];
    if (!current) return;
    let cancelled = false;
    videoRefs.current.forEach((v, id) => {
      if (id !== current.id) {
        v.pause();
        v.currentTime = 0;
        return;
      }
      if (!playing) {
        v.pause();
        return;
      }
      const attempt = v.play();
      if (attempt && typeof attempt.catch === 'function') {
        attempt.catch(() => {
          if (cancelled) return;
          // Браузер запретил звук — уходим в беззвучный автоплей.
          if (!v.muted) {
            setMuted(true);
          } else {
            window.setTimeout(() => {
              if (!cancelled) v.play().catch(() => {});
            }, 150);
          }
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [active, playing, muted, items]);

  // При смене слайда закрываем шторки: они принадлежат конкретному шопсу.
  useEffect(() => {
    setSheet(null);
  }, [active]);

  // Догрузка, когда пользователь подошёл к концу ленты.
  useEffect(() => {
    if (loading || !hasMore || loadingMore) return;
    if (items.length > 0 && active >= items.length - 3) onLoadMore();
  }, [active, items.length, hasMore, loadingMore, loading, onLoadMore]);

  // Лента стала короче (сменили фильтр) — держим индекс в пределах.
  useEffect(() => {
    if (items.length === 0) {
      setActive(0);
      return;
    }
    if (active > items.length - 1) {
      const next = items.length - 1;
      setActive(next);
      requestAnimationFrame(() => scrollTo(next, 'auto'));
    }
  }, [items.length, active, scrollTo]);

  // Deep-link /shops?story=<id>: догружаем страницы, пока не найдём нужный.
  useEffect(() => {
    if (!startId || loading) return;
    if (items.some((i) => i.id === startId)) return;
    void ensureItem(startId);
  }, [startId, items, loading, ensureItem]);

  const resolvedStart = useRef(false);
  useEffect(() => {
    if (!startId || resolvedStart.current || items.length === 0) return;
    const idx = items.findIndex((i) => i.id === startId);
    if (idx < 0) return;
    resolvedStart.current = true;
    setActive(idx);
    requestAnimationFrame(() => scrollTo(idx, 'auto'));
  }, [startId, items, scrollTo]);

  // Переключение вкладки — возвращаемся к началу ленты.
  const firstTabRender = useRef(true);
  useEffect(() => {
    if (firstTabRender.current) {
      firstTabRender.current = false;
      return;
    }
    setActive(0);
    setSheet(null);
    setPlaying(true);
    const el = containerRef.current;
    if (el) el.scrollTo({ top: 0 });
  }, [activeTab]);

  // Просмотры: считаем один раз на шопс за сессию, спустя секунду показа.
  const viewed = useRef(new Set<string>());
  useEffect(() => {
    if (!activeItem) return;
    const id = activeItem.id;
    const kind = activeItem.kind;
    const timer = window.setTimeout(() => {
      if (viewed.current.has(id)) return;
      viewed.current.add(id);
      // Оба эндпоинта /views теперь принимают и анонимов (optionalAuth), а
      // авторизованным пишут уникальный просмотр в story_views.
      const request = kind === 'company' ? incrementStoryViews(id) : incrementUserStoryViews(id);
      request.catch(() => {});
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [activeItem]);

  // Подсказка про свайп — один раз за сессию.
  useEffect(() => {
    if (items.length < 2) return;
    let seen = false;
    try {
      seen = sessionStorage.getItem(HINT_KEY) === '1';
    } catch {
      seen = false;
    }
    if (seen) return;
    setShowHint(true);
    const timer = window.setTimeout(() => {
      setShowHint(false);
      try {
        sessionStorage.setItem(HINT_KEY, '1');
      } catch {
        /* приватный режим */
      }
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [items.length]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    // muted у <video> нельзя надёжно переключать только через React-проп:
    // на мобильных браузерах он остаётся прежним. Меняем свойство напрямую
    // в обработчике жеста (иначе браузер не разрешит звук).
    const current = items[active];
    const video = current ? videoRefs.current.get(current.id) : null;
    if (video) {
      video.muted = next;
      if (!next) {
        video.volume = 1;
        video.play().catch(() => {
          // Браузер всё равно запретил звук — возвращаем беззвучный режим.
          video.muted = true;
          setMuted(true);
        });
      }
    }
    setMuted(next);
    try {
      localStorage.setItem(SOUND_KEY, next ? '0' : '1');
    } catch {
      /* приватный режим */
    }
  }, [active, items, muted]);

  const patchItem = useCallback(
    (id: string, patch: Partial<ShopFeedItem>) => {
      onUpdate(items.map((i) => (i.id === id ? { ...i, ...patch } : i)));
    },
    [items, onUpdate]
  );

  const handleLike = useCallback(async () => {
    if (!user) {
      toast.error('Войдите, чтобы оценивать шопсы');
      return;
    }
    if (!activeItem) return;
    const wasLiked = activeItem.likes.liked;
    const prevCount = activeItem.likes.count;
    patchItem(activeItem.id, {
      likes: { count: Math.max(0, prevCount + (wasLiked ? -1 : 1)), liked: !wasLiked },
    });
    try {
      const type = activeItem.kind === 'user' ? 'user' : 'company';
      const res = await toggleStoryLike(type, activeItem.id);
      patchItem(activeItem.id, {
        likes: { count: Math.max(0, prevCount + (res.liked ? 1 : -1)), liked: res.liked },
      });
    } catch {
      patchItem(activeItem.id, { likes: { count: prevCount, liked: wasLiked } });
    }
  }, [user, activeItem, patchItem]);

  const handleDoubleTapLike = useCallback(() => {
    if (!activeItem) return;
    if (!user) {
      toast.error('Войдите, чтобы оценивать шопсы');
      return;
    }
    if (!activeItem.likes.liked) void handleLike();
  }, [activeItem, user, handleLike]);

  const handleFollow = useCallback(async () => {
    if (!activeItem || activeItem.subscribed === null) return;
    if (!user) {
      toast.error('Войдите, чтобы подписываться');
      return;
    }
    const next = !activeItem.subscribed;
    patchItem(activeItem.id, { subscribed: next });
    try {
      if (activeItem.kind === 'company') {
        if (next) await subscribeCompany(activeItem.owner.id);
        else await unsubscribeCompany(activeItem.owner.id);
      } else if (next) {
        await subscribeUser(activeItem.owner.id);
      } else {
        await unsubscribeUser(activeItem.owner.id);
      }
    } catch {
      patchItem(activeItem.id, { subscribed: !next });
    }
  }, [user, activeItem, patchItem]);

  const handleShare = useCallback(async () => {
    if (!activeItem) return;
    const url = `${window.location.origin}/shops?story=${activeItem.id}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: activeItem.caption || 'Шопс', url });
        return;
      }
      await navigator.clipboard.writeText(url);
      toast.success('Ссылка скопирована');
    } catch {
      /* пользователь отменил системный шаринг */
    }
  }, [activeItem]);

  const handleMessageSeller = useCallback(async () => {
    if (!activeItem?.product) return;
    if (activeItem.owner.user_id === user?.id) return;
    try {
      const convId = await startProductConversation(activeItem.product.id, activeItem.owner.user_id);
      navigate(`/messages/${convId}`);
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось открыть чат'));
    }
  }, [activeItem, user]);

  const openAuthor = useCallback(() => {
    if (!activeItem) return;
    if (activeItem.kind === 'company' && activeItem.owner.slug) {
      navigate(`/company/${activeItem.owner.slug}`);
    } else if (activeItem.kind === 'user') {
      navigate(`/store/${activeItem.owner.user_id}`);
    }
  }, [activeItem]);

  // Клавиатура: пробел — пауза, стрелки — навигация, M — звук, Esc — назад.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      const typing =
        !!t &&
        (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (typing) return;
      if (e.key === 'Escape') {
        if (sheet) setSheet(null);
        else onBack();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        scrollTo(Math.min(active + 1, items.length - 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        scrollTo(Math.max(active - 1, 0));
      } else if (e.key === ' ') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === 'm' || e.key === 'M' || e.key === 'ь') {
        toggleMute();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, items.length, onBack, scrollTo, sheet, toggleMute]);

  const isOwn = !!activeItem && activeItem.owner.user_id === user?.id;
  const canMessage = !!activeItem?.product && !isOwn && !activeItem?.is_out_of_stock;
  const captionLong = (activeItem?.caption?.length ?? 0) > 90;
  const [captionOpen, setCaptionOpen] = useState(false);
  useEffect(() => setCaptionOpen(false), [active]);

  const filtersActive = Boolean(city || categoryId);

  const empty = useMemo(() => !loading && !error && items.length === 0, [loading, error, items.length]);

  return (
    <div className="ok-shops-viewer fixed inset-0 z-[100] flex flex-col bg-black">
      {/* Мягкое свечение на десктопе — чтобы «телефон» не висел в пустоте. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 hidden md:block">
        <div className="absolute left-1/2 top-1/2 h-[70vh] w-[70vh] -translate-x-1/2 -translate-y-1/2 rounded-full bg-gold-400/10 blur-[130px]" />
        <div className="absolute bottom-0 right-0 h-[40vh] w-[40vh] rounded-full bg-coral-400/10 blur-[120px]" />
      </div>

      <div className="relative z-10 flex h-full w-full items-center justify-center md:px-6 md:py-6">
        <div
          ref={phoneRef}
          className="relative h-full w-full overflow-hidden bg-black md:h-[calc(100dvh-3rem)] md:w-auto md:aspect-[9/16] md:rounded-[28px] md:shadow-[0_30px_90px_-25px_rgba(0,0,0,0.9)] md:ring-1 md:ring-white/10"
        >
          {/* Лента */}
          <div
            ref={containerRef}
            onScroll={handleScroll}
            className="h-full w-full snap-y snap-mandatory overflow-y-auto overscroll-contain"
            style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' } as React.CSSProperties}
          >
            {items.map((story, idx) => (
              <ShopSlide
                key={story.id}
                item={story}
                active={idx === active}
                muted={muted}
                playing={playing}
                onTogglePlay={() => setPlaying((p) => !p)}
                onDoubleTapLike={handleDoubleTapLike}
                onUnmute={() => setMuted(false)}
                videoRefs={videoRefs}
              />
            ))}
          </div>

          {/* Верхняя панель: назад, вкладки, фильтры */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-start justify-between p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
            <button
              type="button"
              onClick={onBack}
              aria-label="Назад"
              className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full bg-black/40 text-cream-50 backdrop-blur-md transition-colors hover:bg-black/60"
            >
              <ArrowLeft size={22} />
            </button>

            <div className="pointer-events-auto absolute left-1/2 top-[max(0.75rem,env(safe-area-inset-top))] flex h-10 -translate-x-1/2 items-center gap-5">
              {([
                { key: 'foryou', label: 'Для вас' },
                { key: 'following', label: 'Подписки' },
              ] as const).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => onTabChange(t.key)}
                  className={cn(
                    'font-display text-[15px] transition-colors drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]',
                    activeTab === t.key ? 'text-cream-50' : 'text-cream-100/65 hover:text-cream-50'
                  )}
                >
                  {t.label}
                  {activeTab === t.key && (
                    <span className="mx-auto mt-1 block h-0.5 w-6 rounded-full bg-gold-400" />
                  )}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setSheet((s) => (s === 'filters' ? null : 'filters'))}
              aria-label="Фильтры"
              className={cn(
                'pointer-events-auto relative flex h-10 w-10 items-center justify-center rounded-full backdrop-blur-md transition-colors',
                sheet === 'filters' || filtersActive
                  ? 'bg-gold-400 text-ink-950'
                  : 'bg-black/40 text-cream-50 hover:bg-black/60'
              )}
            >
              <SlidersHorizontal size={20} />
              {filtersActive && (
                <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border border-ink-950 bg-cream-50" />
              )}
            </button>
          </div>

          {/* Состояния ленты */}
          {loading && items.length === 0 && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-ink-950">
              <Loader2 size={28} className="animate-spin text-gold-400" />
              <p className="text-sm text-cream-100/60">Загружаем шопсы…</p>
            </div>
          )}

          {error && items.length === 0 && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-ink-950 px-8 text-center">
              <p className="text-sm text-cream-100/70">Не удалось загрузить ленту</p>
              <button type="button" onClick={onReload} className="btn-primary">
                Повторить
              </button>
            </div>
          )}

          {empty && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-ink-950 px-8 text-center">
              <ShoppingBag size={30} className="text-cream-100/30" />
              <p className="text-sm text-cream-100/70">
                {activeTab === 'following'
                  ? user
                    ? 'В подписках пока нет шопсов'
                    : 'Войдите, чтобы видеть шопсы магазинов, на которые вы подписаны'
                  : 'Пока нет активных шопсов'}
              </p>
              <button type="button" onClick={onBack} className="mt-1 rounded-full bg-white/10 px-5 py-2 text-sm font-semibold text-cream-50 hover:bg-white/15">
                Закрыть
              </button>
            </div>
          )}

          {/* Правая панель действий */}
          {activeItem && !sheet && !empty && (
            <ShopsRail
              item={activeItem}
              muted={muted}
              isOwn={isOwn}
              onLike={handleLike}
              onComments={() => setSheet('comments')}
              onShare={handleShare}
              onProduct={() => setSheet('product')}
              onMessage={handleMessageSeller}
              onMute={toggleMute}
              onFollow={handleFollow}
              onOpenAuthor={openAuthor}
              bottomOffset={captionH + 16}
              maxHeight={phoneH ? Math.max(0, phoneH - 72 - captionH - 16) : undefined}
            />
          )}

          {/* Автор, подпись и карточка товара */}
          {activeItem && !empty && (
            <div
              ref={captionRef}
              className="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pr-20"
            >
              <div className="pointer-events-auto flex items-center gap-2">
                <button
                  type="button"
                  onClick={openAuthor}
                  className="flex min-w-0 items-center gap-1.5 text-left"
                >
                  <span className="truncate font-display text-[15px] font-semibold text-cream-50 drop-shadow-[0_1px_4px_rgba(0,0,0,0.7)]">
                    {activeItem.owner.name}
                  </span>
                  {activeItem.kind === 'company' && (
                    <BadgeCheck size={14} className="shrink-0 text-gold-300" />
                  )}
                </button>
                {activeItem.subscribed !== null && !isOwn && (
                  <button
                    type="button"
                    onClick={handleFollow}
                    className={cn(
                      'shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors',
                      activeItem.subscribed
                        ? 'bg-white/12 text-cream-100/80'
                        : 'bg-cream-50 text-ink-950 hover:bg-white'
                    )}
                  >
                    {activeItem.subscribed ? 'Вы подписаны' : 'Подписаться'}
                  </button>
                )}
              </div>

              {activeItem.caption && (
                <div className="mt-1.5">
                  <p
                    className={cn(
                      'whitespace-pre-line break-words text-[13px] leading-snug text-cream-100/90 drop-shadow-[0_1px_4px_rgba(0,0,0,0.6)]',
                      !captionOpen && 'line-clamp-2'
                    )}
                  >
                    {activeItem.caption}
                  </p>
                  {captionLong && (
                    <button
                      type="button"
                      onClick={() => setCaptionOpen((v) => !v)}
                      className="mt-0.5 text-[11px] font-semibold text-cream-100/60 hover:text-cream-50"
                    >
                      {captionOpen ? 'свернуть' : 'ещё'}
                    </button>
                  )}
                </div>
              )}

              <div className="mt-1 flex items-center gap-3 text-[11px] text-cream-100/55">
                <span className="flex items-center gap-1">
                  <Eye size={12} /> {formatCount(activeItem.views)}
                </span>
                {activeItem.product && (
                  <span className="flex items-center gap-1">
                    <ShoppingBag size={12} /> товар в видео
                  </span>
                )}
              </div>

              {activeItem.product && (
                <button
                  type="button"
                  onClick={() => setSheet('product')}
                  className="pointer-events-auto mt-2 flex w-full max-w-[300px] items-center gap-2.5 rounded-2xl border border-white/15 bg-black/55 p-2 pr-3 text-left backdrop-blur-md transition-colors hover:bg-black/70"
                >
                  <span className="h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-white/5">
                    {activeItem.product.image ? (
                      <img src={activeItem.product.image} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-cream-100/30">
                        <ShoppingBag size={17} />
                      </span>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] text-cream-100/75">
                      {activeItem.product.title}
                    </span>
                    {activeItem.is_out_of_stock ? (
                      <span className="block text-[13px] font-semibold text-cream-100/60">Нет в наличии</span>
                    ) : (
                      <span className="block text-[14px] font-bold text-gold-300">
                        {formatPrice(activeItem.product.price)}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 rounded-full bg-gold-400 px-3 py-1.5 text-[11px] font-semibold text-ink-950">
                    Товар
                  </span>
                </button>
              )}
            </div>
          )}

          {/* Догрузка */}
          {loadingMore && (
            <div className="pointer-events-none absolute bottom-24 left-1/2 z-20 -translate-x-1/2">
              <span className="flex items-center gap-1.5 rounded-full bg-black/50 px-3 py-1 text-[11px] text-cream-100/70 backdrop-blur">
                <Loader2 size={12} className="animate-spin" /> ещё шопсы
              </span>
            </div>
          )}

          {/* Подсказка про свайп */}
          <AnimatePresence>
            {showHint && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.35 }}
                className="pointer-events-none absolute inset-x-0 top-[22%] z-30 flex flex-col items-center gap-1"
              >
                <ChevronUp size={22} className="animate-bounce text-cream-50/80" />
                <span className="rounded-full bg-black/55 px-3 py-1 text-[11px] text-cream-50/90 backdrop-blur">
                  Листайте вверх — следующий шопс
                </span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Шторки внутри «телефона» */}
          <AnimatePresence>
            {sheet && (
              <motion.button
                key="backdrop"
                type="button"
                aria-label="Закрыть"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setSheet(null)}
                className="absolute inset-0 z-40 cursor-default bg-black/45"
              />
            )}
            {sheet === 'comments' && activeItem && (
              <ShopCommentsSheet
                key={`comments-${activeItem.id}`}
                item={activeItem}
                onClose={() => setSheet(null)}
                onCountChange={(count) => patchItem(activeItem.id, { replies_count: count })}
              />
            )}
            {sheet === 'product' && activeItem && (
              <ShopProductSheet
                key={`product-${activeItem.id}`}
                item={activeItem}
                canMessage={canMessage}
                onMessage={handleMessageSeller}
                onClose={() => setSheet(null)}
              />
            )}
            {sheet === 'filters' && (
              <ShopFiltersSheet
                key="filters"
                city={city}
                setCity={setCity}
                categoryId={categoryId}
                setCategoryId={setCategoryId}
                applyFilters={() => {
                  applyFilters();
                  setActive(0);
                  const el = containerRef.current;
                  if (el) el.scrollTo({ top: 0 });
                }}
                resetFilters={resetFilters}
                onClose={() => setSheet(null)}
              />
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
