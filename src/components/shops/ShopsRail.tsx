import { useLayoutEffect, useRef, useState } from 'react';
import { Heart, MessageCircle, MessageSquare, Plus, Share2, ShoppingBag, Volume2, VolumeX, Check } from 'lucide-react';
import { motion } from 'framer-motion';
import { cn, formatCount } from '@/lib/utils';
import { ReportButton } from '@/components/ReportButton';
import type { ShopFeedItem } from '@/lib/types';

interface ShopsRailProps {
  item: ShopFeedItem;
  muted: boolean;
  isOwn: boolean;
  onLike: () => void;
  onComments: () => void;
  onShare: () => void;
  onProduct: () => void;
  onMessage: () => void;
  onMute: () => void;
  onFollow: () => void;
  onOpenAuthor: () => void;
  /** Отступ снизу: высота подписи + запас, чтобы рейл не наезжал на неё. */
  bottomOffset?: number;
  /** Сколько высоты реально доступно рейлу (телефон минус верхняя панель и подпись). */
  maxHeight?: number;
}

/**
 * Правый рейл действий в духе TikTok / VK Клипов: аватар автора с кнопкой
 * подписки, лайк, комментарии, «поделиться», товар, звук и жалоба.
 */
export function ShopsRail({
  item,
  muted,
  isOwn,
  onLike,
  onComments,
  onShare,
  onProduct,
  onMessage,
  onMute,
  onFollow,
  onOpenAuthor,
  bottomOffset = 148,
  maxHeight,
}: ShopsRailProps) {
  // Подписка есть и у магазинов, и у обычных продавцов.
  const canFollow = item.subscribed !== null && !isOwn;
  const followAcc = item.kind === 'company' ? 'магазин' : 'продавца';
  const followGen = item.kind === 'company' ? 'магазина' : 'продавца';

  // В коротком окне десктопа рейл выше «телефона»: масштабируем его целиком,
  // сохраняя нижнюю привязку, чтобы аватар не уезжал на верхнюю панель.
  const railRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = railRef.current;
    if (!el || maxHeight === undefined) return;
    const apply = () => {
      const natural = el.offsetHeight;
      if (!natural) return;
      const next = Math.min(1, Math.max(0.55, maxHeight / natural));
      setScale((prev) => (Math.abs(prev - next) > 0.02 ? next : prev));
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, [maxHeight]);

  return (
    <div
      ref={railRef}
      className="pointer-events-none absolute right-1.5 z-40 flex w-[68px] flex-col items-center gap-4"
      style={{
        bottom: bottomOffset,
        transform: scale < 1 ? `scale(${scale})` : undefined,
        transformOrigin: 'bottom center',
      }}
    >
      {/* Автор: аватар и (для магазина) быстрая подписка. */}
      <div className="pointer-events-auto flex flex-col items-center">
        <button
          type="button"
          onClick={onOpenAuthor}
          aria-label={`Открыть профиль ${item.owner.name}`}
          className="relative h-11 w-11 overflow-hidden rounded-full border border-white/70 bg-ink-900 shadow-lg"
        >
          {item.owner.avatar ? (
            <img src={item.owner.avatar} alt="" className="h-full w-full rounded-full object-cover" />
          ) : (
            <span className="flex h-full w-full items-center justify-center font-display text-base text-gold-400">
              {(item.owner.name ?? '?')[0]}
            </span>
          )}
        </button>
        {canFollow && (
          // Кнопка подписки: кружок лежит на аватаре (как в TikTok), зона
          // нажатия 40×40 — иначе в маленькую кнопку не попасть. -mt-6
          // поднимает центр кружка на 4 px выше нижнего края аватара.
          // relative z-10 обязателен: аватар выше тоже position: relative,
          // и без своего слоя он рисуется ПОВЕРХ «+» (позиционированные
          // элементы красятся позже статических, независимо от порядка DOM).
          <button
            type="button"
            onClick={onFollow}
            aria-label={item.subscribed ? `Отписаться от ${followGen}` : `Подписаться на ${followAcc}`}
            aria-pressed={item.subscribed === true}
            className="relative z-10 -mt-6 flex h-10 w-10 items-center justify-center rounded-full"
          >
            <span
              className={cn(
                'flex h-6 w-6 items-center justify-center rounded-full shadow-md ring-2 ring-black/50 transition-colors',
                item.subscribed ? 'bg-cream-50 text-ink-950' : 'bg-gold-400 text-ink-950'
              )}
            >
              {item.subscribed ? <Check size={14} strokeWidth={3} /> : <Plus size={14} strokeWidth={3} />}
            </span>
          </button>
        )}
      </div>

      <RailButton label={formatCount(item.likes.count)} onClick={onLike} aria-pressed={item.likes.liked} aria-label="Нравится">
        <motion.span
          key={String(item.likes.liked)}
          initial={{ scale: 0.7 }}
          animate={{ scale: 1 }}
          transition={{ type: 'spring', stiffness: 520, damping: 16 }}
        >
          <Heart
            size={30}
            className={cn(
              'transition-colors drop-shadow-[0_2px_6px_rgba(0,0,0,0.5)]',
              item.likes.liked ? 'fill-gold-400 text-gold-400' : 'text-cream-50'
            )}
          />
        </motion.span>
      </RailButton>

      <RailButton label={formatCount(item.replies_count)} onClick={onComments} aria-label="Комментарии">
        <MessageCircle size={29} className="drop-shadow-[0_2px_6px_rgba(0,0,0,0.5)]" />
      </RailButton>

      <RailButton label="Поделиться" onClick={onShare} aria-label="Поделиться">
        <Share2 size={27} className="drop-shadow-[0_2px_6px_rgba(0,0,0,0.5)]" />
      </RailButton>

      {item.product && (
        <RailButton label="Товар" onClick={onProduct} aria-label="Товар в видео">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-gold-400 text-ink-950 shadow-lg">
            <ShoppingBag size={19} />
          </span>
        </RailButton>
      )}

      {item.product && !isOwn && (
        <RailButton label="Написать" onClick={onMessage} aria-label="Написать продавцу">
          <MessageSquare size={26} className="drop-shadow-[0_2px_6px_rgba(0,0,0,0.5)]" />
        </RailButton>
      )}

      <RailButton label={muted ? 'Звук' : 'Тихо'} onClick={onMute} aria-label={muted ? 'Включить звук' : 'Выключить звук'}>
        {muted ? <VolumeX size={24} /> : <Volume2 size={24} />}
      </RailButton>

      <div className="pointer-events-auto flex flex-col items-center">
        <ReportButton targetType="story" targetId={item.id} label="Пожаловаться на шопс" variant="rail" />
      </div>
    </div>
  );
}

function RailButton({
  children,
  label,
  onClick,
  ...rest
}: {
  children: React.ReactNode;
  label: string;
  onClick: () => void;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      onClick={onClick}
      {...rest}
      className="pointer-events-auto flex min-h-[48px] w-[68px] flex-col items-center gap-0.5 text-cream-50 active:scale-90"
    >
      {children}
      <span className="whitespace-nowrap text-[10px] font-medium leading-none text-cream-50 [text-shadow:0_1px_4px_rgba(0,0,0,0.95)]">
        {label}
      </span>
    </button>
  );
}
