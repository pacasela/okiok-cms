import { motion } from 'framer-motion';
import { MessageSquare, ShoppingBag, X } from 'lucide-react';
import { formatPrice } from '@/lib/utils';
import { navigate } from '@/lib/router';
import type { ShopFeedItem } from '@/lib/types';

interface ShopProductSheetProps {
  item: ShopFeedItem;
  canMessage: boolean;
  onMessage: () => void;
  onClose: () => void;
}

/**
 * Нижняя карточка товара из видео — как в TikTok Shop: фото, цена
 * и два действия (открыть товар / написать продавцу).
 */
export function ShopProductSheet({ item, canMessage, onMessage, onClose }: ShopProductSheetProps) {
  const product = item.product;
  if (!product) return null;

  return (
    <motion.div
      initial={{ y: '100%' }}
      animate={{ y: 0 }}
      exit={{ y: '100%' }}
      transition={{ type: 'spring', damping: 30, stiffness: 320 }}
      className="absolute inset-x-0 bottom-0 z-50 rounded-t-3xl border-t border-white/10 bg-ink-950/95 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-xl"
      role="dialog"
      aria-modal="true"
      aria-label="Товар из видео"
    >
      <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-white/25" />
      <div className="flex items-center justify-between px-4 pb-2 pt-3">
        <span className="text-sm font-semibold text-cream-50">Товар из видео</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть"
          className="flex h-8 w-8 items-center justify-center rounded-full text-cream-100/70 hover:bg-white/10 hover:text-cream-50"
        >
          <X size={18} />
        </button>
      </div>

      <div className="flex gap-3 px-4 pb-4">
        <div className="h-24 w-24 shrink-0 overflow-hidden rounded-2xl bg-white/5">
          {product.image ? (
            <img src={product.image} alt="" className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-cream-100/25">
              <ShoppingBag size={26} />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-sm font-medium text-cream-50">{product.title}</p>
          {item.is_out_of_stock ? (
            <p className="mt-1 text-base font-semibold text-cream-100/70">Нет в наличии</p>
          ) : (
            <p className="mt-1 text-lg font-bold text-gold-300">{formatPrice(product.price)}</p>
          )}
          <p className="mt-1 truncate text-xs text-cream-100/50">{item.owner.name}</p>
        </div>
      </div>

      <div className="flex gap-2 px-4 pb-1">
        <button
          type="button"
          onClick={() => navigate(`/product/${product.slug}`)}
          className="flex-1 rounded-xl bg-gold-400 py-2.5 text-sm font-semibold text-ink-950 transition hover:bg-gold-300"
        >
          Открыть товар
        </button>
        {canMessage && (
          <button
            type="button"
            onClick={onMessage}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-4 text-sm font-semibold text-cream-50 transition hover:bg-white/10"
          >
            <MessageSquare size={16} /> Написать
          </button>
        )}
      </div>
    </motion.div>
  );
}
