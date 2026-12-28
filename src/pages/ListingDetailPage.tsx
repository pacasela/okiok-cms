
import { getErrorMessage } from '@/lib/utils';
import { useEffect, useMemo, useState } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { Breadcrumbs } from '@/components/Breadcrumbs';
import { toast } from '@/components/Toast';
import { useAuth } from '@/lib/auth';
import { navigate, redirectToAuthCurrent } from '@/lib/router';
import { useSEO, buildProductSchema } from '@/lib/seo';
import { canLoadExternal } from '@/lib/csp';
import {
  fetchListingBySlug,
  incrementViews,
  fetchUserListings,
  fetchSimilarListings,
  isFavorite,
  addFavorite,
  removeFavorite,
  findOrCreateConversation,
  fetchListingChanges,
  updateListing,
  deleteListing,
  type ListingChange,
} from '@/lib/api';
import { Modal } from '@/components/Modal';
import { ReportButton } from '@/components/ReportButton';
import { ReviewsSection } from '@/components/ReviewsSection';
import type { Listing, SiteSettings, Category } from '@/lib/types';
import { ListingCard } from '@/components/ListingCard';
import { formatPrice, formatDate, getStatusLabel, getStatusColor, getConditionLabel, cn } from '@/lib/utils';
import { ModuleSlot } from '@/lib/okiokModules';
import {
  Heart,
  Eye,
  MapPin,
  Phone,
  MessageSquare,
  Share2,
  ChevronLeft,
  ChevronRight,
  Shield,
  Clock,
  Store,
  Flag,
  Tag,
  Trash2,
} from 'lucide-react';

interface ListingDetailPageProps {
  slug: string;
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (query: string, city: string) => void;
}

/**
 * Страница объявления в оформлении шаблона: галерея, цена и действия
 * справа, продавец, описание и параметры, похожие объявления.
 * Вся логика прежняя: просмотры, избранное, чат, жалоба, отзывы.
 */
