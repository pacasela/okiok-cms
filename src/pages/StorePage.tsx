
import { getErrorMessage } from '@/lib/utils';
import { useEffect, useState } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { Breadcrumbs } from '@/components/Breadcrumbs';
import { ListingCard, ListingCardSkeleton } from '@/components/ListingCard';
import { ReviewsSection } from '@/components/ReviewsSection';
import { useSEO } from '@/lib/seo';
import {
  fetchProfile,
  fetchUserListings,
  findOrCreateConversation,
  subscribeUser,
  unsubscribeUser,
} from '@/lib/api';
import { navigate, redirectToAuthCurrent } from '@/lib/router';
import type { Profile, Listing, SiteSettings, Category } from '@/lib/types';
import { formatDate } from '@/lib/utils';
import { Store, MessageSquare, MapPin, Calendar, Users, UserPlus, Check } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { toast } from '@/components/Toast';

interface StorePageProps {
  userId: string;
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (q: string, c: string) => void;
}

/**
 * Витрина продавца в оформлении шаблона: шапка с аватаром, городом и
 * датой регистрации, отзывы и сетка активных объявлений.
 */
export function StorePage({ userId, settings, categories, onSearch }: StorePageProps) {
  const { user } = useAuth();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [listings, setListings] = useState<Listing[]>([]);
  const [loading, setLoading] = useState(true);
  // Подписка на продавца: сервер отдаёт счётчик и текущее состояние зрителя.
  const [subscribed, setSubscribed] = useState(false);
  const [subscribers, setSubscribers] = useState(0);
  const [followBusy, setFollowBusy] = useState(false);

  useSEO({
    title: profile ? `${profile.business_name || profile.name} — магазин | ${settings?.site_name ?? 'Объявления'}` : 'Магазин',
    description: profile?.business_description ?? undefined,
  });

  useEffect(() => {
    fetchProfile(userId)
      .then((p) => {
        setProfile(p);
        if (p) {
          setSubscribed(!!p.subscribed);
          setSubscribers(p.subscribers_count ?? 0);
        }
        return fetchUserListings(userId);
      })
      .then((l) => {
        setListings(l.filter((item) => item.status === 'active' || item.status === 'boosted'));
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [userId]);

  async function contactSeller() {
    if (!user) { redirectToAuthCurrent(); return; }
    if (!profile || user.id === profile.id) { toast.error('Нельзя написать самому себе'); return; }

    // The backend requires a listing_id to start a conversation. Fall back to the
    // first active listing of the seller when opening a chat from the store page.
    const listingId = listings[0]?.id;
    if (!listingId) {
      toast.error('У продавца нет объявлений для начала чата');
      return;
    }

    try {
      const conversation = await findOrCreateConversation(listingId, profile.id);
      navigate(`/messages/${conversation.id}`);
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось начать чат'));
    }
  }

  async function toggleFollow() {
    if (!user) { redirectToAuthCurrent(); return; }
    if (!profile || user.id === profile.id || followBusy) return;
    setFollowBusy(true);
    try {
      const res = subscribed
        ? await unsubscribeUser(profile.id)
        : await subscribeUser(profile.id);
      setSubscribed(res.subscribed);
      setSubscribers(res.subscribers_count);
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось изменить подписку'));
    } finally {
      setFollowBusy(false);
    }
  }

  if (!loading && !profile) {
    return (
      <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
        <div className="ok-empty-state">
          <Store size={42} />
          <h3>Магазин не найден</h3>
          <p>Возможно, продавец удалил профиль.</p>
          <button type="button" className="btn btn-primary" onClick={() => navigate('/')}>
            На главную
          </button>
        </div>
      </AppLayout>
    );
  }

  const name = profile?.business_name || profile?.name || 'Магазин';

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
      <Breadcrumbs items={[{ label: 'Магазины', path: '/stores' }, { label: name }]} />

      <div className="ok-panel" style={{ marginTop: 12 }}>
        <div className="ok-seller" style={{ alignItems: 'flex-start' }}>
          <span className="ok-avatar" style={{ width: 72, height: 72, fontSize: 28, overflow: 'hidden' }}>
            {profile?.business_logo ? (
              <img src={profile.business_logo} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              name[0] ?? '?'
            )}
          </span>

          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 style={{ fontSize: 26, letterSpacing: '-0.03em', margin: 0 }}>{name}</h1>
            {profile?.business_description && (
              <p className="ok-muted" style={{ marginTop: 8, fontSize: 14, lineHeight: 1.6 }}>
                {profile.business_description}
              </p>
            )}
            <div className="ok-company-meta" style={{ color: 'var(--muted)', marginTop: 12 }}>
              {profile?.role === 'business' && (
                <span><Store size={14} /> Бизнес-аккаунт</span>
              )}
              <span><Calendar size={14} /> На сайте с {profile ? formatDate(profile.created_at) : ''}</span>
              <span><MapPin size={14} /> {listings[0]?.city ?? 'Россия'}</span>
              <span>
                <Users size={14} /> {subscribers}{' '}
                {subscribers === 1 ? 'подписчик' : 'подписчиков'}
              </span>
            </div>
          </div>

          {user?.id !== userId && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button
                type="button"
                className={`btn ${subscribed ? 'btn-tonal' : 'btn-outline'}`}
                onClick={toggleFollow}
                disabled={followBusy}
                aria-pressed={subscribed}
              >
                {subscribed ? <Check size={18} /> : <UserPlus size={18} />}
                {subscribed ? 'Вы подписаны' : 'Подписаться'}
              </button>
              <button type="button" className="btn btn-primary" onClick={contactSeller}>
                <MessageSquare size={18} /> Написать
              </button>
            </div>
          )}
        </div>
      </div>

      <section className="ok-section">
        <div className="ok-section-heading">
          <h2>Отзывы о продавце</h2>
        </div>
        <ReviewsSection targetType="user" targetId={userId} />
      </section>

      <section className="ok-section">
        <div className="ok-section-heading">
          <h2>Товары магазина {listings.length > 0 && `(${listings.length})`}</h2>
        </div>
        {loading ? (
          <div className="ok-listing-grid">
            {Array.from({ length: 8 }).map((_, i) => <ListingCardSkeleton key={i} />)}
          </div>
        ) : listings.length > 0 ? (
          <div className="ok-listing-grid">
            {listings.map((l) => <ListingCard key={l.id} listing={l} />)}
          </div>
        ) : (
          <div className="ok-empty-state">
            <Store size={42} />
            <h3>Объявлений пока нет</h3>
            <p>В магазине нет активных товаров.</p>
          </div>
        )}
      </section>
    </AppLayout>
  );
}
