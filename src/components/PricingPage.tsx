
import { getErrorMessage } from '@/lib/utils';
import { useEffect, useState } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { useSEO } from '@/lib/seo';
import { fetchPromotions, fetchUserListings, applyPromotion } from '@/lib/api';
import { navigate, redirectToAuthCurrent } from '@/lib/router';
import { useAuth } from '@/lib/auth';
import { toast } from '@/components/Toast';
import { OkModal } from '@/components/ui/OkModal';
import type { Promotion, SiteSettings, Category, Listing } from '@/lib/types';
import { formatPrice, cn } from '@/lib/utils';
import { Check, Star, Flame, Pin, Palette, ArrowUp, type LucideIcon } from 'lucide-react';

interface PricingPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (q: string, c: string) => void;
  promoteId?: string;
}

const SLUG_ICONS: Record<string, LucideIcon> = {
  boost: ArrowUp,
  color: Palette,
  vip: Star,
  'top-pin': Pin,
};

/**
 * Продвижение объявлений в оформлении шаблона: сетка тарифов .ok-plans
 * и модалка выбора объявления. Логика применения услуги прежняя.
 */
export function PricingPage({ settings, categories, onSearch, promoteId }: PricingPageProps) {
  const { user } = useAuth();
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [loading, setLoading] = useState(true);
  // Модалка выбора объявления (если открыли /pricing без конкретного promoteId)
  const [pickPromo, setPickPromo] = useState<Promotion | null>(null);
  const [pickListings, setPickListings] = useState<Listing[]>([]);

  useSEO({ title: `Платные услуги — ${settings?.site_name ?? 'Объявления'}`, description: 'Продвижение объявлений: поднятие, выделение цветом, VIP, закрепление сверху.' });

  useEffect(() => {
    fetchPromotions().then((p) => { setPromotions(p); setLoading(false); });
  }, []);

  async function handleApplyPromotion(promo: Promotion) {
    if (!user) { redirectToAuthCurrent(); return; }

    const all = await fetchUserListings(user.id).catch(() => []);
    const userListings = all.filter((l) => l.status === 'active' || l.status === 'boosted').slice(0, 20);

    if (userListings.length === 0) {
      toast.error('У вас нет активных объявлений для продвижения');
      return;
    }

    // Если пришли с конкретного объявления (/promote/:id) — применяем сразу,
    // иначе открываем модалку выбора.
    const direct = promoteId ? userListings.find((l) => l.id === promoteId) : undefined;
    if (direct) {
      await doApply(promo, direct);
      return;
    }
    setPickListings(userListings);
    setPickPromo(promo);
  }

  async function doApply(promo: Promotion, listing: Listing) {
    try {
      await applyPromotion(listing.id, promo.id);
      toast.success(`Услуга "${promo.name}" применена к объявлению`);
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось применить услугу'));
    }
  }

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
      <div style={{ maxWidth: 1100, margin: '0 auto' }}>
        <div className="ok-page-head">
          <div style={{ minWidth: 0 }}>
            <p className="ok-eyebrow">Продвижение</p>
            <h1>Платные услуги</h1>
            <p>Продвиньте свои объявления и получите больше просмотров</p>
          </div>
        </div>

        {loading ? (
          <div className="ok-plans">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton" style={{ height: 250, borderRadius: 20 }} />
            ))}
          </div>
        ) : (
          <div className="ok-plans">
            {promotions.map((promo) => {
              const Icon = SLUG_ICONS[promo.slug] ?? Star;
              const featured = promo.slug === 'vip';
              return (
                <div key={promo.id} className={cn('ok-plan', featured && 'featured')}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span
                      style={{
                        width: 42,
                        height: 42,
                        display: 'grid',
                        placeItems: 'center',
                        borderRadius: 13,
                        background: featured ? 'var(--primary)' : 'var(--primary-container)',
                        color: featured ? 'var(--on-primary)' : 'var(--on-container)',
                      }}
                    >
                      <Icon size={20} />
                    </span>
                    {featured && <span className="ok-card-badge">Популярное</span>}
                  </div>

                  <div>
                    <h3>{promo.name}</h3>
                    <p style={{ marginTop: 4, minHeight: 38 }}>{promo.description}</p>
                  </div>

                  <div className="ok-plan-price">
                    {formatPrice(promo.price)}
                    <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted)' }}> / {promo.duration_days} дн</span>
                  </div>

                  <ul className="ok-plan-features">
                    <li><Check size={14} /> Действует {promo.duration_days} дней</li>
                    <li><Check size={14} /> Больше просмотров</li>
                    <li><Check size={14} /> Выше в поиске</li>
                  </ul>

                  <button type="button" onClick={() => handleApplyPromotion(promo)} className="btn btn-primary">
                    Применить
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <div className="ok-panel" style={{ marginTop: 24, textAlign: 'center', fontSize: 13, color: 'var(--muted)' }}>
          <p>Размещение объявлений — бесплатно. Платные услуги только для продвижения.</p>
          <button type="button" onClick={() => navigate('/create')} className="btn btn-primary" style={{ marginTop: 14 }}>
            Подать объявление
          </button>
        </div>
      </div>

      <OkModal
        open={!!pickPromo}
        onClose={() => setPickPromo(null)}
        title={`Выберите объявление — ${pickPromo?.name ?? ''}`}
      >
        <p className="ok-modal-copy">
          Услуга <b style={{ color: 'var(--primary)' }}>{pickPromo?.name}</b> будет применена
          к выбранному объявлению.
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {pickListings.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => {
                const promo = pickPromo;
                setPickPromo(null);
                if (promo) void doApply(promo, l);
              }}
              className="ok-pick-listing"
            >
              {l.images?.[0] ? (
                <img src={l.images[0]} alt="" className="ok-pick-thumb" />
              ) : (
                <span className="ok-pick-thumb placeholder">
                  <Flame size={18} />
                </span>
              )}
              <span style={{ minWidth: 0, flex: 1 }}>
                <span className="ok-pick-title">{l.title}</span>
                <span style={{ fontSize: 12, color: 'var(--primary)' }}>{formatPrice(l.price, l.currency)}</span>
              </span>
              <span className="ok-muted" style={{ flexShrink: 0, fontSize: 12 }}>
                {formatPrice(pickPromo?.price ?? 0)}
              </span>
            </button>
          ))}
        </div>
      </OkModal>
    </AppLayout>
  );
}
