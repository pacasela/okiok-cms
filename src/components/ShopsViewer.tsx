
import { getErrorMessage } from '@/lib/utils';
import { useEffect, useRef, useState, useCallback } from 'react';
import {
  X, Heart, MessageCircle, Share2, Volume2, VolumeX,
  Send, ShoppingBag, BadgeCheck, ChevronUp, ChevronDown, Play, Eye,
  MessageSquare, ArrowLeft, SlidersHorizontal, MapPin, Tag,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuth } from '@/lib/auth';
import {
  toggleStoryLike, getStoryReplies, sendStoryReply,
  subscribeCompany, unsubscribeCompany, startProductConversation,
  fetchCategories, fetchGeography, flattenCities,
} from '@/lib/api';
import { navigate } from '@/lib/router';
import { cn, formatPrice } from '@/lib/utils';
import { toast } from '@/components/Toast';
import { ReportButton } from '@/components/ReportButton';
import type { ShopFeedItem, Category } from '@/lib/types';
import type { ShopsFeedTab } from '@/lib/api';
import { TOUCH_TARGET } from '@/constants';

interface ShopsViewerProps {
  items: ShopFeedItem[];
  activeTab: ShopsFeedTab;
  onTabChange: (tab: ShopsFeedTab) => void;
  onUpdate: (items: ShopFeedItem[]) => void;
  startId?: string | null;
  onBack: () => void;
  /** Фильтры ленты. */
  city: string;
  setCity: (city: string) => void;
  categoryId: string;
  setCategoryId: (id: string) => void;
  applyFilters: () => void;
  resetFilters: () => void;
}

interface Reply {
  id: string;
  user_name?: string;
  avatar?: string;
  message: string;
}

/**
 * Лента шопсов — вертикальный просмотр в духе референса eClassify:
 * видео по центру на тёмном фоне, сверху «Для вас | Подписки», справа
 * рейл действий (лайк, чат, поделиться, звук), слева внизу автор с кнопкой
 * «Подписаться», под видео — карточка товара.
 */
