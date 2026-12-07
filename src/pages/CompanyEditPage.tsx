import type { LegacyAny, LegacyAnyArray } from '@/lib/legacyTypes';
import { useEffect, useState, useCallback } from 'react';
import { Store, Upload, Plus, X, Save, ChevronDown, Trash2, Eye, Pin, Users, UserPlus, Crown, Trash as TrashIcon, Gavel, MessageSquare, Wallet, LayoutList, FileText, Building2, Package, TrendingUp, User as UserIcon, Check, BarChart3 } from 'lucide-react';
import { AppLayout } from '@/components/AppLayout';
import { Breadcrumbs } from '@/components/Breadcrumbs';
import { OkModal } from '@/components/ui/OkModal';
import { toast } from '@/components/Toast';
import { useSEO } from '@/lib/seo';
import { navigate } from '@/lib/router';
import { useAuth } from '@/lib/auth';
import { slugify, cn, formatPrice, formatDate, formatExpiryDate, getStatusLabel, getStatusColor } from '@/lib/utils';
import { fetchUserCompany, fetchCompanyStories, fetchCompanyPosts, fetchCompanySubscriberCount, fetchCompanyListings, createCompany, updateCompany, createStory as createStoryApi, deleteStory as deleteStoryApi, setCompanyShopOutOfStock, createPost as createPostApi, updatePost as updatePostApi, togglePostPin as togglePostPinApi, deletePost as deletePostApi, uploadFile as uploadFileApi, fetchMyCompanies as getMyCompanies, fetchServices, fetchCompanyServices, buyCompanyService, getStoryInfo, getCompanyAnalytics } from '@/lib/api';

import type {
  Company, CompanyStory, CompanyPost, Listing, SiteSettings, Category, SocialLink,
  PaidService, CompanyServiceOrder,
} from '@/lib/types';
import type { CompanyActivityEvent } from '@/lib/api';

interface CompanyEditPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (q: string, c: string) => void;
}

const DAYS = [
  { key: 'mon', label: 'Пн' }, { key: 'tue', label: 'Вт' }, { key: 'wed', label: 'Ср' },
  { key: 'thu', label: 'Чт' }, { key: 'fri', label: 'Пт' }, { key: 'sat', label: 'Сб' },
  { key: 'sun', label: 'Вс' },
];