export function ListingDetailPage({ slug, settings, categories, onSearch }: ListingDetailPageProps) {
  const { user, isAdmin } = useAuth();
  const [listing, setListing] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(true);
  const [currentImg, setCurrentImg] = useState(0);
  const [isFav, setIsFav] = useState(false);
  const [showPhone, setShowPhone] = useState(false);
  const [sellerListings, setSellerListings] = useState<Listing[]>([]);
  const [similarListings, setSimilarListings] = useState<Listing[]>([]);
  // Быстрые действия владельца прямо на странице объявления.
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [formTitle, setFormTitle] = useState('');
  const [formPrice, setFormPrice] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formCity, setFormCity] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const notFound = !loading && !listing;
  // Structured data пересоздаётся только при реальном изменении объявления,
  // а не на каждом рендере (иначе useSEO вечно перезаписывает <head>).
  const structuredData = useMemo(
    () => (listing ? buildProductSchema(listing, settings) : undefined),
    [listing, settings]
  );

  useSEO({
    title: listing
      ? `${listing.title} — ${formatPrice(listing.price, listing.currency)} | ${settings?.site_name ?? 'Объявления'}`
      : notFound
        ? `Товар не найден — ${settings?.site_name ?? 'OkiOk'}`
        : `${settings?.site_name ?? 'OkiOk'} — доска объявлений`,
    description: notFound
      ? 'Объявление не найдено или было удалено.'
      : listing?.description?.slice(0, 160),
    image: listing?.images?.[0],
    url: `/product/${slug}`,
    type: 'website',
    noindex: notFound,
    structuredData,
  });

  useEffect(() => {
    // При смене slug (или размонтировании) старый ответ не должен перезаписать
    // новое объявление, а запросы надо отменить, чтобы не было гонки/вечного
    // лоадера. recreate effect on every slug change.
    let cancelled = false;
    const controller = new AbortController();
    const signal = controller.signal;

    setLoading(true);
    setCurrentImg(0);
    setSellerListings([]);
    setSimilarListings([]);

    void (async () => {
      try {
        const data = await fetchListingBySlug(slug, signal);
        if (cancelled) return;
        setListing(data);
        if (!data) return;

        incrementViews(data.id, signal).catch(() => {
          // Учёт просмотров не должен ломать страницу.
        });

        if (data.user_id) {
          fetchUserListings(data.user_id, signal)
            .then((list) => {
              if (cancelled) return;
              setSellerListings(
                list.filter((l) => l.id !== data.id && l.status !== 'blocked').slice(0, 4)
              );
            })
            .catch(() => {
              /* не критично */
            });
        }

        fetchSimilarListings(slug, signal)
          .then((list) => {
            if (!cancelled) setSimilarListings(list);
          })
          .catch(() => {
            /* не критично */
          });
      } catch {
        if (!cancelled) setListing(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [slug]);

  useEffect(() => {
    if (!user || !listing) return;
    let cancelled = false;
    isFavorite(listing.id)
      .then((fav) => {
        if (!cancelled) setIsFav(fav);
      })
      .catch(() => {
        if (!cancelled) setIsFav(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, listing]);

  // История изменений объявления — только для владельца.
  const [changes, setChanges] = useState<ListingChange[]>([]);
  useEffect(() => {
    if (!listing || !user || user.id !== listing.user_id) return;
    let cancelled = false;
    fetchListingChanges(listing.id)
      .then((rows) => {
        if (!cancelled) setChanges(rows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [listing, user]);

  async function toggleFav() {
    if (!user) {
      redirectToAuthCurrent();
      return;
    }
    try {
      if (isFav) {
        await removeFavorite(listing!.id);
        setIsFav(false);
        toast.info('Удалено из избранного');
      } else {
        await addFavorite(listing!.id);
        setIsFav(true);
        toast.success('Добавлено в избранное');
      }
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось изменить избранное'));
    }
  }

  async function startChat() {
    if (!user) {
      redirectToAuthCurrent();
      return;
    }
    if (!listing || user.id === listing.user_id) {
      toast.error('Нельзя написать самому себе');
      return;
    }

    try {
      const conversation = await findOrCreateConversation(listing.id, listing.user_id);
      navigate(`/messages/${conversation.id}`);
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось начать чат'));
    }
  }

  function shareListing() {
    const url = window.location.href;
    if (navigator.share) {
      navigator.share({ title: listing?.title, url }).catch(() => {
        /* пользователь отменил sharesheet — это не ошибка */
      });
    } else {
      navigator.clipboard
        .writeText(url)
        .then(() => toast.success('Ссылка скопирована'))
        .catch(() => toast.error('Не удалось скопировать ссылку'));
    }
  }

  function openEdit() {
    if (!listing) return;
    setFormTitle(listing.title ?? '');
    setFormPrice(String(listing.price ?? ''));
    setFormDescription(listing.description ?? '');
    setFormCity(listing.city ?? '');
    setEditOpen(true);
  }

  async function saveEdit() {
    if (!listing) return;
    if (!formTitle.trim()) {
      toast.error('Введите название объявления');
      return;
    }
    const price = Number(formPrice.replace(',', '.'));
    if (!Number.isFinite(price) || price < 0) {
      toast.error('Некорректная цена');
      return;
    }
    setSaving(true);
    try {
      const updated = await updateListing(listing.id, {
        title: formTitle.trim(),
        price,
        description: formDescription.trim(),
        city: formCity.trim(),
      });
      setListing(updated);
      setEditOpen(false);
      toast.success(
        updated.status === 'pending'
          ? 'Сохранено. Объявление отправлено на повторную проверку'
          : 'Объявление обновлено'
      );
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось сохранить объявление'));
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!listing) return;
    setDeleting(true);
    try {
      await deleteListing(listing.id);
      toast.success('Объявление удалено');
      navigate('/');
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось удалить объявление'));
      setDeleting(false);
    }
  }

  if (loading) {
    return (
      <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
        <div />
      </AppLayout>
    );
  }

  if (!listing) {
    return (
      <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
        <div className="ok-empty-state">
          <Flag size={42} />
          <h3>Объявление не найдено</h3>
          <p>Возможно, оно было удалено или заблокировано.</p>
          <button type="button" className="btn btn-primary" onClick={() => navigate('/')}>
            На главную
          </button>
        </div>
      </AppLayout>
    );
  }

  const seller = listing.profiles;
  const isOwner = user?.id === listing.user_id;
  const canRevealSensitive = isOwner || isAdmin;
  const images = listing.images ?? [];
  const parsedVideo = listing.video_url ? getVideoEmbed(listing.video_url) : null;
  // Не создаём iframe, если хост запрещён CSP (иначе браузер всё равно его
  // заблокирует, а в консоли будет securitypolicyviolation).
  const video =
    parsedVideo && (parsedVideo.kind !== 'iframe' || canLoadExternal(parsedVideo.src))
      ? parsedVideo
      : null;
  const cat = listing.categories;
  // В карточке показываем только разрешённые администратором характеристики.
  const visibleFilters = (listing.filters ?? []).filter((f) => f.show_in_card !== false);
  const sensitiveEntries = Object.entries(listing.sensitive ?? {});

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
      <Breadcrumbs
        items={[
          ...(cat ? [{ label: cat.name, path: `/category/${cat.slug}` }] : []),
          { label: listing.title },
        ]}
      />

      <div className="ok-detail">
        <div className="ok-detail-main">
          <div className="ok-detail-gallery">
            {images[currentImg] ? (
              <img src={images[currentImg]} alt={listing.title} />
            ) : (
              <span className="ok-empty-image">
                <Tag size={42} />
              </span>
            )}

            {images.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => setCurrentImg((currentImg - 1 + images.length) % images.length)}
                  aria-label="Предыдущее фото"
                  className="ok-gallery-nav prev"
                >
                  <ChevronLeft />
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentImg((currentImg + 1) % images.length)}
                  aria-label="Следующее фото"
                  className="ok-gallery-nav next"
                >
                  <ChevronRight />
                </button>
                <div className="ok-gallery-count">
                  {currentImg + 1} / {images.length}
                </div>
              </>
            )}
          </div>

          {images.length > 1 && (
            <div className="ok-thumbs">
              {images.map((img, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setCurrentImg(i)}
                  aria-label={`Фото ${i + 1}`}
                  className={cn('ok-thumb', i === currentImg && 'active')}
                >
                  <img src={img} alt="" />
                </button>
              ))}
            </div>
          )}

          {video && (
            <div className="ok-panel" style={{ padding: 0, overflow: 'hidden' }}>
              {video.kind === 'iframe' ? (
                <iframe
                  src={video.src}
                  style={{ width: '100%', aspectRatio: '16 / 9', display: 'block', border: 0 }}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                  title={`Видео: ${listing.title}`}
                />
              ) : (
                <video
                  src={video.src}
                  controls
                  playsInline
                  preload="metadata"
                  style={{ width: '100%', aspectRatio: '16 / 9', display: 'block', background: '#000' }}
                  aria-label={`Видео: ${listing.title}`}
                />
              )}
            </div>
          )}

          <div className="ok-panel">
            <h2 className="ok-detail-heading">Описание</h2>
            <p className="ok-detail-description">{listing.description}</p>
          </div>

          <div className="ok-panel">
            <h2 className="ok-detail-heading">Детали</h2>
            <dl className="ok-detail-dl">
              <DetailRow icon={<MapPin size={16} />} label="Город" value={listing.city} />
              {listing.district && (
                <DetailRow icon={<MapPin size={16} />} label="Район" value={listing.district} />
              )}
              {cat && <DetailRow icon={<Tag size={16} />} label="Категория" value={cat.name} />}
              {listing.condition && (
                <DetailRow
                  icon={<Tag size={16} />}
                  label="Состояние"
                  value={getConditionLabel(listing.condition)}
                />
              )}
              <DetailRow icon={<Clock size={16} />} label="Размещено" value={formatDate(listing.created_at)} />
              <DetailRow icon={<Eye size={16} />} label="Просмотры" value={String(listing.views_count)} />
            </dl>

            {(visibleFilters.length > 0 || sensitiveEntries.length > 0) && (
              <>
                <h2 className="ok-detail-heading" style={{ marginTop: 22 }}>
                  Параметры
                </h2>
                <dl className="ok-detail-dl">
                  {visibleFilters.map((f) => (
                    <DetailRow
                      key={`${f.id}-${f.value}`}
                      icon={<Tag size={16} />}
                      label={f.label}
                      value={
                        f.type === 'range' || f.type === 'number'
                          ? `${f.value_label}${f.unit ? ` ${f.unit}` : ''}`
                          : f.value_label
                      }
                    />
                  ))}
                  {sensitiveEntries.map(([key, secret]) => (
                    <DetailRow
                      key={`sensitive-${key}`}
                      icon={<Shield size={16} />}
                      label={secret.label}
                      value={
                        canRevealSensitive || !secret.masked
                          ? secret.value
                          : 'Скрыто (доступно продавцу после сделки)'
                      }
                    />
                  ))}
                </dl>
                {!canRevealSensitive && sensitiveEntries.length > 0 && (
                  <p className="ok-muted" style={{ fontSize: 12, marginTop: 8 }}>
                    Защищённые данные не раскрываются покупателям.
                  </p>
                )}
              </>
            )}
          </div>

        </div>

        <aside className="ok-detail-side">
          <div className="ok-panel">
            <div className="ok-detail-badges">
              <span className={cn('badge', getStatusColor(listing.status))}>
                {getStatusLabel(listing.status)}
              </span>
              {listing.condition && (
                <span className="badge">{getConditionLabel(listing.condition)}</span>
              )}
              {listing.is_featured && <span className="badge badge-vip">VIP</span>}
              <span className="badge">
                {listing.company_id ? 'Компания' : 'Частное объявление'}
              </span>
            </div>

            <h1 className="ok-detail-title">{listing.title}</h1>
            <div className="ok-detail-price">
              {Number(listing.old_price) > Number(listing.price) && (
                <span className="ok-price-old">{formatPrice(Number(listing.old_price), listing.currency)}</span>
              )}
              {formatPrice(listing.price, listing.currency)}
            </div>

            {isOwner ? (
              <div className="ok-detail-actions">
                <p className="ok-muted">Это ваше объявление.</p>
                <button type="button" className="btn btn-outline" onClick={openEdit}>
                  Редактировать
                </button>
                <button type="button" className="btn btn-danger" onClick={() => setDeleteOpen(true)}>
                  <Trash2 size={16} />
                  Удалить
                </button>
                <button type="button" className="btn btn-primary" onClick={() => navigate(`/promote/${listing.id}`)}>
                  Продвинуть
                </button>
                {changes.length > 0 && (
                  <details className="ok-detail-history">
                    <summary>История изменений ({changes.length})</summary>
                    <ul>
                      {changes.map((c) => (
                        <li key={c.id}>
                          <span className="ok-muted">{formatDate(c.created_at)}</span>
                          {c.action === 'price' ? (
                            <>
                              {' '}Цена: <s>{formatPrice(Number(c.old_value?.price ?? 0), listing.currency)}</s>
                              {' → '}
                              <strong>{formatPrice(Number(c.new_value?.price ?? 0), listing.currency)}</strong>
                            </>
                          ) : (
                            <>
                              {' '}Статус: {getStatusLabel(String(c.old_value?.status ?? ''))}
                              {' → '}
                              {getStatusLabel(String(c.new_value?.status ?? ''))}
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            ) : (
              <div className="ok-detail-actions">
                <button type="button" className="btn btn-primary" onClick={startChat}>
                  <MessageSquare size={18} />
                  Написать продавцу
                </button>
                <button type="button" className="btn btn-tonal" onClick={() => setShowPhone(true)}>
                  <Phone size={18} />
                  Показать телефон
                </button>
                {showPhone && !listing.hide_phone && listing.phone && (
                  <a href={`tel:${listing.phone}`} className="ok-phone-reveal">
                    {listing.phone}
                  </a>
                )}
                {listing.hide_phone && showPhone && (
                  <p className="ok-muted">Продавец скрыл номер телефона. Напишите в чат.</p>
                )}
                <button
                  type="button"
                  onClick={toggleFav}
                  aria-pressed={isFav}
                  className={cn('btn btn-outline', isFav && 'ok-fav-active')}
                >
                  <Heart size={18} fill={isFav ? 'currentColor' : 'none'} />
                  {isFav ? 'В избранном' : 'Добавить в избранное'}
                </button>
              </div>
            )}

            <div className="ok-detail-subactions">
              <button type="button" className="ok-text-btn" onClick={shareListing}>
                <Share2 size={16} /> Поделиться
              </button>
              <ReportButton
                targetType="listing"
                targetId={listing.id}
                label="Пожаловаться на объявление"
                variant="text"
              />
            </div>
          </div>

          {seller && (
            <div className="ok-panel">
              <h3 className="ok-detail-heading">Продавец</h3>
              <button
                type="button"
                onClick={() => navigate(`/store/${seller.id}`)}
                className="ok-seller"
              >
                <span className="ok-avatar">
                  {seller.business_logo ? (
                    <img src={seller.business_logo} alt="" />
                  ) : (
                    seller.name?.[0] ?? '?'
                  )}
                </span>
                <span className="min-w-0">
                  <strong>{seller.business_name || seller.name}</strong>
                  <small>
                    <Clock size={12} /> С {formatDate(seller.created_at)}
                  </small>
                </span>
              </button>
              {seller.role === 'business' && (
                <p className="ok-detail-business">
                  <Store size={14} /> Бизнес-аккаунт
                </p>
              )}
              {seller.is_blocked && <p className="ok-detail-blocked">Аккаунт заблокирован</p>}
            </div>
          )}

          <div className="ok-safety">
            <div className="ok-safety-head">
              <Shield size={18} />
              <strong>Как не попасть на мошенника</strong>
            </div>
            <ul>
              <li>Проверяйте товар при встрече</li>
              <li>Не переводите предоплату незнакомцам</li>
              <li>Не сообщайте коды из SMS</li>
            </ul>
          </div>

          <ModuleSlot name="listing_page" fallback={null} />
        </aside>
      </div>

      {sellerListings.length > 0 && (
        <section className="ok-section">
          <div className="ok-section-heading">
            <h2>Другие объявления продавца</h2>
          </div>
          <div className="ok-listing-grid">
            {sellerListings.map((l) => (
              <ListingCard key={l.id} listing={l} />
            ))}
          </div>
        </section>
      )}

      {similarListings.length > 0 && (
        <section className="ok-section">
          <div className="ok-section-heading">
            <h2>Похожие объявления</h2>
          </div>
          <div className="ok-listing-grid">
            {similarListings.map((l) => (
              <ListingCard key={l.id} listing={l} />
            ))}
          </div>
        </section>
      )}

      {listing.company_id && (
        <section className="ok-section">
          <ReviewsSection targetType="listing" targetId={listing.id} />
        </section>
      )}

      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Редактировать объявление" size="md">
        <label className="label">Название</label>
        <input
          className="input mb-3"
          value={formTitle}
          onChange={(e) => setFormTitle(e.target.value)}
          maxLength={200}
        />
        <label className="label">Цена, ₽</label>
        <input
          className="input mb-3"
          value={formPrice}
          onChange={(e) => setFormPrice(e.target.value)}
          inputMode="decimal"
        />
        <label className="label">Город</label>
        <input
          className="input mb-3"
          value={formCity}
          onChange={(e) => setFormCity(e.target.value)}
          maxLength={120}
        />
        <label className="label">Описание</label>
        <textarea
          className="input mb-3 resize-none"
          rows={5}
          value={formDescription}
          onChange={(e) => setFormDescription(e.target.value)}
          maxLength={10000}
        />
        <p className="ok-muted" style={{ fontSize: 12, marginBottom: 12 }}>
          После изменения содержимого объявление может уйти на повторную проверку модератором.
        </p>
        <div className="flex gap-2">
          <button type="button" className="btn btn-outline flex-1" onClick={() => setEditOpen(false)} disabled={saving}>
            Отмена
          </button>
          <button type="button" className="btn btn-primary flex-1" onClick={saveEdit} disabled={saving}>
            {saving ? 'Сохранение…' : 'Сохранить'}
          </button>
        </div>
      </Modal>

      <Modal open={deleteOpen} onClose={() => setDeleteOpen(false)} title="Удалить объявление?" size="sm">
        <p style={{ fontSize: 14, lineHeight: 1.6, marginBottom: 16 }}>
          Объявление будет удалено навсегда, вместе с ним пропадут избранное и связанные отзывы.
          Действие необратимо.
        </p>
        <div className="flex gap-2">
          <button type="button" className="btn btn-outline flex-1" onClick={() => setDeleteOpen(false)} disabled={deleting}>
            Отмена
          </button>
          <button type="button" className="btn btn-danger flex-1" onClick={confirmDelete} disabled={deleting}>
            {deleting ? 'Удаление…' : 'Удалить'}
          </button>
        </div>
      </Modal>

    </AppLayout>
  );
}

type VideoSource =
  | { kind: 'iframe'; src: string }
  | { kind: 'file'; src: string };

/**
 * Разрешаем только известные видео-хосты и собственные /uploads/*.mp4|webm.
 * Итоговый src собирается из проверенных частей URL — пользовательская строка
 * целиком в iframe/video никогда не подставляется.
 */
function getVideoEmbed(rawUrl: string): VideoSource | null {
  const value = rawUrl.trim();
  if (!value) return null;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  let url: URL;
  try {
    url = new URL(value, origin || undefined);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;

  const host = url.hostname.toLowerCase();

  // Собственное видео: обычный <video> вместо стороннего iframe.
  if (/^\/uploads\/[A-Za-z0-9._/-]+\.(mp4|webm)$/i.test(url.pathname)) {
    const isRelative = value.startsWith('/');
    if (isRelative || (origin && url.origin === origin)) {
      return { kind: 'file', src: url.pathname };
    }
  }

  // Внешние встраивания — только https и только из whitelist.
  if (url.protocol !== 'https:') return null;
  const idFrom = (re: RegExp) => url.pathname.match(re)?.[1] ?? '';

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const id = idFrom(/^\/([A-Za-z0-9_-]{11})(?:\/|$)/);
    if (id) return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${id}` };
  }
  if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host)) {
    const id =
      url.pathname === '/watch'
        ? (url.searchParams.get('v') ?? '')
        : idFrom(/^\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{11})(?:\/|$)/);
    if (/^[A-Za-z0-9_-]{11}$/.test(id)) {
      return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${id}` };
    }
  }
  if (['vk.com', 'www.vk.com', 'm.vk.com', 'vk.ru'].includes(host)) {
    const m = url.pathname.match(/\/video(-?\d+)_(\d+)/);
    if (m) return { kind: 'iframe', src: `https://vk.com/video_ext.php?oid=${m[1]}&id=${m[2]}` };
  }
  if (['rutube.ru', 'www.rutube.ru', 'm.rutube.ru'].includes(host)) {
    const id = idFrom(/^\/video(?:embed)?\/([A-Za-z0-9_-]+)/);
    if (id) return { kind: 'iframe', src: `https://rutube.ru/play/embed/${id}/` };
  }
  if (['ok.ru', 'www.ok.ru', 'm.ok.ru'].includes(host)) {
    const id = idFrom(/^\/video(?:embed)?\/([A-Za-z0-9_-]+)/);
    if (id) return { kind: 'iframe', src: `https://ok.ru/videoembed/${id}` };
  }
  if (host === 't.me') {
    const m = url.pathname.match(/^\/([A-Za-z0-9_]{4,32})\/(\d+)\/?$/);
    if (m) return { kind: 'iframe', src: `https://t.me/${m[1]}/${m[2]}?embed=1` };
  }
  return null;
}

function DetailRow({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="ok-detail-row">
      <span className="ok-detail-row-icon">{icon}</span>
      <span className="ok-muted">{label}</span>
      <span>{value}</span>
    </div>
  );
}