export function ShopsViewer({
  items,
  activeTab,
  onTabChange,
  onUpdate,
  startId,
  onBack,
  city,
  setCity,
  categoryId,
  setCategoryId,
  applyFilters,
  resetFilters,
}: ShopsViewerProps) {
  const { user } = useAuth();
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRefs = useRef(new Map<string, HTMLVideoElement>());

  const [active, setActive] = useState(() => {
    const idx = items.findIndex((i) => i.id === startId);
    return idx >= 0 ? idx : 0;
  });
  const [muted, setMuted] = useState(true);
  const [playing, setPlaying] = useState(true);
  const [showComments, setShowComments] = useState(false);
  const [replies, setReplies] = useState<Reply[]>([]);
  const [replyText, setReplyText] = useState('');
  const [loadingReplies, setLoadingReplies] = useState(false);
  const [sending, setSending] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [cities, setCities] = useState<{ id: string; name: string }[]>([]);

  // Справочники для фильтров — грузим один раз при открытии панели.
  useEffect(() => {
    if (!showFilters) return;
    fetchCategories().then(setCategories).catch(() => {});
    fetchGeography()
      .then((regions) => setCities(flattenCities(regions)))
      .catch(() => {});
  }, [showFilters]);

  const item = items[active];
  const isVideo = item?.media_type === 'video';

  // Скролл → активный слайд. Снап сам держит позицию, здесь только индекс.
  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el || el.clientHeight === 0) return;
    const idx = Math.round(el.scrollTop / el.clientHeight);
    if (idx !== active) setActive(idx);
  }, [active]);

  const scrollTo = useCallback((idx: number) => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTo({ top: idx * el.clientHeight, behavior: 'smooth' });
  }, []);

  // Автовоспроизведение видео активного слайда, остальные на паузе.
  useEffect(() => {
    if (!item) return;
    const activeId = item.id;
    let cancelled = false;
    videoRefs.current.forEach((v, id) => {
      if (id === activeId) {
        v.muted = muted;
        if (playing) {
          // Retry может выстрелить уже после смены слайда — гасим его,
          // иначе неактивный ролик снова запускался бы поверх текущего.
          v.play().catch(() => {
            setTimeout(() => { if (!cancelled) v.play().catch(() => {}); }, 120);
          });
        } else {
          v.pause();
        }
      } else {
        v.pause();
        v.currentTime = 0;
      }
    });
    return () => { cancelled = true; };
  }, [active, muted, playing, item]);

  // При смене слайда закрываем ответы и чистим черновик: панель ответов
  // принадлежит конкретному шопсу и не должна показывать чужие комментарии.
  useEffect(() => {
    setShowComments(false);
    setReplies([]);
    setReplyText('');
  }, [active]);

  // Deep-link /#/shops?story=<id>: после асинхронной загрузки ленты
  // прокручиваем к нужному шопсу один раз (иначе active оставался 0).
  const resolvedStart = useRef(false);
  useEffect(() => {
    if (resolvedStart.current || !startId || items.length === 0) return;
    const idx = items.findIndex((i) => i.id === startId);
    if (idx >= 0) {
      resolvedStart.current = true;
      setActive(idx);
      requestAnimationFrame(() => scrollTo(idx));
    }
  }, [startId, items, scrollTo]);

  useEffect(() => {
    setShowComments(false);
    setReplyText('');
    setMuted(true);
    setPlaying(true);
  }, [activeTab]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (typing) return;
      if (e.key === 'Escape') onBack();
      if (e.key === 'ArrowDown') { e.preventDefault(); scrollTo(Math.min(active + 1, items.length - 1)); }
      if (e.key === 'ArrowUp') { e.preventDefault(); scrollTo(Math.max(active - 1, 0)); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, items.length, onBack, scrollTo]);

  function patchItem(id: string, patch: Partial<ShopFeedItem>) {
    onUpdate(items.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  }

  async function handleLike() {
    if (!user || !item) return;
    const wasLiked = item.likes.liked;
    const prevCount = item.likes.count;
    patchItem(item.id, {
      likes: { count: Math.max(0, prevCount + (wasLiked ? -1 : 1)), liked: !wasLiked },
    });
    try {
      const type = item.kind === 'user' ? 'user' : 'company';
      const res = await toggleStoryLike(type, item.id);
      patchItem(item.id, {
        likes: { count: Math.max(0, prevCount + (res.liked ? 1 : -1)), liked: res.liked },
      });
    } catch {
      patchItem(item.id, { likes: { count: prevCount, liked: wasLiked } });
    }
  }

  async function handleFollow() {
    if (!user || !item || item.subscribed === null) return;
    const next = !item.subscribed;
    patchItem(item.id, { subscribed: next });
    try {
      if (next) await subscribeCompany(item.owner.id);
      else await unsubscribeCompany(item.owner.id);
    } catch {
      patchItem(item.id, { subscribed: !next });
    }
  }

  async function handleMessageSeller() {
    if (!user || !item?.product) return;
    if (item.owner.user_id === user.id) return;
    try {
      const convId = await startProductConversation(item.product.id, item.owner.user_id);
      navigate(`/messages/${convId}`);
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось открыть чат'));
    }
  }

  async function handleShare() {
    if (!item) return;
    // Роутер читает window.location.hash, поэтому ссылка должна быть
    // hash-URL: без «#/» открытие ведёт на несуществующий путь /shops.
    const url = `${window.location.origin}/#/shops?story=${item.id}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: item.caption || 'Шопс', url });
        return;
      }
      await navigator.clipboard.writeText(url);
      toast.success('Ссылка скопирована');
    } catch {
      /* пользователь отменил системный шаринг */
    }
  }

  async function openComments() {
    if (!item) return;
    setShowComments(true);
    setLoadingReplies(true);
    try {
      const type = item.kind === 'user' ? 'user' : 'company';
      const data = await getStoryReplies(type, item.id);
      setReplies(((data ?? []) as unknown as Reply[]));
    } catch {
      setReplies([]);
    } finally {
      setLoadingReplies(false);
    }
  }

  async function handleSendReply() {
    if (!user || !item || !replyText.trim() || sending) return;
    setSending(true);
    try {
      const type = item.kind === 'user' ? 'user' : 'company';
      const res = await sendStoryReply(type, item.id, replyText.trim());
      setReplies((prev) => [...prev, { ...res.reply, user_name: user.name ?? 'Вы', avatar: '' }]);
      setReplyText('');
      patchItem(item.id, { replies_count: item.replies_count + 1 });
    } catch {
      toast.error('Не удалось отправить ответ');
    } finally {
      setSending(false);
    }
  }

  if (items.length === 0) {
    return (
      <div className="ok-shops-viewer fixed inset-0 z-[100] flex flex-col items-center justify-center gap-4 bg-ink-950/95 text-center backdrop-blur-xl">
        <p className="text-cream-100/60">Пока нет активных шопсов</p>
        <button onClick={onBack} className="btn-primary">Закрыть</button>
      </div>
    );
  }

  return (
    <div className="ok-shops-viewer fixed inset-0 z-[100] flex flex-col bg-ink-950">
      {/* Верхняя панель: назад + вкладки по центру + фильтры */}
      <div className="absolute inset-x-0 top-0 z-30 flex items-center justify-between bg-gradient-to-b from-black/80 via-black/40 to-transparent p-3 pb-10">
        <button
          onClick={onBack}
          aria-label="Назад"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-black/40 text-cream-50 backdrop-blur-md transition-colors hover:bg-black/60"
        >
          <ArrowLeft size={22} />
        </button>
        {/* Вкладки центрируем абсолютно: иначе фильтр справа сдвигал их влево. */}
        <div className="absolute left-1/2 top-3 flex h-10 -translate-x-1/2 items-center gap-5">
          {([
            { key: 'foryou', label: 'Для вас' },
            { key: 'following', label: 'Подписки' },
          ] as const).map((t) => (
            <button
              key={t.key}
              onClick={() => onTabChange(t.key)}
              className={cn(
                'font-display text-base transition-colors drop-shadow-[0_1px_3px_rgba(0,0,0,0.8)]',
                activeTab === t.key ? 'text-cream-50' : 'text-cream-100/70 hover:text-cream-50'
              )}
            >
              {t.label}
              {activeTab === t.key && (
                <span className="mx-auto mt-0.5 block h-0.5 w-6 rounded-full bg-gold-400" />
              )}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {(city || categoryId) && (
            <span className="flex h-2 w-2 rounded-full bg-gold-400" title="Фильтры активны" />
          )}
          <button
            onClick={() => setShowFilters((v) => !v)}
            aria-label="Фильтры"
            className={cn(
              'flex h-10 w-10 items-center justify-center rounded-full backdrop-blur-md transition-colors',
              showFilters || city || categoryId
                ? 'bg-gold-500 text-ink-950'
                : 'bg-black/40 text-cream-50 hover:bg-black/60'
            )}
          >
            <SlidersHorizontal size={20} />
          </button>
        </div>
      </div>

      {/* Панель фильтров: город + категория товара */}
      <AnimatePresence>
        {showFilters && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.2 }}
            className="absolute inset-x-0 top-16 z-30 mx-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-white/10 bg-ink-950/95 p-4 shadow-2xl backdrop-blur-xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-sm font-semibold text-cream-50">
                <SlidersHorizontal size={15} /> Фильтры
              </span>
              <button
                onClick={() => { resetFilters(); setShowFilters(false); }}
                className="text-xs text-cream-100/60 hover:text-cream-50"
              >
                Сбросить
              </button>
            </div>

            <div className="mb-3">
              <label className="label flex items-center gap-1"><MapPin size={13} /> Город</label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="input"
              >
                <option value="">Все города</option>
                {cities.map((c) => (
                  <option key={c.id} value={c.name}>{c.name}</option>
                ))}
              </select>
            </div>

            <div className="mb-4">
              <label className="label flex items-center gap-1"><Tag size={13} /> Категория товара</label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="input"
              >
                <option value="">Все категории</option>
                {categories
                  .filter((c) => !c.parent_id && c.is_active)
                  .map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
              </select>
              {categoryId && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {categories
                    .filter((c) => c.parent_id === categoryId && c.is_active)
                    .map((c) => (
                      <button
                        key={c.id}
                        onClick={() => setCategoryId(c.id)}
                        className="rounded-full border border-white/10 px-2.5 py-1 text-xs text-cream-100/70 transition-colors hover:border-gold-400/40 hover:text-gold-400"
                      >
                        {c.name}
                      </button>
                    ))}
                </div>
              )}
            </div>

            <button
              onClick={() => { applyFilters(); setShowFilters(false); }}
              className="btn-primary w-full"
            >
              Применить
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Лента: на телефоне видео на весь экран (как в TikTok), на десктопе — по центру */}
      <div className="flex h-full justify-center">
        <div
          ref={containerRef}
          onScroll={handleScroll}
          className="h-full w-full snap-y snap-mandatory overflow-y-auto overscroll-contain md:max-w-[420px]"
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' } as React.CSSProperties}
        >
          {items.map((story, idx) => (
            <ShopSlide
              key={story.id}
              item={story}
              active={idx === active}
              videoRefs={videoRefs}
              playing={playing}
              onTogglePlay={() => setPlaying((p) => !p)}
            />
          ))}
        </div>
      </div>

      {/* Стрелки навигации — на десктопе по правому краю, как в референсе */}
      {active > 0 && (
        <button
          onClick={() => scrollTo(active - 1)}
          aria-label="Предыдущий"
          className="absolute right-4 top-[38%] z-30 hidden h-11 w-11 items-center justify-center rounded-full bg-white/10 text-cream-50 backdrop-blur-md transition hover:bg-white/20 md:flex"
        >
          <ChevronUp size={22} />
        </button>
      )}
      {active < items.length - 1 && (
        <button
          onClick={() => scrollTo(active + 1)}
          aria-label="Следующий"
          className="absolute right-4 top-[55%] z-30 hidden h-11 w-11 items-center justify-center rounded-full bg-white/10 text-cream-50 backdrop-blur-md transition hover:bg-white/20 md:flex"
        >
          <ChevronDown size={22} />
        </button>
      )}

      {/* Правая панель действий */}
      {item && (
        <div className="absolute bottom-40 right-3 z-30 flex flex-col items-center gap-5 md:bottom-44 md:right-8">
          <button onClick={handleLike} aria-label="Нравится" className={cn(TOUCH_TARGET.className, 'flex w-12 flex-col items-center gap-1 text-cream-50 active:scale-90')}>
            <motion.span
              key={String(item.likes.liked)}
              initial={{ scale: 0.6 }}
              animate={{ scale: 1 }}
              transition={{ type: 'spring', stiffness: 500, damping: 15 }}
            >
              <Heart
                size={28}
                className={cn(item.likes.liked ? 'fill-coral-400 text-coral-400' : 'text-cream-50')}
              />
            </motion.span>
            <span className="text-xs text-cream-100/80">{item.likes.count}</span>
          </button>

          <button onClick={openComments} aria-label="Комментарии" className={cn(TOUCH_TARGET.className, 'flex w-12 flex-col items-center gap-1 text-cream-50 active:scale-90')}>
            <MessageCircle size={26} />
            <span className="text-xs text-cream-100/80">{item.replies_count}</span>
          </button>

          <button onClick={handleShare} aria-label="Поделиться" className={cn(TOUCH_TARGET.className, 'flex w-12 flex-col items-center gap-1 text-cream-50 active:scale-90')}>
            <Share2 size={26} />
          </button>

          <ReportButton
            targetType="story"
            targetId={item.id}
            label="Пожаловаться на шопс"
            variant="rail"
          />

          {isVideo && (
            <button
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? 'Включить звук' : 'Выключить звук'}
              className={cn(TOUCH_TARGET.className, 'flex w-12 flex-col items-center gap-1 text-cream-50 active:scale-90')}
            >
              {muted ? <VolumeX size={24} /> : <Volume2 size={24} />}
            </button>
          )}
        </div>
      )}

      {/* Автор + карточка товара — слева внизу */}
      {item && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-end justify-between gap-4 p-4 pb-6">
          <div className="min-w-0 flex-1">
            <div className="mb-2 flex items-center gap-2.5">
              <div className="h-9 w-9 shrink-0 overflow-hidden rounded-full bg-gradient-to-br from-gold-500 to-coral-400 p-[2px]">
                <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-ink-900">
                  {item.owner.avatar ? (
                    <img src={item.owner.avatar} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="font-display text-sm text-gold-400">{(item.owner.name ?? '?')[0]}</span>
                  )}
                </div>
              </div>
              <span className="flex items-center gap-1 truncate font-display text-sm text-cream-50">
                {item.owner.name}
                {item.kind === 'company' && <BadgeCheck size={13} className="shrink-0 text-gold-400" />}
              </span>
              {item.kind === 'company' && item.subscribed !== null && (
                <button
                  onClick={handleFollow}
                  className={cn(
                    'pointer-events-auto shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition-colors',
                    item.subscribed
                      ? 'bg-white/10 text-cream-100/80'
                      : 'bg-cream-50 text-ink-950 hover:bg-white'
                  )}
                >
                  {item.subscribed ? 'Вы подписаны' : 'Follow'}
                </button>
              )}
            </div>

            {item.caption && (
              <p className="mb-2 line-clamp-2 text-sm text-cream-100/90">{item.caption}</p>
            )}

            {/* Карточка товара — видео и есть её витрина */}
            {item.product && (
              <div className="pointer-events-auto w-full max-w-[280px] overflow-hidden rounded-2xl border border-white/10 bg-black/60 backdrop-blur-md">
                <button
                  onClick={() => { navigate(`/product/${item.product!.slug}`); }}
                  className="flex w-full items-center gap-2.5 p-2 text-left transition-colors hover:bg-white/5"
                >
                  <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-white/5">
                    {item.product.image ? (
                      <img src={item.product.image} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-cream-100/30">
                        <ShoppingBag size={16} />
                      </div>
                    )}
                  </div>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-cream-50">{item.product.title}</span>
                    {/* Проданный товар: цену убираем, оставляем пометку.
                        Цена нужна была, чтобы отметить товар «уже продан»,
                        а торговаться с продавцом, у которого пусто, не с кем. */}
                    {item.is_out_of_stock ? (
                      <span className="block text-sm font-semibold text-cream-100/70">Нет в наличии</span>
                    ) : (
                      <span className="block text-sm font-semibold text-gold-400">{formatPrice(item.product.price)}</span>
                    )}
                  </span>
                  <ShoppingBag size={16} className="shrink-0 text-cream-100/50" />
                </button>
                {/* Кнопку связи прячем у своего шопса и у проданного товара. */}
                {item.owner.user_id !== user?.id && !item.is_out_of_stock && (
                  <button
                    onClick={handleMessageSeller}
                    className="flex w-full items-center justify-center gap-1.5 border-t border-white/10 bg-gold-500/15 py-2 text-xs font-semibold text-gold-300 transition-colors hover:bg-gold-500/25"
                  >
                    <MessageSquare size={13} /> Написать продавцу
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Панель ответов */}
      <AnimatePresence>
        {showComments && item && (
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 300 }}
            className="absolute inset-x-0 bottom-0 z-40 max-h-[65%] rounded-t-3xl border-t border-white/10 bg-ink-950/95 backdrop-blur-xl"
          >
            <div className="p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-sm font-semibold text-cream-50">Ответы ({item.replies_count})</span>
                <button onClick={() => setShowComments(false)} aria-label="Закрыть" className="text-cream-100/60 hover:text-cream-50">
                  <X size={18} />
                </button>
              </div>

              <div className="max-h-56 space-y-3 overflow-y-auto pr-1">
                {loadingReplies ? (
                  <p className="py-4 text-center text-sm text-cream-100/40">Загрузка…</p>
                ) : replies.length === 0 ? (
                  <p className="py-4 text-center text-sm text-cream-100/40">Пока нет ответов</p>
                ) : (
                  replies.map((r) => (
                    <div key={r.id} className="flex items-start gap-2">
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-ink-800">
                        {r.avatar ? (
                          <img src={r.avatar} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <span className="text-xs text-gold-400">{(r.user_name ?? '?')[0]}</span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <span className="text-xs font-medium text-gold-400">{r.user_name ?? 'Пользователь'}</span>
                        <p className="text-sm text-cream-100/85">{r.message}</p>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {user ? (
                <div className="mt-3 flex items-center gap-2">
                  <input
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleSendReply(); }}
                    placeholder="Ответить…"
                    className="input flex-1"
                  />
                  <button
                    onClick={handleSendReply}
                    disabled={!replyText.trim() || sending}
                    aria-label="Отправить"
                    className="flex h-10 w-10 items-center justify-center rounded-full bg-gold-500 text-ink-950 transition hover:bg-gold-400 disabled:opacity-40"
                  >
                    <Send size={16} />
                  </button>
                </div>
              ) : (
                <p className="mt-3 text-center text-xs text-cream-100/40">
                  <button onClick={() => { navigate('/signin'); }} className="text-gold-400 hover:underline">
                    Войдите
                  </button>
                  , чтобы ответить
                </p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Один слайд ленты: видео на всю высоту снап-контейнера. */
function ShopSlide({
  item,
  active,
  videoRefs,
  playing,
  onTogglePlay,
}: {
  item: ShopFeedItem;
  active: boolean;
  videoRefs: React.MutableRefObject<Map<string, HTMLVideoElement>>;
  playing: boolean;
  onTogglePlay: () => void;
}) {
  const isVideo = item.media_type === 'video';

  return (
    <div className="relative h-full w-full snap-start overflow-hidden bg-ink-950">
      {isVideo ? (
        <video
          src={item.media_url}
          poster={item.cover_image || undefined}
          ref={(el) => {
            if (el) videoRefs.current.set(item.id, el);
            else videoRefs.current.delete(item.id);
          }}
          autoPlay={active}
          muted
          loop
          playsInline
          preload={active ? 'auto' : 'none'}
          className="h-full w-full object-cover"
          onClick={onTogglePlay}
        />
      ) : (
        <img src={item.media_url} alt={item.caption} className="h-full w-full object-cover" />
      )}

      <div className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-black/60 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />

      {isVideo && active && !playing && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-black/50 backdrop-blur-sm">
            <Play size={28} className="ml-1 text-cream-50" />
          </div>
        </div>
      )}

      <span className="absolute left-3 top-[4.5rem] z-10 flex items-center gap-1 text-[11px] text-cream-100/60">
        <Eye size={12} /> {item.views}
      </span>
    </div>
  );
}