export function CompanyEditPage({ settings, categories, onSearch }: CompanyEditPageProps) {
  const { user, profile, refreshProfile } = useAuth();
  const [company, setCompany] = useState<Company | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [section, setSection] = useState<'profile' | 'stories' | 'posts' | 'listings' | 'auctions' | 'messages' | 'members' | 'services' | 'stats' | 'activity'>('profile');
  const [menuOpen, setMenuOpen] = useState(false);

  // form fields
  const [name, setName] = useState('');
  const [logo, setLogo] = useState('');
  const [cover, setCover] = useState('');
  const [description, setDescription] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [address, setAddress] = useState('');
  const [workingHours, setWorkingHours] = useState<Record<string, string>>({});
  const [socialLinks, setSocialLinks] = useState<SocialLink[]>([]);
  const [isActive, setIsActive] = useState(true);

  // stories/posts
  const [stories, setStories] = useState<CompanyStory[]>([]);
  /** Шопс, для которого сейчас идёт запрос — гандикап переключателя. */
  const [busyStoryId, setBusyStoryId] = useState<string | null>(null);
  const [posts, setPosts] = useState<CompanyPost[]>([]);
  const [stats, setStats] = useState({ subscribers: 0, listings: 0, storyViews: 0, postViews: 0 });
  const [listings, setListings] = useState<Listing[]>([]);
  const [storyInfo, setStoryInfo] = useState<{ free_limit: number; free_used: number; free_remaining: number; price_after_free: number } | null>(null);
  const [analytics, setAnalytics] = useState<LegacyAny>(null);
  const [analyticsPeriod, setAnalyticsPeriod] = useState('month');
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);

  // story form
  const [storyUrl, setStoryUrl] = useState('');
  const [, setStoryIsVideo] = useState(true);
  const [storyCaption, setStoryCaption] = useState('');
  const [storyDuration, setStoryDuration] = useState(24);
  // Привязка товара — карточка под видео в ленте.
  const [storyListingId, setStoryListingId] = useState('');

  // post form
  const [postTitle, setPostTitle] = useState('');
  const [postContent, setPostContent] = useState('');
  const [postImages, setPostImages] = useState<string[]>([]);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);

  const [deleteStoryId, setDeleteStoryId] = useState<string | null>(null);
  const [deletePostId, setDeletePostId] = useState<string | null>(null);
  const [isOwner, setIsOwner] = useState(false);

  useSEO({ title: `Редактирование компании — ${settings?.site_name ?? 'Объявления'}`, noindex: true });

  const load = useCallback(async () => {
    if (!user) return;
    // Сначала пробуем компании, где пользователь — владелец ИЛИ модератор (/my).
    let c: Company | null = null;
    try {
      const mine = await getMyCompanies();
      if (mine.length > 0) {
        c = {
          id: mine[0].id, user_id: mine[0].user_id, name: mine[0].name, slug: mine[0].slug,
          logo: mine[0].logo ?? '', cover_image: mine[0].cover_image ?? '',
          description: '', phone: '', email: '', website: '', social_links: [], address: '',
          working_hours: {}, rating: mine[0].rating ?? 0, reviews_count: 0,
          is_verified: !!mine[0].is_verified, is_active: !!mine[0].is_active,
          status: mine[0].status, created_at: '', updated_at: '',
        };
      }
    } catch {
      c = null;
    }
    if (!c) {
      c = await fetchUserCompany();
    }
    if (c) {
      setCompany(c);
      setIsOwner(c.user_id === user.id);
      setName(c.name); setLogo(c.logo); setCover(c.cover_image);
      setDescription(c.description); setPhone(c.phone); setEmail(c.email);
      setWebsite(c.website); setAddress(c.address);
      setWorkingHours(c.working_hours || {});
      setSocialLinks(c.social_links || []);
      setIsActive(c.is_active);

      const [s, p, sub, lst, si] = await Promise.all([
        fetchCompanyStories(c.id),
        fetchCompanyPosts(c.id),
        fetchCompanySubscriberCount(c.id),
        fetchCompanyListings(c.id),
        getStoryInfo().catch(() => null),
      ]);
      setStories(s); setPosts(p);
      setListings(lst);
      setStoryInfo(si);
      setStats({
        subscribers: sub,
        listings: lst.length,
        storyViews: s.reduce((sum, x) => sum + x.views, 0),
        postViews: p.reduce((sum, x) => sum + x.views, 0),
      });
    }
    setLoading(false);
  }, [user]);

  useEffect(() => { load(); }, [load]);

  // Load analytics when period changes
  useEffect(() => {
    if (!company || section !== 'stats') return;
    let cancelled = false;
    setLoadingAnalytics(true);
    getCompanyAnalytics(company.id, analyticsPeriod)
      .then((data) => { if (!cancelled) setAnalytics(data); })
      .catch(() => { if (!cancelled) setAnalytics(null); })
      .finally(() => { if (!cancelled) setLoadingAnalytics(false); });
    return () => { cancelled = true; };
  }, [company, section, analyticsPeriod]);

  async function uploadFile(file: File): Promise<string> {
    return uploadFileApi(file);
  }

  async function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await uploadFile(file);
      setLogo(url);
      toast.success('Логотип загружен');
    } catch { toast.error('Ошибка загрузки'); }
  }

  async function handleCoverUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await uploadFile(file);
      setCover(url);
      toast.success('Обложка загружена');
    } catch { toast.error('Ошибка загрузки'); }
  }

    function getVideoDuration(file: File): Promise<number> {
    return new Promise((resolve, reject) => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.onloadedmetadata = () => {
        URL.revokeObjectURL(video.src);
        resolve(video.duration);
      };
      video.onerror = () => {
        URL.revokeObjectURL(video.src);
        reject(new Error('Не удалось прочитать видео'));
      };
      video.src = URL.createObjectURL(file);
    });
  }

  async function handleStoryUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !company) return;
    const isVideo = file.type.startsWith('video/');
    if (!isVideo) { toast.error('В файле должен быть видео-формат'); return; }
    // Проверка длительности видео (макс. 3 минуты = 180 сек)
    try {
      const duration = await getVideoDuration(file);
      if (duration > 180) {
        toast.error(`Видео слишком длинное: ${Math.round(duration)} сек. Максимум 3 минуты (180 сек).`);
        return;
      }
    } catch {
      // Если не удалось проверить длительность — пропускаем проверку
    }
    try {
      const url = await uploadFile(file);
      setStoryUrl(url);
      setStoryIsVideo(true);
    } catch { toast.error('Ошибка загрузки'); }
  }

  async function handlePostImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    try {
      const urls = await Promise.all(files.map(f => uploadFile(f)));
      setPostImages([...postImages, ...urls]);
    } catch { toast.error('Ошибка загрузки'); }
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !name.trim()) { toast.error('Введите название компании'); return; }
    setSaving(true);
    const slug = slugify(name);

    try {
      if (company) {
        await updateCompany(company.id, {
          name: name.trim(), logo, cover_image: cover, description, phone, email,
          website, address, working_hours: workingHours, social_links: socialLinks,
          is_active: isActive,
        });
        setSaving(false);
        toast.success('Профиль компании обновлён');
        load();
      } else {
        const created = await createCompany({
          name: name.trim(), slug, logo, cover_image: cover, description, phone, email,
          website, address, working_hours: workingHours, social_links: socialLinks,
        });
        setSaving(false);
        toast.success('Компания отправлена на модерацию');
        if (profile?.role !== 'business') {
          refreshProfile();
        }
        setCompany(created);
        navigate('/dashboard/company');
      }
    } catch (err: LegacyAny) {
      setSaving(false);
      toast.error(err?.message ?? 'Ошибка');
    }
  }

  async function createStory() {
    if (!company || !storyUrl) { toast.error('Загрузите медиа'); return; }
    const expiresAt = new Date(Date.now() + storyDuration * 60 * 60 * 1000).toISOString();
    try {
      const result = await createStoryApi(company.id, {
        media_url: storyUrl, media_type: 'video',
        caption: storyCaption, expires_at: expiresAt,
        listing_id: storyListingId || undefined,
      });
      if (result.charged > 0) {
        toast.success(`Шопс добавлен. Списано ${result.charged} ₽`);
      } else {
        toast.success(`Шопс добавлен (бесплатно). Осталось ${result.free_remaining} бесплатных`);
      }
      setStoryUrl(''); setStoryCaption(''); setStoryIsVideo(false); setStoryListingId('');
      load();
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Ошибка');
    }
  }

  async function deleteStory() {
    if (!deleteStoryId) return;
    try {
      await deleteStoryApi(deleteStoryId);
      setDeleteStoryId(null);
      toast.success('Шопс удалён');
      load();
    } catch (err: LegacyAny) {
      setDeleteStoryId(null);
      toast.error(err?.message ?? 'Ошибка');
    }
  }

  /**
   * Пометить шопс «Нет в наличии» или вернуть товар.
   *
   * Оптимистично: переключатель отрабатывает сразу, а при отказе
   * сервера (нет прав или у шопса не оказалось товара) состояние
   * возвращается назад и показывается причина.
   */
  async function toggleOutOfStock(s: CompanyStory, outOfStock: boolean) {
    if (!company || busyStoryId) return;

    setBusyStoryId(s.id);
    setStories(stories.map((x) => (x.id === s.id ? { ...x, is_out_of_stock: outOfStock } : x)));
    try {
      await setCompanyShopOutOfStock(company.id, s.id, outOfStock);
      toast.success(outOfStock ? 'Товар помечен «Нет в наличии»' : 'Товар снова в наличии');
    } catch (err: LegacyAny) {
      setStories(stories.map((x) => (x.id === s.id ? { ...x, is_out_of_stock: !outOfStock } : x)));
      toast.error(err?.message ?? 'Не удалось изменить статус');
    } finally {
      setBusyStoryId(null);
    }
  }

  async function savePost() {
    if (!company || !postContent.trim()) { toast.error('Введите текст поста'); return; }
    try {
      if (editingPostId) {
        await updatePostApi(company.id, editingPostId, {
          title: postTitle.trim() || 'Пост',
          content: postContent.trim(),
          media_urls: postImages,
        });
        toast.success('Пост обновлён');
      } else {
        await createPostApi(company.id, {
          title: postTitle.trim() || 'Пост',
          content: postContent.trim(),
          media_urls: postImages,
        });
        toast.success('Пост создан');
      }
      setPostTitle(''); setPostContent(''); setPostImages([]); setEditingPostId(null);
      load();
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Ошибка');
    }
  }

  function editPost(p: CompanyPost) {
    setEditingPostId(p.id);
    setPostTitle(p.title); setPostContent(p.content); setPostImages(p.media_urls || []);
    setSection('posts');
  }

  async function deletePost() {
    if (!deletePostId || !company) return;
    try {
      await deletePostApi(company.id, deletePostId);
      setDeletePostId(null);
      toast.success('Пост удалён');
      load();
    } catch (err: LegacyAny) {
      setDeletePostId(null);
      toast.error(err?.message ?? 'Ошибка');
    }
  }

  async function togglePin(post: CompanyPost) {
    if (!company) return;
    try {
      await togglePostPinApi(company.id, post.id);
      load();
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Ошибка');
    }
  }

  if (loading) {
    return (
      <AppLayout settings={settings} categories={categories} onSearch={onSearch} hideFooter>
        <div className="mx-auto max-w-5xl px-4 py-6">
          <div className="skeleton" style={{ height: 260, borderRadius: 20 }} />
        </div>
      </AppLayout>
    );
  }

  const sections = [
    { key: 'profile', label: 'Профиль', icon: Store },
    { key: 'stories', label: 'Шопсы', icon: Eye },
    { key: 'posts', label: 'Посты', icon: FileText },
    { key: 'listings', label: 'Объявления', icon: LayoutList },
    { key: 'auctions', label: 'Аукционы', icon: Gavel },
    { key: 'messages', label: 'Сообщения', icon: MessageSquare },
    ...(isOwner ? [{ key: 'members' as const, label: 'Сотрудники', icon: Users }] : []),
    { key: 'activity' as const, label: 'Активность', icon: TrendingUp },
    ...(isOwner ? [{ key: 'services' as const, label: 'Платные услуги', icon: Wallet }] : []),
    { key: 'stats', label: 'Аналитика', icon: BarChart3 },
  ];

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch} hideFooter>
      <div className="mx-auto max-w-5xl px-4 py-4 sm:py-6">
        <Breadcrumbs items={[
          { label: 'Личный кабинет', path: '/dashboard' },
          { label: 'Кабинет компании' },
        ]} />

        {/* Заголовок кабинета компании */}
        <div className="ok-page-head" style={{ alignItems: 'center', marginTop: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
            <span
              style={{
                width: 56,
                height: 56,
                flexShrink: 0,
                display: 'grid',
                placeItems: 'center',
                borderRadius: 18,
                overflow: 'hidden',
                background: 'var(--primary-container)',
                color: 'var(--on-container)',
                fontSize: 20,
                fontWeight: 700,
              }}
            >
              {company?.logo ? (
                <img src={company.logo} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : (
                <Building2 size={24} />
              )}
            </span>
            <div style={{ minWidth: 0 }}>
              <h1 style={{ fontSize: 26, display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap' }}>
                {company ? company.name : 'Создание компании'}
                {company?.status === 'pending' && <span className="badge">На модерации</span>}
                {company?.status === 'active' && (
                  <span
                    className="badge"
                    style={{ background: 'color-mix(in srgb, var(--success) 18%, transparent)', color: 'var(--success)' }}
                  >
                    Активна
                  </span>
                )}
              </h1>
              <p>
                {company
                  ? company.status === 'pending'
                    ? 'Компания отправлена на модерацию — обычно до часа'
                    : 'Кабинет компании'
                  : 'Заполните данные для создания'}
              </p>
            </div>
          </div>
          <div className="ok-toolbar">
            <button type="button" onClick={() => navigate('/dashboard')} className="btn btn-outline">
              <UserIcon size={16} /> Личный кабинет
            </button>
            {company && (
              <button
                type="button"
                onClick={() => navigate(`/company/${company.slug}`)}
                className="btn btn-primary"
              >
                <Eye size={16} /> Открыть на сайте
              </button>
            )}
          </div>
        </div>

        <div
          className="ok-dash"
          style={company ? undefined : { gridTemplateColumns: '1fr' }}
        >
          {company && (
            <aside>
              <button
                type="button"
                className="ok-dash-select"
                onClick={() => setMenuOpen(true)}
                aria-haspopup="dialog"
              >
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {sections.find((s) => s.key === section)?.label ?? 'Разделы'}
                </span>
                <ChevronDown size={16} />
              </button>

              <nav className="ok-side-nav" aria-label="Разделы кабинета компании">
                {sections.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => setSection(s.key as typeof section)}
                    className={cn('ok-side-item', section === s.key && 'active')}
                  >
                    <s.icon size={17} />
                    <span>{s.label}</span>
                  </button>
                ))}
              </nav>
            </aside>
          )}

          <div style={{ minWidth: 0 }}>

        {/* Profile section */}
        {section === 'profile' && (
          <form onSubmit={saveProfile} className="space-y-5">
            <div className="ok-panel">
              <h2 className="mb-4 text-lg font-bold text-cream-50">Основная информация</h2>

              {/* Logo + Cover */}
              <div className="mb-4 space-y-3">
                <div>
                  <label className="label">Логотип</label>
                  <div className="flex items-center gap-3">
                    <div className="h-20 w-20 overflow-hidden rounded-xl border border-white/10 bg-ink-800/60">
                      {logo ? <img src={logo} alt="" className="h-full w-full object-cover" /> : (
                        <div className="flex h-full w-full items-center justify-center text-cream-100/40"><Store size={24} /></div>
                      )}
                    </div>
                    <label className="btn btn-outline cursor-pointer">
                      <Upload size={16} /> Загрузить
                      <input type="file" accept="image/*" className="hidden" onChange={handleLogoUpload} />
                    </label>
                  </div>
                </div>
                <div>
                  <label className="label">Обложка</label>
                  <div className="flex items-center gap-3">
                    <div className="h-24 w-40 overflow-hidden rounded-xl border border-white/10 bg-ink-800/60">
                      {cover ? <img src={cover} alt="" className="h-full w-full object-cover" /> : (
                        <div className="flex h-full w-full items-center justify-center text-cream-100/40"><Store size={24} /></div>
                      )}
                    </div>
                    <label className="btn btn-outline cursor-pointer">
                      <Upload size={16} /> Загрузить
                      <input type="file" accept="image/*" className="hidden" onChange={handleCoverUpload} />
                    </label>
                  </div>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="label">Название *</label>
                  <input value={name} onChange={(e) => setName(e.target.value)} className="input" placeholder="Например: ТехноМир" required />
                </div>
                <div>
                  <label className="label">Телефон</label>
                  <input value={phone} onChange={(e) => setPhone(e.target.value)} className="input" placeholder="+7 900 000-00-00" />
                </div>
                <div>
                  <label className="label">Email</label>
                  <input value={email} onChange={(e) => setEmail(e.target.value)} className="input" placeholder="info@company.ru" />
                </div>
                <div>
                  <label className="label">Сайт</label>
                  <input value={website} onChange={(e) => setWebsite(e.target.value)} className="input" placeholder="https://company.ru" />
                </div>
              </div>
              <div className="mt-4">
                <label className="label">Адрес</label>
                <input value={address} onChange={(e) => setAddress(e.target.value)} className="input" placeholder="г. Москва, ул. Пример, 1" />
              </div>
              <div className="mt-4">
                <label className="label">Описание</label>
                <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} maxLength={5000}
                  className="input resize-none" placeholder="Расскажите о вашей компании..." />
                <p className="mt-1 text-xs text-cream-100/80">{description.length}/5000</p>
              </div>
            </div>

            {/* Working hours */}
            <div className="ok-panel">
              <h2 className="mb-4 text-lg font-bold text-cream-50">График работы</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
                {DAYS.map((d) => (
                  <div key={d.key}>
                    <label className="label">{d.label}</label>
                    <input
                      value={workingHours[d.key] ?? ''}
                      onChange={(e) => setWorkingHours({ ...workingHours, [d.key]: e.target.value })}
                      className="input"
                      placeholder="9-18 или closed"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Social links */}
            <div className="ok-panel">
              <h2 className="mb-4 text-lg font-bold text-cream-50">Соцсети</h2>
              <div className="space-y-2">
                {socialLinks.map((s, i) => (
                  <div key={i} className="flex gap-2">
                    <select
                      value={s.platform}
                      onChange={(e) => {
                        const links = [...socialLinks];
                        links[i] = { ...s, platform: e.target.value };
                        setSocialLinks(links);
                      }}
                      className="input w-32"
                    >
                      <option value="vk">VK</option>
                      <option value="telegram">Telegram</option>
                      <option value="instagram">Instagram</option>
                      <option value="youtube">YouTube</option>
                      <option value="facebook">Facebook</option>
                    </select>
                    <input
                      value={s.url}
                      onChange={(e) => {
                        const links = [...socialLinks];
                        links[i] = { ...s, url: e.target.value };
                        setSocialLinks(links);
                      }}
                      className="input flex-1"
                      placeholder="https://..."
                    />
                    <button type="button" onClick={() => setSocialLinks(socialLinks.filter((_, idx) => idx !== i))} className="btn btn-outline shrink-0">
                      <X size={16} />
                    </button>
                  </div>
                ))}
                <button type="button" onClick={() => setSocialLinks([...socialLinks, { platform: 'vk', url: '' }])} className="btn btn-outline">
                  <Plus size={16} /> Добавить
                </button>
              </div>
            </div>

            {/* Visibility */}
            <div className="ok-panel">
              <label className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="h-5 w-5 rounded border-white/20 text-gold-500 focus:ring-gold-500"
                />
                <span className="text-sm font-medium text-cream-100/80">Компания активна (видна пользователям)</span>
              </label>
            </div>

            <button type="submit" disabled={saving} className="btn btn-primary w-full sm:w-auto">
              <Save size={18} /> {saving ? 'Сохранение...' : company ? 'Сохранить изменения' : 'Создать компанию'}
            </button>
          </form>
        )}

        {/* Stories section */}
        {section === 'stories' && company && (
          <div className="space-y-5">
            <div className="ok-panel">
              <h2 className="mb-2 text-lg font-bold text-cream-50">Добавить шопс</h2>
              {storyInfo && (
                <p className="mb-4 text-sm text-cream-100/60">
                  Лимит: {storyInfo.free_remaining} бесплатных из {storyInfo.free_limit} в этом месяце
                  {storyInfo.free_remaining === 0 && (
                    <> • Далее <span className="font-bold text-gold-400">{storyInfo.price_after_free} ₽</span> за шопс</>
                  )}
                </p>
              )}
              {/* Товар — выбираем здесь, а не в карточке объявления */}
              <div className="mb-4">
                <label className="label">Товар для шопса</label>
                {listings.filter((l) => l.status === 'active').length === 0 ? (
                  <p className="rounded-xl border border-dashed border-white/10 px-3 py-3 text-center text-xs text-cream-100/50">
                    Нет активных объявлений
                  </p>
                ) : (
                  <div className="grid max-h-44 grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3">
                    {listings
                      .filter((l) => l.status === 'active')
                      .map((l) => {
                        const active = storyListingId === l.id;
                        const img = Array.isArray(l.images) && l.images.length ? l.images[0] : null;
                        return (
                          <button
                            key={l.id}
                            type="button"
                            onClick={() => setStoryListingId(active ? '' : l.id)}
                            className={cn(
                              'flex items-center gap-2 rounded-xl border p-1.5 text-left transition-colors',
                              active
                                ? 'border-gold-500/60 bg-gold-500/10'
                                : 'border-white/10 hover:border-white/25'
                            )}
                          >
                            <span className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-white/5">
                              {img ? (
                                <img src={img} alt="" className="h-full w-full object-cover" />
                              ) : (
                                <span className="flex h-full w-full items-center justify-center text-cream-100/30">
                                  <Package size={14} />
                                </span>
                              )}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium text-cream-50">{l.title}</span>
                              <span className="block text-[11px] font-semibold text-gold-400">{formatPrice(l.price)}</span>
                            </span>
                            {active && <span className="h-2 w-2 shrink-0 rounded-full bg-gold-400" />}
                          </button>
                        );
                      })}
                  </div>
                )}
              </div>
              <div className="mb-4">
                <label className="label">Видео</label>
                <div className="flex items-center gap-3">
                  <div className="h-20 w-16 overflow-hidden rounded-lg border border-white/10 bg-ink-800/60">
                    {storyUrl ? (
                      <video src={storyUrl} muted playsInline preload="metadata" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-cream-100/40"><Upload size={20} /></div>
                    )}
                  </div>
                  <label className="btn btn-outline cursor-pointer">
                    <Upload size={16} /> Загрузить
                    <input type="file" accept="video/*,.mp4,.webm,.mov,.ogg" className="hidden" onChange={handleStoryUpload} />
                  </label>
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="label">Подпись</label>
                  <input value={storyCaption} onChange={(e) => setStoryCaption(e.target.value)} className="input" placeholder="Необязательно" />
                </div>
                <div>
                  <label className="label">Длительность (часов)</label>
                  <select value={storyDuration} onChange={(e) => setStoryDuration(Number(e.target.value))} className="input">
                    <option value={6}>6 часов</option>
                    <option value={12}>12 часов</option>
                    <option value={24}>24 часа</option>
                    <option value={48}>48 часов</option>
                  </select>
                </div>
              </div>
              <button onClick={createStory} disabled={!storyUrl} className="btn btn-primary mt-4">
                <Plus size={18} /> Опубликовать
              </button>
            </div>

            <div className="ok-panel">
              <h2 className="mb-4 text-lg font-bold text-cream-50">Активные шопсы ({stories.length})</h2>
              {stories.length === 0 ? (
                <p className="text-sm text-cream-100/80">Нет активных шопсов</p>
              ) : (
                <div className="grid grid-cols-3 gap-3 sm:grid-cols-5 md:grid-cols-6">
                  {stories.map((s) => (
                    <div key={s.id} className="group relative">
                      <div className="aspect-[3/4] overflow-hidden rounded-lg border border-white/10">
                        <img src={s.media_url} alt="" className="h-full w-full object-cover" />
                        {s.is_out_of_stock && (
                          <span className="absolute left-1 top-1 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-coral-400">
                            Нет в наличии
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center justify-between text-xs text-cream-100/80">
                        <span className="flex items-center gap-0.5"><Eye size={11} /> {s.views}</span>
                        <span>{Math.round((new Date(s.expires_at).getTime() - Date.now()) / 3600000)}ч</span>
                      </div>

                      {/* Товар закончился: шопс остаётся витриной, карточка
                          товара помечается, а писать продавцу незачем.
                          Переключатель — только у тех, кто может управлять
                          шопсами: у остальных он был бы мёртвым. */}
                      <label className="mt-1.5 flex cursor-pointer items-center gap-1.5 text-[11px] text-cream-100/70">
                        <input
                          type="checkbox"
                          checked={!!s.is_out_of_stock}
                          disabled={busyStoryId === s.id}
                          onChange={(e) => toggleOutOfStock(s, e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-white/20 text-coral-500"
                        />
                        Нет в наличии
                      </label>

                      <button
                        onClick={() => setDeleteStoryId(s.id)}
                        className="absolute right-1 top-1 rounded-full bg-black/50 p-1 text-white opacity-0 transition-opacity group-hover:opacity-100"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Posts section */}
        {section === 'posts' && company && (
          <div className="space-y-5">
            <div className="ok-panel">
              <h2 className="mb-4 text-lg font-bold text-cream-50">{editingPostId ? 'Редактировать пост' : 'Новый пост'}</h2>
              <div className="space-y-3">
                <div>
                  <label className="label">Заголовок</label>
                  <input value={postTitle} onChange={(e) => setPostTitle(e.target.value)} className="input" placeholder="Заголовок поста" />
                </div>
                <div>
                  <label className="label">Текст</label>
                  <textarea value={postContent} onChange={(e) => setPostContent(e.target.value)} rows={4} className="input resize-none" placeholder="Текст публикации..." />
                </div>
                <div>
                  <label className="label">Изображения</label>
                  <div className="flex flex-wrap gap-2">
                    {postImages.map((url, i) => (
                      <div key={i} className="relative h-20 w-20 overflow-hidden rounded-lg border border-white/10">
                        <img src={url} alt="" className="h-full w-full object-cover" />
                        <button
                          type="button"
                          onClick={() => setPostImages(postImages.filter((_, idx) => idx !== i))}
                          className="absolute right-0 top-0 rounded-bl-lg bg-black/50 p-0.5 text-white"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ))}
                    <label className="flex h-20 w-20 cursor-pointer items-center justify-center rounded-lg border-2 border-dashed border-white/20 text-cream-100/60 hover:border-gold-400/50 hover:text-gold-400">
                      <Upload size={20} />
                      <input type="file" accept="image/*" multiple className="hidden" onChange={handlePostImageUpload} />
                    </label>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button onClick={savePost} disabled={!postContent.trim()} className="btn btn-primary">
                    {editingPostId ? 'Обновить' : 'Опубликовать'}
                  </button>
                  {editingPostId && (
                    <button onClick={() => { setEditingPostId(null); setPostTitle(''); setPostContent(''); setPostImages([]); }} className="btn btn-outline">
                      Отмена
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="ok-panel">
              <h2 className="mb-4 text-lg font-bold text-cream-50">Публикации ({posts.length})</h2>
              {posts.length === 0 ? (
                <p className="text-sm text-cream-100/80">Пока нет публикаций</p>
              ) : (
                <div className="space-y-3">
                  {posts.map((p) => (
                    <div key={p.id} className="flex gap-3 rounded-lg border border-white/10 p-3">
                      {p.media_urls?.[0] && (
                        <img src={p.media_urls[0]} alt="" className="h-16 w-16 shrink-0 rounded-lg object-cover" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          {p.is_pinned && <Pin size={12} className="text-amber-500" />}
                          <h3 className="truncate text-sm font-semibold text-cream-50">{p.title}</h3>
                        </div>
                        <p className="line-clamp-2 text-xs text-cream-100/80">{p.content}</p>
                        <p className="mt-1 flex items-center gap-2 text-xs text-cream-100/80">
                          <Eye size={11} /> {p.views}
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <button onClick={() => togglePin(p)} title="Закрепить" className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-cream-100/60 hover:bg-amber-500/10 hover:text-amber-300">
                          <Pin size={14} />
                        </button>
                        <button onClick={() => editPost(p)} title="Редактировать" className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-cream-100/60 hover:bg-gold-500/10 hover:text-gold-400">
                          <Plus size={14} />
                        </button>
                        <button onClick={() => setDeletePostId(p.id)} title="Удалить" className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-cream-100/60 hover:bg-coral-500/10 hover:text-coral-400">
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Listings section */}
        {section === 'listings' && company && <CompanyListingsSection listings={listings} />}

        {/* Auctions section */}
        {section === 'auctions' && company && <CompanyAuctionsSection company={company} />}

        {/* Messages section */}
        {section === 'messages' && company && <CompanyMessagesSection />}

        {/* Paid services section */}
        {section === 'services' && company && isOwner && <CompanyPaidServicesSection company={company} />}
        {section === 'activity' && company && <CompanyActivitySection company={company} />}

        {/* Members section */}
        {section === 'members' && company && isOwner && (
          <CompanyMembersSection companyId={company.id} />
        )}

        {/* Stats section — Analytics */}
        {section === 'stats' && company && (
          <div className="space-y-5">
            {/* Period selector */}
            <div className="flex items-center gap-2">
              <BarChart3 size={18} className="text-gold-500" />
              <span className="text-sm font-medium text-cream-100/80">Период:</span>
              {(['week', 'month', 'quarter'] as const).map((p) => (
                <button
                  key={p}
                  onClick={() => setAnalyticsPeriod(p)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                    analyticsPeriod === p ? 'bg-gold-500 text-ink-950' : 'bg-white/5 text-cream-100/60 hover:bg-white/10'
                  }`}
                >
                  {p === 'week' ? 'Неделя' : p === 'month' ? 'Месяц' : 'Квартал'}
                </button>
              ))}
            </div>

            {/* Basic stats */}
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <StatCard label="Подписчики" value={stats.subscribers} icon={<Plus size={20} />} />
              <StatCard label="Объявления" value={stats.listings} icon={<Store size={20} />} />
              <StatCard label="Просмотры шопсов" value={stats.storyViews} icon={<Eye size={20} />} />
              <StatCard label="Просмотры постов" value={stats.postViews} icon={<Eye size={20} />} />
            </div>

            {/* Analytics data */}
            {loadingAnalytics ? (
              <div className="ok-panel" style={{ textAlign: 'center', color: 'var(--muted)', fontSize: 13.5 }}>Загрузка аналитики...</div>
            ) : analytics ? (
              <>
                {/* Totals row */}
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
                  <StatCard label="Просмотры" value={analytics.totals.views} icon={<Eye size={20} />} />
                  <StatCard label="Контакты" value={analytics.totals.contacts} icon={<UserIcon size={20} />} />
                  <StatCard label="Избранное" value={analytics.totals.favorites} icon={<Crown size={20} />} />
                  <StatCard label="Сообщения" value={analytics.totals.messages} icon={<MessageSquare size={20} />} />
                  <StatCard label="Конверсия" value={analytics.totals.conversion} icon={<TrendingUp size={20} />} />
                </div>

                {/* Daily chart (text-based bar chart) */}
                {analytics.daily?.length > 0 && (
                  <div className="ok-panel">
                    <h3 className="mb-3 text-sm font-bold text-cream-50">Просмотры по дням</h3>
                    <div className="space-y-1">
                      {analytics.daily.slice(-14).map((d: LegacyAny) => {
                        const maxViews = Math.max(...analytics.daily.map((x: LegacyAny) => x.views || x.views_count || 0), 1);
                        const views = d.views || d.views_count || 0;
                        const pct = Math.round((views / maxViews) * 100);
                        return (
                          <div key={d.day || d.date} className="flex items-center gap-2 text-xs">
                            <span className="w-20 text-cream-100/60">{(d.day || d.date || '').slice(5)}</span>
                            <div className="h-4 flex-1 overflow-hidden rounded bg-white/5">
                              <div className="h-full rounded bg-gradient-to-r from-gold-500 to-coral-400" style={{ width: `${pct}%` }} />
                            </div>
                            <span className="w-10 text-right text-cream-100/80">{views}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Cities */}
                {analytics.cities?.length > 0 && (
                  <div className="ok-panel">
                    <h3 className="mb-3 text-sm font-bold text-cream-50">Города</h3>
                    <div className="flex flex-wrap gap-2">
                      {analytics.cities.map((c: LegacyAny) => (
                        <span key={c.city} className="rounded-lg bg-white/5 px-3 py-1.5 text-xs text-cream-100/80">
                          {c.city} <span className="text-gold-500">({c.cnt})</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <p className="text-xs text-cream-100/40">Объявлений в выборке: {analytics.listings_count}</p>
              </>
            ) : (
              <div className="ok-panel" style={{ textAlign: 'center', color: 'var(--muted)', fontSize: 13.5 }}>
                Подключите аналитику в разделе «Платные услуги» для подробной статистики
              </div>
            )}
          </div>
        )}
          </div>
        </div>
      </div>

      <OkModal open={menuOpen} onClose={() => setMenuOpen(false)} title="Разделы">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {sections.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => {
                setMenuOpen(false);
                setSection(s.key as typeof section);
              }}
              className={cn('ok-side-item', section === s.key && 'active')}
            >
              <s.icon size={18} />
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {s.label}
              </span>
            </button>
          ))}
        </div>
      </OkModal>

      <OkModal open={!!deleteStoryId} onClose={() => setDeleteStoryId(null)} title="Удалить шопс?">
        <p className="ok-muted" style={{ fontSize: 13.5, marginBottom: 16 }}>Шопс будет удалён навсегда.</p>
        <div className="ok-form-actions">
          <button type="button" onClick={() => setDeleteStoryId(null)} className="btn btn-outline">Отмена</button>
          <button type="button" onClick={deleteStory} className="btn btn-danger">Удалить</button>
        </div>
      </OkModal>

      <OkModal open={!!deletePostId} onClose={() => setDeletePostId(null)} title="Удалить пост?">
        <p className="ok-muted" style={{ fontSize: 13.5, marginBottom: 16 }}>Пост будет удалён навсегда.</p>
        <div className="ok-form-actions">
          <button type="button" onClick={() => setDeletePostId(null)} className="btn btn-outline">Отмена</button>
          <button type="button" onClick={deletePost} className="btn btn-danger">Удалить</button>
        </div>
      </OkModal>
    </AppLayout>
  );
}

function StatCard({ label, value, icon }: { label: string; value: number; icon: React.ReactNode }) {
  return (
    <div className="ok-panel">
      <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-gold-500/15 text-gold-400">{icon}</div>
      <p className="text-2xl font-bold text-cream-50">{value}</p>
      <p className="text-sm text-cream-100/80">{label}</p>
    </div>
  );
}

// =================== Объявления компании ===================
function CompanyListingsSection({ listings }: { listings: Listing[] }) {
  const typeLabels: Record<string, string> = { regular: 'Обычное', auction: 'Аукцион' };
  return (
    <div className="space-y-4">
      <div className="ok-panel flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-bold text-cream-50">Объявления компании ({listings.length})</h2>
          <p className="text-sm text-cream-100/80">Публикация, редактирование и управление объявлениями</p>
        </div>
        <button onClick={() => navigate('/create')} className="btn btn-primary w-full sm:w-auto"><Plus size={16} /> Подать объявление</button>
      </div>

      {listings.length === 0 ? (
        <div className="ok-panel flex flex-col items-center py-12 text-center">
          <LayoutList size={40} className="mb-3 text-gold-400/40" />
          <p className="text-cream-100/70">У компании пока нет объявлений</p>
          <button onClick={() => navigate('/create')} className="btn btn-outline mt-3">Создать первое объявление</button>
        </div>
      ) : (
        <div className="space-y-3">
          {listings.map((l) => (
            <div key={l.id} className={cn(
              'rounded-xl border border-white/10 bg-white/[0.02] transition-all hover:border-white/15 hover:bg-white/[0.04]',
              'flex flex-col sm:flex-row sm:items-center sm:gap-4 sm:p-4',
              l.is_highlighted && 'border-amber-400/40 bg-amber-500/[0.03]',
            )}>
              <div onClick={() => navigate(`/product/${l.slug}`)} className={cn(
                'cursor-pointer overflow-hidden bg-ink-800/60',
                'aspect-[16/9] w-full sm:aspect-auto sm:h-16 sm:w-24 sm:shrink-0 sm:rounded-lg',
                'rounded-t-xl sm:rounded-t-none',
              )}>
                {l.images?.[0] && <img src={l.images[0]} alt="" className="h-full w-full object-cover" />}
              </div>
              <div className="min-w-0 flex-1 p-3 sm:p-0">
                <div className="flex items-start justify-between gap-2">
                  <button onClick={() => navigate(`/product/${l.slug}`)} className="block truncate text-left font-semibold text-cream-50 hover:text-gold-400 min-w-0 flex-1">
                    {l.title}
                  </button>
                  {l.is_highlighted && <span className="shrink-0 rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-400">ВЫДЕЛЕНО</span>}
                </div>
                <p className="text-sm font-bold text-gold-400">{formatPrice(l.price, l.currency)}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-cream-100/80">
                  <span className="badge bg-ink-800/60 text-cream-100/80">{typeLabels[l.type ?? 'regular'] ?? l.type}</span>
                  <span className={cn('badge', getStatusColor(l.status))}>{getStatusLabel(l.status)}</span>
                  <span>{formatDate(l.created_at)}</span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 border-t border-white/5 p-3 sm:border-t-0 sm:p-0">
                <button onClick={() => navigate(`/edit/${l.id}`)} className="btn btn-outline flex-1 sm:flex-none"><FileText size={14} /> Редактировать</button>
                <button onClick={() => navigate(`/product/${l.slug}`)} className="btn btn-outline flex-1 sm:flex-none"><Eye size={14} /> Открыть</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// =================== Аукционы компании ===================
function CompanyAuctionsSection({ company }: { company: Company }) {
  const [auctions, setAuctions] = useState<LegacyAnyArray>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const { fetchListings } = await import('@/lib/api');
      const data = await fetchListings({ companyId: company.id, type: 'auction', limit: 100 });
      setAuctions(data.listings ?? []);
    } catch { /* ignore */ }
    setLoading(false);
  }, [company.id]);

  useEffect(() => { load(); }, [load]);

  const auctionStatusLabels: Record<string, string> = {
    pending: 'Ожидает', active: 'Идёт', completed: 'Завершён',
    cancelled: 'Отменён', expired: 'Истёк', failed_reserve: 'Резерв не набран',
  };

  if (loading) return <div className="h-32 animate-pulse rounded-xl bg-ink-800/60" />;

  return (
    <div className="space-y-4">
      <div className="ok-panel flex items-center justify-between">
        <div>
          <h2 className="text-lg font-bold text-cream-50">Аукционы компании ({auctions.length})</h2>
          <p className="text-sm text-cream-100/80">Объявления в формате аукциона</p>
        </div>
        <button onClick={() => navigate('/create?type=auction')} className="btn btn-primary"><Plus size={16} /> Создать аукцион</button>
      </div>

      {auctions.length === 0 ? (
        <div className="ok-panel flex flex-col items-center py-12 text-center">
          <Gavel size={40} className="mb-3 text-gold-400/40" />
          <p className="text-cream-100/70">Аукционов пока нет</p>
          <button onClick={() => navigate('/create?type=auction')} className="btn btn-outline mt-3">Создать аукцион</button>
        </div>
      ) : (
        <div className="ok-panel divide-y divide-white/10">
          {auctions.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center gap-4 p-4">
              <div className="h-16 w-24 shrink-0 overflow-hidden rounded-lg bg-ink-800/60">
                {a.images?.[0] && <img src={a.images[0]} alt="" className="h-full w-full object-cover" />}
              </div>
              <div className="min-w-0 flex-1">
                <button onClick={() => navigate(`/product/${a.slug}`)} className="block truncate text-left font-semibold text-cream-50 hover:text-gold-400">
                  {a.title}
                </button>
                <p className="text-sm font-bold text-gold-400">
                  {formatPrice(a.auction_current_price ?? a.price, a.currency)}
                  {a.auction_buy_now ? ` · Выкуп ${formatPrice(a.auction_buy_now, a.currency)}` : ''}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-cream-100/80">
                  <span className="badge bg-blue-500/15 text-blue-400">{auctionStatusLabels[a.auction_status ?? ''] ?? a.auction_status ?? '—'}</span>
                  {a.auction_end_time && <span>до {formatExpiryDate(a.auction_end_time)}</span>}
                </div>
              </div>
              <button onClick={() => navigate(`/auction/${a.slug}`)} className="btn btn-outline shrink-0"><Eye size={14} /> Открыть</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// =================== Сообщения компании ===================
function CompanyMessagesSection() {
  return (
    <div className="space-y-4">
      <div className="ok-panel">
        <h2 className="mb-1 flex items-center gap-2 text-lg font-bold text-cream-50">
          <MessageSquare size={20} className="text-gold-400" /> Сообщения компании
        </h2>
        <p className="text-sm text-cream-100/80">Чаты, в которых участвует ваша компания</p>
      </div>
      <div className="ok-panel flex flex-col items-center gap-3 py-14 text-center">
        <MessageSquare size={40} className="text-gold-400/40" />
        <p className="text-cream-100/80">Перейдите в общий раздел сообщений, чтобы отвечать на диалоги с покупателями</p>
        <button onClick={() => navigate('/messages')} className="btn btn-primary">Открыть сообщения</button>
      </div>
    </div>
  );
}

// =================== Платные услуги компании ===================
function CompanyPaidServicesSection({ company }: { company: Company }) {
  const [packages, setPackages] = useState<PaidService[]>([]);
  const [services, setServices] = useState<PaidService[]>([]);
  const [activeOrders, setActiveOrders] = useState<CompanyServiceOrder[]>([]);
  const [currentPkg, setCurrentPkg] = useState<LegacyAny>(null);
  const [loading, setLoading] = useState(true);
  const [buying, setBuying] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [pkgs, svc, companyData] = await Promise.all([
        fetchServices('package'),
        fetchServices('company'),
        fetchCompanyServices(company.id),
      ]);
      setPackages(pkgs);
      setServices(svc);
      setActiveOrders(companyData.orders ?? []);
      setCurrentPkg(companyData.package ?? null);
    } catch { /* ignore */ }
    setLoading(false);
  }, [company.id]);

  useEffect(() => { load(); }, [load]);

  async function handleBuy(svc: PaidService) {
    setBuying(svc.id);
    try {
      await buyCompanyService(svc.id, company.id);
      toast.success(`Услуга «${svc.name}» активирована!`);
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Не удалось купить');
    } finally {
      setBuying(null);
    }
  }

  const FEATURES: Record<string, string[]> = {
    pkg_basic: ['Поднятие в топ ×2', 'Выделение ×3', 'До 50 объявлений'],
    pkg_advanced: ['Всё из «Базовый»', 'VIP-магазин', 'Безлимит объявлений', 'SEO-ссылка'],
    pkg_premium: ['Всё из «Продвинутый»', 'Премиум-витрина', 'Расширенная аналитика', 'Приоритет в каталоге'],
  };

  if (loading) return <div className="h-48 animate-pulse rounded-xl bg-ink-800/60" />;

  return (
    <div className="space-y-6">
      {/* Текущий пакет */}
      {currentPkg && (
        <div className="rounded-2xl border border-gold-500/30 bg-gradient-to-br from-gold-500/10 to-coral-400/10 p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gold-500/20 text-gold-400">
              <Crown size={20} />
            </div>
            <div>
              <p className="text-sm font-bold text-cream-50">Активный пакет: {currentPkg.name}</p>
              <p className="text-xs text-cream-100/60">Действует до {formatExpiryDate(currentPkg.expires_at)}</p>
            </div>
          </div>
        </div>
      )}

      {/* Активные услуги */}
      {activeOrders.length > 0 && (
        <div className="ok-panel">
          <h3 className="mb-3 text-base font-bold text-cream-50">Активные услуги ({activeOrders.length})</h3>
          <div className="space-y-2">
            {activeOrders.map((o) => {
              const daysLeft = Math.max(0, Math.ceil((new Date(o.expires_at).getTime() - Date.now()) / (1000 * 60 * 60 * 24)));
              return (
                <div key={o.id} className="flex items-center justify-between rounded-xl border border-white/10 bg-ink-800/40 p-3">
                  <div>
                    <p className="text-sm font-semibold text-cream-50">{o.name ?? o.code}</p>
                    <p className="text-xs text-cream-100/50">{formatPrice(o.price)} · {daysLeft} дн. осталось</p>
                  </div>
                  <span className="badge bg-emerald-500/15 text-emerald-400">Активна</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Пакеты */}
      <div>
        <h3 className="mb-3 text-base font-bold text-cream-50">Пакеты услуг</h3>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {packages.map((svc) => {
            const isPremium = svc.code === 'pkg_premium';
            const isAdvanced = svc.code === 'pkg_advanced';
            const features = FEATURES[svc.code] ?? [];
            return (
              <div key={svc.id} className={cn(
                'card overflow-hidden p-5 transition-all hover:shadow-lg',
                isPremium && 'ring-2 ring-gold-500/40'
              )}>
                {isPremium && <span className="mb-3 inline-block rounded-full bg-gradient-to-r from-gold-500 to-coral-400 px-2.5 py-0.5 text-xs font-bold text-ink-950">Лучший выбор</span>}
                {isAdvanced && !isPremium && <span className="mb-3 inline-block rounded-full bg-gold-500/20 px-2.5 py-0.5 text-xs font-bold text-gold-400">Популярное</span>}
                <h4 className="text-lg font-bold text-cream-50">{svc.name}</h4>
                <p className="mt-1 text-sm text-cream-100/70 min-h-[36px]">{svc.description}</p>
                <p className="mt-3 text-2xl font-extrabold text-gold-400">{formatPrice(svc.price)} <span className="text-sm font-normal text-cream-100/60">/ {svc.duration_days} дн</span></p>
                {features.length > 0 && (
                  <ul className="mt-3 space-y-1.5 text-sm text-cream-100/80">
                    {features.map((f, i) => (
                      <li key={i} className="flex items-center gap-2"><Check size={14} className="text-emerald-500" /> {f}</li>
                    ))}
                  </ul>
                )}
                <button
                  onClick={() => handleBuy(svc)}
                  disabled={buying === svc.id}
                  className={cn(
                    'mt-4 w-full rounded-xl px-4 py-2.5 text-sm font-bold transition-all',
                    isPremium
                      ? 'bg-gradient-to-r from-gold-500 to-coral-400 text-ink-950 shadow-gold-glow hover:opacity-90'
                      : 'bg-white/5 text-cream-50 hover:bg-white/10',
                    buying === svc.id && 'opacity-50'
                  )}
                >
                  {buying === svc.id ? 'Покупка...' : 'Оформить'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Отдельные услуги */}
      <div>
        <h3 className="mb-3 text-base font-bold text-cream-50">Отдельные услуги</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          {services.map((svc) => (
            <div key={svc.id} className="flex items-center gap-4 rounded-2xl border border-white/10 bg-white/[0.02] p-4 transition-all hover:bg-white/[0.04]">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gold-500/15 text-gold-400">
                <TrendingUp size={18} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-cream-50">{svc.name}</p>
                <p className="text-xs text-cream-100/50 line-clamp-1">{svc.description}</p>
                <p className="mt-1 text-sm font-bold text-gold-400">{formatPrice(svc.price)} <span className="text-xs font-normal text-cream-100/40">/ {svc.duration_days} дн</span></p>
              </div>
              <button
                onClick={() => handleBuy(svc)}
                disabled={buying === svc.id}
                className="shrink-0 rounded-lg bg-white/5 px-3 py-2 text-xs font-semibold text-cream-50 transition-colors hover:bg-white/10 disabled:opacity-50"
              >
                {buying === svc.id ? '...' : 'Купить'}
              </button>
            </div>
          ))}
        </div>
      </div>

      <button onClick={() => navigate('/pricing')} className="text-sm text-gold-400 hover:text-gold-300">
        Все услуги на странице →
      </button>
    </div>
  );
}

// =================== Сотрудники и модераторы ===================
function CompanyMembersSection({ companyId }: { companyId: string }) {
  const { user } = useAuth();
  const [members, setMembers] = useState<LegacyAnyArray>([]);
  const [invites, setInvites] = useState<LegacyAnyArray>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'owner' | 'moderator'>('moderator');
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    const { getCompanyMembers, getCompanyInvites } = await import('@/lib/api');
    try {
      const [data, inv] = await Promise.all([
        getCompanyMembers(companyId),
        getCompanyInvites(companyId),
      ]);
      setMembers(data);
      setInvites(inv);
    } catch { /* ignore */ }
    setLoading(false);
  }, [companyId]);

  useEffect(() => { load(); }, [load]);

  async function invite() {
    if (!email.trim()) { toast.error('Укажите email'); return; }
    setAdding(true);
    try {
      const { link } = await import('@/lib/api').then((m) => m.inviteCompanyMember(companyId, email.trim(), role));
      await navigator.clipboard.writeText(window.location.origin + link).catch(() => {});
      toast.success('Ссылка скопирована в буфер обмена');
      setEmail(''); setRole('moderator'); setShowAdd(false);
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
    setAdding(false);
  }

  async function revokeInvite(inv: LegacyAny) {
    if (!window.confirm('Отозвать приглашение?')) return;
    try {
      const { revokeCompanyInvite } = await import('@/lib/api');
      await revokeCompanyInvite(companyId, inv.id);
      toast.success('Приглашение отозвано');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  async function copyLink(link: string) {
    try {
      await navigator.clipboard.writeText(window.location.origin + link);
      toast.success('Ссылка скопирована');
    } catch {
      toast.error('Не удалось скопировать');
    }
  }

  async function transferOwner(member: LegacyAny) {
    if (!window.confirm(`Передать права владельца пользователю ${member.name}? Вы станете модератором.`)) return;
    try {
      const { addCompanyMember } = await import('@/lib/api');
      await addCompanyMember(companyId, { user_id: member.user_id, role: 'owner' });
      toast.success('Права владельца переданы');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  async function removeMember(member: LegacyAny) {
    if (!window.confirm(`Удалить участника ${member.name}?`)) return;
    try {
      const { removeCompanyMember } = await import('@/lib/api');
      await removeCompanyMember(companyId, member.id);
      toast.success('Участник удалён');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  async function togglePermission(member: LegacyAny, key: string, value: boolean) {
    try {
      const { updateCompanyMember } = await import('@/lib/api');
      await updateCompanyMember(companyId, member.id, { [key]: value });
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  if (loading) return <div className="h-48 animate-pulse rounded-xl bg-ink-800/60" />;

  const perms = [
    { key: 'can_manage_products', label: 'Товары' },
    { key: 'can_manage_listings', label: 'Объявления' },
    { key: 'can_manage_orders', label: 'Заказы' },
    { key: 'can_manage_stories', label: 'Шопсы' },
    { key: 'can_respond_reviews', label: 'Ответы на отзывы' },
  ];

  return (
    <div className="space-y-4">
      <div className="ok-panel">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-cream-50">Сотрудники и модераторы</h2>
          <button onClick={() => setShowAdd((v) => !v)} className="btn btn-outline">
            <UserPlus size={16} /> Добавить
          </button>
        </div>

        {showAdd && (
          <div className="mb-4 rounded-xl border border-white/10 bg-ink-800/50 p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label">Email сотрудника *</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="input"
                  placeholder="soter@mail.ru"
                />
              </div>
              <div>
                <label className="label">Роль</label>
                <select value={role} onChange={(e) => setRole(e.target.value as LegacyAny)} className="input">
                  <option value="moderator">Модератор</option>
                  <option value="owner">Передать владельца</option>
                </select>
              </div>
            </div>
            <p className="mt-2 text-xs text-cream-100/50">
              Сотрудник получит ссылку для вступления — она действует 7 дней.
            </p>
            <div className="mt-3 flex gap-2">
              <button onClick={() => setShowAdd(false)} className="btn btn-outline">Отмена</button>
              <button onClick={invite} disabled={adding} className="btn btn-primary">{adding? 'Отправка…' : 'Пригласить'}</button>
            </div>
          </div>
        )}

        {/* Приглашения — ссылки для копирования и отзыв */}
        {invites.length > 0 && (
          <div className="mb-4 rounded-xl border border-white/10 bg-ink-800/50 p-4">
            <h3 className="mb-3 text-sm font-bold text-cream-50">Приглашения</h3>
            <div className="space-y-2">
              {invites.map((inv) => (
                <div key={inv.id} className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-ink-800/40 p-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-cream-50">{inv.user_name ?? inv.email}</p>
                    <p className="text-xs text-cream-100/50">
                      {inv.role === 'owner' ? 'Владелец' : 'Модератор'} · {
                        inv.used_at
                          ? 'Принято'
                          : `До ${new Date(inv.expires_at).toLocaleDateString('ru-RU')}`
                      }
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {!inv.used_at && (
                      <>
                        <button
                          onClick={() => copyLink(`/company/${companyId}/join/${inv.code}`)}
                          className="btn btn-outline"
                        >
                          Копировать ссылку
                        </button>
                        <button
                          onClick={() => revokeInvite(inv)}
                          title="Отозвать приглашение"
                          aria-label="Отозвать приглашение"
                          className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-cream-100/60 hover:bg-coral-500/10 hover:text-coral-400"
                        >
                          <TrashIcon size={15} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-3">
          {members.length === 0 ? (
            <p className="py-6 text-center text-sm text-cream-100/70">Нет участников</p>
          ) : (
            members.map((m) => (
              <div key={m.id} className="rounded-xl border border-white/10 bg-ink-800/40 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gold-500/15 font-bold text-gold-300">
                      {m.name?.[0] ?? '?'}
                    </div>
                    <div>
                      <p className="flex items-center gap-1.5 text-sm font-semibold text-cream-50">
                        {m.name}
                        {m.role === 'owner' && <Crown size={14} className="text-gold-400" />}
                      </p>
                      <p className="text-xs text-cream-100/60">{m.email}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={cn('badge', m.role === 'owner' ? 'bg-gold-500/15 text-gold-400' : 'bg-blue-500/15 text-blue-400')}>
                      {m.role === 'owner' ? 'Владелец' : 'Модератор'}
                    </span>
                    {m.role === 'owner' ? (
                      user && m.user_id === user.id && members.length > 1 && (
                        <button onClick={transferOwner} className="btn btn-outline shrink-0">Передать</button>
                      )
                    ) : (
                      <button onClick={() => removeMember(m)} className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-cream-100/60 hover:bg-coral-500/10 hover:text-coral-400">
                        <TrashIcon size={15} />
                      </button>
                    )}
                  </div>
                </div>

                {m.role === 'moderator' && (
                  <div className="mt-3 flex flex-wrap gap-3">
                    {perms.map((p) => (
                      <label key={p.key} className="flex items-center gap-1.5 text-xs text-cream-100/80">
                        <input
                          type="checkbox"
                          checked={!!m[p.key]}
                          onChange={(e) => togglePermission(m, p.key, e.target.checked)}
                          className="h-4 w-4 rounded border-white/20 text-gold-500"
                        />
                        {p.label}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

// =================== Активность компании ===================
function CompanyActivitySection({ company }: { company: Company }) {
  const [events, setEvents] = useState<CompanyActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const { fetchCompanyActivity } = await import('@/lib/api');
      setEvents(await fetchCompanyActivity(company.id));
    } catch { /* ignore */ }
    setLoading(false);
  }, [company.id]);

  useEffect(() => { load(); }, [load]);

  if (loading) return <div className="h-48 animate-pulse rounded-xl bg-ink-800/60" />;

  const ICONS: Record<CompanyActivityEvent['kind'], string> = {
    listing: '🏷',
    story: '🎬',
    post: '📝',
    subscriber: '👤',
    member: '🤝',
  };

  return (
    <div className="space-y-4">
      <div className="ok-panel">
        <h2 className="mb-1 flex items-center gap-2 text-lg font-bold text-cream-50">
          <TrendingUp size={20} className="text-gold-400" /> Активность
        </h2>
        <p className="mb-4 text-sm text-cream-100/80">
          Что происходило в компании: товары, шопсы, посты, подписчики и сотрудники.
        </p>

        {events.length === 0 ? (
          <p className="py-8 text-center text-sm text-cream-100/50">Пока нет активности</p>
        ) : (
          <div className="relative space-y-0">
            {events.map((e) => (
              <div key={`${e.kind}-${e.id}`} className="relative flex gap-3 pb-4">
                <div className="flex flex-col items-center">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-ink-800/60 text-base">
                    {ICONS[e.kind]}
                  </span>
                  <span className="mt-1 w-px flex-1 bg-white/5" aria-hidden />
                </div>
                <div className="min-w-0 flex-1 pb-1">
                  <p className="text-sm text-cream-50">
                    <span className="font-medium">{e.author ?? 'Компания'}</span>
                    {' '}
                    <span className="text-cream-100/70">
                      {e.kind === 'listing' && `добавил(а) товар «${e.title}»`}
                      {e.kind === 'story' && `опубликовал(а) шопс${e.title ? ` «${e.title}»` : ''}`}
                      {e.kind === 'post' && `написал(а) пост «${e.title}»`}
                      {e.kind === 'subscriber' && 'подписался на компанию'}
                      {e.kind === 'member' && 'вступил(а) в команду'}
                    </span>
                  </p>
                  <p className="text-xs text-cream-100/40">{formatDate(e.created_at)}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
