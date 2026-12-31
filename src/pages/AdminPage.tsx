import type { LegacyAny, LegacyAnyArray } from '@/lib/legacyTypes';
import { useEffect, useState, useCallback } from 'react';
import { Modal } from '@/components/Modal';
import { toast } from '@/components/Toast';
import { useAuth } from '@/lib/auth';
import { navigate, useRouter } from '@/lib/router';
import { useSEO } from '@/lib/seo';
import { fetchAdminDashboard, fetchAdminUsers, updateAdminUser, fetchAdminListings, updateAdminListingStatus, deleteAdminListing, fetchAdminCompanies, fetchAdminPendingCompanies, updateAdminCompany, deleteAdminCompany, createCategory, updateCategory, deleteCategory, updateSettings, fetchAdminStats, type AdminStats, sendTestMail, getAdminPaidServices, createAdminPaidService, updateAdminPaidService, deleteAdminPaidService, fetchAdminQuickMessages, createAdminQuickMessage, updateAdminQuickMessage, deleteAdminQuickMessage, fetchAdminPromos, createAdminPromo, updateAdminPromo, deleteAdminPromo, type QuickMessage, fetchAdminVerificationPending, fetchAdminVerificationHistory, fetchAdminVerificationDetail, approveCompanyVerification, rejectCompanyVerification } from '@/lib/api';
import { Profile, Listing, Category, SiteSettings, PaidService, CompanyVerificationAdminItem, CompanyVerificationDetail } from '@/lib/types';
import type { AdminDomainItem, AdminDomainDetail } from '@/lib/types';
import {
  fetchAdminDomainsPending, fetchAdminDomainsHistory, fetchAdminDomainDetail,
  approveShopDomain, rejectShopDomain,
} from '@/lib/api';
import { formatPrice, formatDate, formatDateTime, getStatusLabel, getStatusColor, cn, slugify } from '@/lib/utils';
import { safeAttachmentUrl, safeExternalUrl } from '@/lib/url';
import { LayoutDashboard, Users, UserPlus, FileText, FolderTree, Settings, TrendingUp, Eye, Ban, Check, Trash2, Edit, Plus, Save, Search, Shield, Tag, Store, Bot, Map, LifeBuoy, Bell, Mail as MailIcon, Send, CreditCard, Wallet, AlertTriangle, Star, Gavel, X, Car, Home, Briefcase, Wrench, Tv, Smartphone, Laptop, Shirt, TreePine, PawPrint, Baby, Music, Package, Building, Dumbbell, Book, Dog, Cat, Zap, ExternalLink, Globe, RefreshCw, Sparkles } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { AdminParserPage, AdminRegionsPage } from '@/pages/AdminParserPage';
const ICON_MAP: Record<string, LucideIcon> = {
  Tag, Car, Home, Briefcase, Wrench, Tv, Smartphone, Laptop, Shirt, TreePine,
  PawPrint, Baby, Music, Package, Building, Store, Dumbbell, Book, Dog, Cat,
  Users, FileText, FolderTree, Settings, TrendingUp, Eye, Shield, Bot, Map,
  LifeBuoy, Wallet, CreditCard, Gavel, AlertTriangle, Star, LayoutDashboard,
  Bell, Mail: MailIcon, Send, Trash2, Edit, Plus, Save, Search, Ban, Check,
};

import {
  fetchSupportTickets, fetchMessages, sendMessageWithAttachment,
  updateTicketStatus, fetchAdminNotificationSettings, updateAdminNotificationSettings,
  generateSupportAiDraft,
} from '@/lib/api';
import { AdminNotificationSettings } from '@/lib/types';
import AdminBroadcastsPanel from '@/components/admin/AdminBroadcastsPanel';
import { AdminMaxPanel } from '@/components/admin/AdminMaxPanel';
import { HomeBuilder } from '@/components/admin/HomeBuilder';
import { AdminTemplatesPanel } from '@/components/admin/AdminTemplates';
import { AdminModules } from '@/components/admin/AdminModules';
import { AdminStorePanel } from '@/components/admin/AdminStore';
import { AdminSidebar, AdminTopbar, type AdminSection } from '@/components/admin/AdminSidebar';
import { AdminClassification } from '@/components/admin/AdminClassification';
import { AdminHealth } from '@/components/admin/AdminHealth';
import { AdminCron } from '@/components/admin/AdminCron';
import { AdminSeoLandings } from '@/components/admin/AdminSeoLandings';
import { CreateAccountModal } from '@/components/admin/CreateAccountModal';
import { VerifiedIcon } from '@/components/VerifiedIcon';
import { AdminPushSetup } from '@/components/AdminPushSetup';

interface AdminPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  refreshSettings: () => void;
  refreshCategories: () => void;
}

const SECTION_MAP: Record<string, AdminSection> = {
  dashboard: 'dashboard',
  ads: 'ads', categories: 'categories', classification: 'classification', companies: 'companies',
  'companies-mod': 'companies-mod', complaints: 'complaints', reviews: 'reviews',
  stories: 'stories', users: 'users', telegram: 'telegram', max: 'max',
  support: 'support', 'paid-services': 'paid-services', domains: 'domains', payments: 'payments',
  parser: 'parser', regions: 'regions', settings: 'settings', stats: 'stats',
  health: 'health',
  cron: 'cron',
  'seo-landings': 'seo-landings',
  'home-builder': 'home-builder',
  templates: 'templates',
  modules: 'modules',
  store: 'store',
  'quick-replies': 'quick-replies',
  'promos': 'promos',
  'broadcasts': 'broadcasts',
  // Отдельный пункт меню: очередь верификации компаний.
  'verification': 'verification',
};

function getSectionFromHash(p: string): AdminSection {
  const slug = p.replace(/^\/?admin\/?/, '').replace(/\/$/, '');
  return SECTION_MAP[slug] || 'dashboard';
}

export function AdminPage({ settings, categories, refreshSettings, refreshCategories }: AdminPageProps) {
  const { user, isAdmin } = useAuth();
  const { route } = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useSEO({ title: `Админ-панель — ${settings?.site_name ?? 'Объявления'}`, noindex: true });

  const section = getSectionFromHash(route.path);
  const verificationTab = route.path.replace(/^\/?admin\/?/, '').replace(/\/$/, '') === 'verification';

  if (!user || !isAdmin) {
    return (
      <div
        className="flex h-screen items-center justify-center"
        style={{ background: 'var(--surface)', color: 'var(--text)' }}
      >
        <div style={{ textAlign: 'center', padding: 24 }}>
          <Shield size={48} style={{ margin: '0 auto 16px', color: 'var(--muted)' }} />
          <h1 style={{ fontSize: 24, fontWeight: 700 }}>Доступ запрещён</h1>
          <p style={{ marginTop: 8, color: 'var(--muted)' }}>
            Эта страница доступна только администраторам
          </p>
          <button type="button" onClick={() => navigate('/')} className="btn btn-primary" style={{ marginTop: 24 }}>
            На главную
          </button>
        </div>
      </div>
    );
  }


// =================== Конструктор главной ===================
function AdminHomeBuilderSection() {
  return (
    <div className="max-w-3xl">
      <HomeBuilder
        onPreview={() => navigate('/')}
      />
    </div>
  );
}

// =================== Быстрые ответы ===================
function AdminQuickReplies() {
  const [messages, setMessages] = useState<QuickMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<QuickMessage | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState<{ title: string; text: string; sort_order: number }>({ title: '', text: '', sort_order: 0 });

  const load = useCallback(async () => {
    try { setMessages(await fetchAdminQuickMessages()); } catch { /* ignore */ }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  function openNew() {
    setEditing(null);
    setForm({ title: '', text: '', sort_order: 0 });
    setShowModal(true);
  }

  function openEdit(m: QuickMessage) {
    setEditing(m);
    setForm({ title: m.title, text: m.text, sort_order: m.sort_order });
    setShowModal(true);
  }

  async function handleSave() {
    if (!form.title.trim() || !form.text.trim()) return;
    try {
      if (editing) {
        await updateAdminQuickMessage(editing.id, form);
      } else {
        await createAdminQuickMessage(form.title, form.text, form.sort_order);
      }
      setShowModal(false);
      load();
    } catch { /* ignore */ }
  }

  async function handleDelete(id: number) {
    if (!confirm('Удалить быстрый ответ?')) return;
    try { await deleteAdminQuickMessage(id); load(); } catch { /* ignore */ }
  }

  async function handleToggle(id: number, is_active: boolean) {
    try { await updateAdminQuickMessage(id, { is_active: !is_active }); load(); } catch { /* ignore */ }
  }

  if (loading) return <div className="text-cream-100/60 py-8">Загрузка...</div>;

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-lg font-semibold text-cream-50">Быстрые ответы</h2>
        <button onClick={openNew} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500/20 text-amber-400 hover:bg-amber-500/30 text-sm font-medium transition-colors">
          <Plus size={16} /> Добавить
        </button>
      </div>

      {messages.length === 0 ? (
        <div className="text-center py-12 text-cream-100/40">
          <Zap size={48} className="mx-auto mb-4 opacity-40" />
          <p>Нет быстрых ответов</p>
        </div>
      ) : (
        <div className="space-y-2">
          {messages.map(m => (
            <div key={m.id} className="flex items-center gap-4 p-4 rounded-xl bg-white/[0.02] border border-white/[0.04] hover:border-white/[0.08] transition-colors">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-sm font-medium text-cream-50">{m.title}</span>
                  {!m.is_active && <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-cream-100/40">скрыт</span>}
                </div>
                <p className="text-xs text-cream-100/50 truncate">{m.text}</p>
              </div>
              <div className="flex items-center gap-1">
                <button onClick={() => handleToggle(m.id, m.is_active)}
                  className={cn('p-1.5 rounded-lg transition-colors', m.is_active ? 'text-green-400 hover:bg-green-500/10' : 'text-cream-100/30 hover:bg-white/5')}>
                  <Eye size={14} />
                </button>
                <button onClick={() => openEdit(m)} className="p-1.5 rounded-lg text-cream-100/40 hover:text-amber-400 hover:bg-amber-500/10 transition-colors">
                  <Edit size={14} />
                </button>
                <button onClick={() => handleDelete(m.id)} className="p-1.5 rounded-lg text-cream-100/40 hover:text-red-400 hover:bg-red-500/10 transition-colors">
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {showModal && (
        <Modal open={showModal} onClose={() => setShowModal(false)} size="md">
          <div className="p-6">
            <h3 className="text-lg font-semibold text-cream-50 mb-4">{editing ? 'Редактировать' : 'Новый быстрый ответ'}</h3>
            <div className="space-y-4">
              <div>
                <label className="block text-xs text-cream-100/60 mb-1">Название</label>
                <input value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
                  className="w-full bg-ink-800/50 border border-white/[0.06] rounded-xl px-4 py-2.5 text-sm text-cream-50 focus:outline-none focus:border-amber-500/40" placeholder="Название" />
              </div>
              <div>
                <label className="block text-xs text-cream-100/60 mb-1">Текст ответа</label>
                <textarea value={form.text} onChange={e => setForm(f => ({ ...f, text: e.target.value }))}
                  className="w-full bg-ink-800/50 border border-white/[0.06] rounded-xl px-4 py-2.5 text-sm text-cream-50 focus:outline-none focus:border-amber-500/40 resize-none h-32" placeholder="Текст ответа" />
              </div>
              <div>
                <label className="block text-xs text-cream-100/60 mb-1">Порядок</label>
                <input type="number" value={form.sort_order} onChange={e => setForm(f => ({ ...f, sort_order: parseInt(e.target.value) || 0 }))}
                  className="w-full bg-ink-800/50 border border-white/[0.06] rounded-xl px-4 py-2.5 text-sm text-cream-50 focus:outline-none focus:border-amber-500/40" />
              </div>
              <div className="flex gap-3 pt-2">
                <button onClick={() => setShowModal(false)} className="flex-1 px-4 py-2.5 rounded-xl border border-white/[0.06] text-cream-100/60 hover:text-cream-50 text-sm transition-colors">Отмена</button>
                <button onClick={handleSave} disabled={!form.title.trim() || !form.text.trim()}
                  className="flex-1 px-4 py-2.5 rounded-xl bg-amber-500/20 text-amber-400 hover:bg-amber-500/30 text-sm font-medium transition-colors disabled:opacity-40">
                  {editing ? 'Сохранить' : 'Добавить'}
                </button>
              </div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

  return (
    <div
      className="flex h-screen overflow-hidden"
      style={{ background: 'var(--surface)', color: 'var(--text)' }}
    >
      <AdminSidebar
        activeSection={section}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />
      <div className="flex flex-1 flex-col overflow-hidden lg:ml-[260px]">
        <AdminTopbar onToggleMobile={() => setMobileMenuOpen(true)} activeSection={section} />
        <main className="flex-1 overflow-y-auto px-4 py-6 lg:px-7">
          <div style={{ maxWidth: 1320, margin: '0 auto' }}>
            <AdminPushSetup />
            {section === 'dashboard' && <AdminDashboard />}
            {section === 'stats' && <AdminStats />}
            {section === 'health' && <AdminHealth />}
            {section === 'cron' && <AdminCron />}
            {section === 'seo-landings' && <AdminSeoLandings categories={categories} />}
            {section === 'users' && <AdminUsers />}
            {section === 'ads' && <AdminListings />}
            {section === 'payments' && <AdminPaymentProviders />}
            {section === 'companies' && <AdminCompanies />}
            {section === 'companies-mod' && (
              <AdminCompaniesModeration initialTab={verificationTab ? 'verification' : 'moderation'} />
            )}
            {section === 'verification' && (
              <AdminCompaniesModeration initialTab="verification" />
            )}
            {section === 'reviews' && <AdminReviewsTab />}
            {section === 'complaints' && <AdminReviewComplaintsTab />}
            {section === 'broadcasts' && <AdminBroadcastsPanel />}
            {section === 'max' && <AdminMaxPanel />}
            {section === 'stories' && <AdminStoriesTab />}
            {section === 'categories' && <AdminCategories categories={categories} refresh={refreshCategories} />}
            {section === 'classification' && <AdminClassification />}
            {section === 'regions' && <AdminRegionsPage />}
            {section === 'parser' && <AdminParserPage />}
            {section === 'support' && <AdminSupport />}
            {section === 'paid-services' && <AdminPaidServices />}
            {section === 'domains' && <AdminDomainsQueue />}
            {section === 'promos' && <AdminPromos />}
            {section === 'settings' && <AdminSettings settings={settings} refresh={refreshSettings} />}
            {section === 'home-builder' && <AdminHomeBuilderSection />}
            {section === 'templates' && <AdminTemplatesPanel />}
            {section === 'modules' && <AdminModules />}
            {section === 'store' && <AdminStorePanel />}
            {section === 'quick-replies' && <AdminQuickReplies />}
          </div>
        </main>
      </div>
    </div>
  );
}

// =================== Платные услуги ===================
function AdminPaidServices() {
  const [services, setServices] = useState<PaidService[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<PaidService | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState<{
    id?: string;
    name: string; code: string; description: string;
    price: number; duration_days: number; type: 'one_time' | 'subscription' | 'boost'; is_active: boolean;
  }>({ name: '', code: '', description: '', price: 0, duration_days: 0, type: 'one_time', is_active: true });

  const load = useCallback(async () => {
    try { setServices(await getAdminPaidServices()); } catch { /* ignore */ }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  function openNew() {
    setEditing(null);
    setForm({ name: '', code: '', description: '', price: 0, duration_days: 0, type: 'one_time', is_active: true });
    setShowModal(true);
  }

  function openEdit(s: PaidService) {
    setEditing(s);
    setForm({
      id: s.id,
      name: s.name, code: s.code, description: s.description ?? '',
      price: Number(s.price) || 0, duration_days: Number(s.duration_days) || 0,
      type: s.type, is_active: !!s.is_active,
    });
    setShowModal(true);
  }

  async function save() {
    if (!form.code.trim() || !form.name.trim()) { toast.error('code и name обязательны'); return; }
    const payload = {
      name: form.name.trim(), code: form.code.trim(), description: form.description,
      price: Number(form.price) || 0, duration_days: Number(form.duration_days) || 0,
      type: form.type, is_active: form.is_active,
    };
    try {
      if (editing) await updateAdminPaidService(editing.id, payload);
      else await createAdminPaidService(payload);
      toast.success('Услуга сохранена');
      setShowModal(false);
      load();
    } catch (e: LegacyAny) { toast.error(e?.message ?? 'Ошибка'); }
  }

  async function remove(s: PaidService) {
    if (!window.confirm(`Удалить услугу «${s.name}»?`)) return;
    try { await deleteAdminPaidService(s.id); toast.success('Услуга удалена'); load(); }
    catch (e: LegacyAny) { toast.error(e?.message ?? 'Ошибка'); }
  }

  if (loading) return <div className="h-40 animate-pulse rounded-xl bg-ink-800/60" />;

  const typeLabels: Record<string, string> = { one_time: 'Разовая', subscription: 'Подписка', boost: 'Буст' };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-cream-50">Платные услуги ({services.length})</h2>
        <button onClick={openNew} className="btn-primary"><Plus size={16} /> Создать услугу</button>
      </div>

      {services.length === 0 ? (
        <p className="card p-6 text-center text-sm text-cream-100/60">Услуг пока нет</p>
      ) : (
        <div className="card divide-y divide-white/10">
          {services.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-cream-50">{s.name}</p>
                  <span className="badge bg-gold-500/15 text-gold-400">{s.code}</span>
                  <span className="badge bg-ink-800/60 text-cream-100/80">{typeLabels[s.type] ?? s.type}</span>
                  <span className={cn('badge', s.is_active ? 'bg-emerald-500/15 text-emerald-400' : 'bg-ink-800/60 text-cream-100/60')}>
                    {s.is_active ? 'Активна' : 'Неактивна'}
                  </span>
                </div>
                {s.description && <p className="mt-1 text-sm text-cream-100/80">{s.description}</p>}
                <p className="mt-1 text-xs text-cream-100/60">
                  {formatPrice(s.price, s.currency ?? 'RUB')} · длительность: {s.duration_days ? `${s.duration_days} дн.` : '—'}
                  {s.orders_count != null && ` · заказов: ${s.orders_count}`}
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                <button onClick={() => openEdit(s)} className="btn-secondary"><Edit size={14} /> Прав.</button>
                <button onClick={() => remove(s)} className="btn-secondary"><Trash2 size={14} /> Удал.</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={showModal} onClose={() => setShowModal(false)} title={editing ? 'Редактировать услугу' : 'Новая услуга'} size="md">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Название *</label>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input" />
            </div>
            <div>
              <label className="label">Код *</label>
              <input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="input" />
            </div>
          </div>
          <div>
            <label className="label">Описание</label>
            <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} className="input resize-none" />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label">Цена</label>
              <input type="number" min={0} value={form.price} onChange={(e) => setForm({ ...form, price: Number(e.target.value) })} className="input" />
            </div>
            <div>
              <label className="label">Длительность (дн.)</label>
              <input type="number" min={0} value={form.duration_days} onChange={(e) => setForm({ ...form, duration_days: Number(e.target.value) })} className="input" />
            </div>
            <div>
              <label className="label">Тип</label>
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as LegacyAny })} className="input">
                <option value="one_time">Разовая</option>
                <option value="subscription">Подписка</option>
                <option value="boost">Буст</option>
              </select>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm text-cream-100/80">
            <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} className="h-4 w-4 rounded border-white/20 text-gold-500" />
            Активна
          </label>
          <div className="flex gap-2 pt-2">
            <button onClick={() => setShowModal(false)} className="btn-secondary flex-1">Отмена</button>
            <button onClick={save} className="btn-primary flex-1">Сохранить</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

// =================== Dashboard ===================
function AdminDashboard() {
  const [stats, setStats] = useState({ users: 0, listings: 0, views: 0, active: 0, pending: 0 });
  const [recent, setRecent] = useState<Listing[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const d = await fetchAdminDashboard();
        const all = await fetchAdminListings();
        if (cancelled) return;
        setStats({
          users: d.total_users ?? 0,
          listings: d.total_listings ?? 0,
          views: all.reduce((s, l) => s + (l.views_count ?? 0), 0),
          active: d.active_listings ?? 0,
          pending: d.pending_listings ?? 0,
        });
        setRecent(all.slice(0, 5));
      } catch {
        // ignore dashboard load errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const statCards = [
    { label: 'Пользователи', value: stats.users, icon: Users, color: 'bg-blue-500' },
    { label: 'Объявления', value: stats.listings, icon: FileText, color: 'bg-emerald-500' },
    { label: 'Активные', value: stats.active, icon: Check, color: 'bg-brand-500' },
    { label: 'На модерации', value: stats.pending, icon: Eye, color: 'bg-amber-500' },
    { label: 'Просмотры', value: stats.views, icon: TrendingUp, color: 'bg-purple-500' },
  ];

  return (
    <div>
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {statCards.map((s) => (
          <div key={s.label} className="card p-5">
            <div className={`mb-3 flex h-10 w-10 items-center justify-center rounded-xl ${s.color} text-white`}>
              <s.icon size={20} />
            </div>
            <p className="text-2xl font-extrabold text-cream-50">{s.value}</p>
            <p className="text-sm text-cream-100/80">{s.label}</p>
          </div>
        ))}
      </div>

      <h2 className="mb-3 text-lg font-bold text-cream-50">Последние объявления</h2>
      <div className="card divide-y divide-white/10">
        {recent.map((l) => (
          <div key={l.id} className="flex items-center gap-3 p-3">
            <div className="h-12 w-16 shrink-0 overflow-hidden rounded-lg bg-ink-800/60">
              {l.images?.[0] && <img src={l.images[0]} alt="" className="h-full w-full object-cover" />}
            </div>
            <div className="min-w-0 flex-1">
              <button onClick={() => navigate(`/product/${l.slug}`)} className="block truncate text-left text-sm font-medium text-cream-50 hover:text-gold-400">
                {l.title}
              </button>
              <p className="text-xs text-cream-100/80">{l.profiles?.name} · {formatDate(l.created_at)}</p>
            </div>
            <span className={cn('badge', getStatusColor(l.status))}>{getStatusLabel(l.status)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// =================== Статистика / Дашборд ===================
function AdminStats() {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    let cancelled = false;
    fetchAdminStats()
      .then((s) => {
        if (!cancelled) setStats(s);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(load, [load]);

  const s = stats;
  const card = (label: string, value: React.ReactNode, IconCmp: React.ElementType, color: string, sub?: string) => (
    <div className="card p-5">
      <div className={`mb-3 flex h-10 w-10 items-center justify-center rounded-xl ${color} text-white`}>
        <IconCmp size={20} />
      </div>
      <p className="text-2xl font-extrabold text-cream-50">{value}</p>
      <p className="text-sm text-cream-100/80">{label}</p>
      {sub && <p className="mt-1 text-xs text-cream-100/60">{sub}</p>}
    </div>
  );

  if (loading) {
    return <div className="py-12 text-center text-cream-100/80">Загрузка статистики...</div>;
  }
  if (!s) {
    return <div className="py-12 text-center text-cream-100/80">Не удалось загрузить статистику</div>;
  }

  return (
    <div>
      {/* Core metrics */}
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {card('Онлайн сейчас', s.onlineNow, Users, 'bg-emerald-500', 'активных сессий за 15 мин')}
        {card('Ожидают: сделки', s.waiting.pendingOrders, Shield, 'bg-amber-500', 'заказы в работе')}
        {card('Ожидают: модерация', s.waiting.pendingListings, Eye, 'bg-blue-500', 'объявлений')}
        {card('Открытые споры', s.waiting.openDisputes, AlertTriangle, 'bg-coral-500', 'арбитраж')}
      </div>

      {/* Registrations */}
      <h2 className="mb-3 text-lg font-bold text-cream-50">Регистрации</h2>
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        {card('Сегодня', s.registrations.today, TrendingUp, 'bg-brand-500')}
        {card('За неделю', s.registrations.week, TrendingUp, 'bg-purple-500')}
        {card('За месяц', s.registrations.month, TrendingUp, 'bg-indigo-500')}
      </div>

      {/* Transactions & reviews */}
      <h2 className="mb-3 text-lg font-bold text-cream-50">Транзакции (неделя) и отзывы</h2>
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {card('Сделки', s.transactionsWeek.count, CreditCard, 'bg-emerald-600', `${formatPrice(s.transactionsWeek.sum)} объём`)}
        {card('Отзывы', s.reviews.total, Star, 'bg-amber-500')}
        {card('Средняя оценка', s.reviews.avgRating.toFixed(1), Star, 'bg-gold-500')}
        {card('Жалобы открыто', s.complaints.open, AlertTriangle, 'bg-coral-500', `всего: ${s.complaints.total}`)}
      </div>

      {/* Listings by status */}
      <h2 className="mb-3 text-lg font-bold text-cream-50">Публикации по статусам</h2>
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {card('Активно', s.listingsByStatus.active, Check, 'bg-emerald-500')}
        {card('На модерации', s.listingsByStatus.moderation, Eye, 'bg-blue-500')}
        {card('Заблокировано', s.listingsByStatus.blocked, Ban, 'bg-coral-500')}
        {card('Завершено', s.listingsByStatus.completed, Check, 'bg-ink-600')}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Pending listings */}
        <div>
          <h2 className="mb-3 text-lg font-bold text-cream-50">Объявления на модерации</h2>
          <div className="card divide-y divide-white/10">
            {s.pendingListingsList.length === 0 && (
              <p className="p-4 text-sm text-cream-100/60">Нет объявлений на модерации</p>
            )}
            {s.pendingListingsList.map((l) => (
              <div key={l.id} className="flex items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-cream-50">
                    {l.title}
                    {l.is_shop_product && <span className="ml-1.5 rounded bg-purple-500/20 px-1.5 py-0.5 text-[10px] font-bold text-purple-300">ВИДЕО-ШОП</span>}
                  </p>
                  <p className="text-xs text-cream-100/60">{formatDate(l.created_at)}</p>
                  {(() => {
                    const href = safeAttachmentUrl(l.story_media_url || l.video_url);
                    return href ? (
                      <a href={href} target="_blank" rel="noopener noreferrer" className="text-[10px] text-emerald-400 hover:underline">
                        ▶ смотреть видео шопа
                      </a>
                    ) : null;
                  })()}
                </div>
                <div className="flex shrink-0 gap-2">
                  <button
                    onClick={() => updateAdminListingStatus(l.id, 'active').then(() => load())}
                    className="btn-primary px-3 py-1 text-xs"
                  >
                    Одобрить
                  </button>
                  <button
                    onClick={() => updateAdminListingStatus(l.id, 'blocked').then(() => load())}
                    className="rounded-lg bg-coral-500/15 px-3 py-1 text-xs font-medium text-coral-300 hover:bg-coral-500/25"
                  >
                    Заблокировать
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Open disputes — только пока безопасные сделки включены */}
        {s.safeDealsEnabled !== false && (
        <div>
          <h2 className="mb-3 text-lg font-bold text-cream-50">Открытые споры</h2>
          <div className="card divide-y divide-white/10">
            {s.openDisputesList.length === 0 && (
              <p className="p-4 text-sm text-cream-100/60">Нет открытых споров</p>
            )}
            {s.openDisputesList.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-cream-50">{d.order_title ?? 'Сделка'}</p>
                  <p className="truncate text-xs text-cream-100/60">{d.reason}</p>
                </div>
                <button
                  onClick={() => navigate('/admin?tab=orders')}
                  className="shrink-0 rounded-lg bg-gold-500/15 px-3 py-1 text-xs font-medium text-gold-300 hover:bg-gold-500/25"
                >
                  В арбитраж
                </button>
              </div>
            ))}
          </div>
        </div>
        )}
      </div>
    </div>
  );
}

// =================== Users ===================
function AdminUsers() {
  const [users, setUsers] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const load = useCallback(() => {
    let cancelled = false;
    fetchAdminUsers()
      .then((data) => {
        if (!cancelled) setUsers(data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => { load(); }, [load]);

  async function toggleBlock(user: Profile) {
    try {
      await updateAdminUser(user.id, { is_blocked: !user.is_blocked });
      toast.success(user.is_blocked ? 'Пользователь разблокирован' : 'Пользователь заблокирован');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  async function changeRole(user: Profile, role: string) {
    try {
      await updateAdminUser(user.id, { role });
      toast.success('Роль изменена');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  async function toggleVerified(user: Profile) {
    try {
      await updateAdminUser(user.id, { verified: !user.verified });
      toast.success(user.verified ? 'Верификация снята' : 'Пользователь верифицирован');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  async function togglePhoneVerified(user: Profile) {
    try {
      await updateAdminUser(user.id, { phone_verified: !user.phone_verified });
      toast.success(user.phone_verified ? 'Телефон не подтверждён' : 'Телефон подтверждён');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  const filtered = users.filter((u) =>
    u.name.toLowerCase().includes(search.toLowerCase()) ||
    u.email.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div>
      <p style={{ fontSize: 12.5, lineHeight: 1.5, color: 'var(--muted)', marginBottom: 10 }}>
        Единое управление ролями: <b>Администратор</b> — полный доступ к админке и OkiOk Support;
        <b> Старший оператор</b> и <b>Оператор поддержки</b> — доступ к Support; <b>Бизнес</b> — аккаунт компании/магазина;
        <b> Пользователь</b> — обычный аккаунт.
      </p>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1 max-w-md">
          <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-cream-100/60" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Поиск пользователей..." className="input pl-10" />
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
          <UserPlus size={16} /> Создать аккаунт
        </button>
      </div>

      <CreateAccountModal open={createOpen} onClose={() => setCreateOpen(false)} onCreated={load} />

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-white/10 text-left text-xs text-cream-100/80">
            <tr>
              <th className="p-3 font-medium">Пользователь</th>
              <th className="p-3 font-medium">Роль</th>
              <th className="p-3 font-medium">Регистрация</th>
              <th className="p-3 font-medium">Статус</th>
              <th className="p-3 font-medium text-right">Действия</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/10">
            {loading ? (
              <tr><td colSpan={5} className="p-8 text-center text-cream-100/80">Загрузка...</td></tr>
            ) : filtered.map((u) => (
              <tr key={u.id} className="hover:bg-white/5">
                <td className="p-3">
                  <div className="flex items-center gap-2">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gold-500/15 text-xs font-bold text-gold-300">
                      {u.name?.[0] ?? '?'}
                    </div>
                    <div>
                      <p className="font-medium text-cream-50">
                        {u.name}
                        {u.verified && (
                          <span className="ml-1 text-[10px] font-semibold text-emerald-400">✓ verified</span>
                        )}
                      </p>
                      <p className="text-xs text-cream-100/80">{u.email}</p>
                    </div>
                  </div>
                </td>
                <td className="p-3">
                  <select
                    value={u.role}
                    onChange={(e) => changeRole(u, e.target.value)}
                    className="rounded-lg border border-white/10 px-2 py-1 text-xs"
                  >
                    <option value="user">Пользователь</option>
                    <option value="business">Бизнес</option>
                    <option value="operator">Оператор поддержки</option>
                    <option value="senior_operator">Старший оператор</option>
                    <option value="admin">Администратор</option>
                  </select>
                </td>
                <td className="p-3 text-xs text-cream-100/80">{formatDate(u.created_at)}</td>
                <td className="p-3">
                  <span className={cn('badge', u.is_blocked ? 'bg-coral-500/15 text-coral-400' : 'bg-coral-500/15 text-coral-400')}>
                    {u.is_blocked ? 'Заблокирован' : 'Активен'}
                  </span>
                  {u.rating !== undefined && u.rating > 0 && (
                    <span className="badge ml-1 bg-gold-500/15 text-gold-400">★ {u.rating}</span>
                  )}
                </td>
                <td className="p-3">
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    <button
                      onClick={() => toggleVerified(u)}
                      className="rounded-lg px-2.5 py-1.5 text-xs font-medium bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25"
                    >
                      {u.verified ? 'Снять верификацию' : 'Верифицировать'}
                    </button>
                    <button
                      onClick={() => togglePhoneVerified(u)}
                      className="rounded-lg px-2.5 py-1.5 text-xs font-medium bg-blue-500/15 text-blue-300 hover:bg-blue-500/25"
                    >
                      Тел.: {u.phone_verified ? '✓' : '—'}
                    </button>
                    <button
                      onClick={() => toggleBlock(u)}
                      className={cn('rounded-lg px-3 py-1.5 text-xs font-medium bg-coral-500/15 text-coral-400 hover:bg-coral-500/25')}
                    >
                      {u.is_blocked ? 'Разблокировать' : 'Заблокировать'}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// =================== Listings ===================
function AdminListings() {
  const [listings, setListings] = useState<Listing[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');

  const load = useCallback(() => {
    let cancelled = false;
    fetchAdminListings()
      .then((data) => {
        if (!cancelled) setListings(data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => { load(); }, [load]);

  async function changeStatus(id: string, status: string) {
    try {
      await updateAdminListingStatus(id, status);
      toast.success('Статус изменён');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  async function deleteListing(id: string) {
    if (!confirm('Удалить объявление навсегда?')) return;
    try {
      await deleteAdminListing(id);
      toast.success('Объявление удалено');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  const filtered = listings.filter((l) => {
    if (filter !== 'all' && l.status !== filter) return false;
    if (search && !l.title.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const statusFilters = [
    { key: 'all', label: 'Все' },
    { key: 'pending', label: 'На модерации' },
    { key: 'rejected', label: 'Отклонённые' },
    { key: 'active', label: 'Активные' },
    { key: 'boosted', label: 'Поднятые' },
    { key: 'blocked', label: 'Заблокированные' },
    { key: 'completed', label: 'Завершённые' },
  ];

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-cream-100/60" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Поиск объявлений..." className="input pl-10" />
        </div>
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        {statusFilters.map((f) => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            className={cn('rounded-lg px-3 py-1.5 text-sm', filter === f.key ? 'bg-gold-500/20 text-gold-400' : 'bg-ink-800/60 text-cream-100/80 hover:bg-ink-800')}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-white/10 text-left text-xs text-cream-100/80">
            <tr>
              <th className="p-3 font-medium">Объявление</th>
              <th className="p-3 font-medium">Продавец</th>
              <th className="p-3 font-medium">Цена</th>
              <th className="p-3 font-medium">Статус</th>
              <th className="p-3 font-medium text-right">Действия</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/10">
            {loading ? (
              <tr><td colSpan={5} className="p-8 text-center text-cream-100/80">Загрузка...</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={5} className="p-8 text-center text-cream-100/80">Нет объявлений</td></tr>
            ) : filtered.map((l) => (
              <tr key={l.id} className="hover:bg-white/5">
                <td className="p-3">
                  <div className="flex items-center gap-2">
                    <div className="h-10 w-14 shrink-0 overflow-hidden rounded-lg bg-ink-800/60">
                      {l.images?.[0] && <img src={l.images[0]} alt="" className="h-full w-full object-cover" />}
                    </div>
                    <div className="min-w-0">
                      <button onClick={() => navigate(`/product/${l.slug}`)} className="truncate text-left font-medium text-cream-50 hover:text-gold-400 max-w-[200px]">
                        {l.title}
                      </button>
                      {l.is_shop_product && (
                        <span className="ml-1 inline-block rounded bg-purple-500/20 px-1.5 py-0.5 text-[10px] font-bold text-purple-300">
                          ВИДЕО-ШОП
                        </span>
                      )}
                      {safeAttachmentUrl(l.video_url) && (
                        <a href={safeAttachmentUrl(l.video_url)!} target="_blank" rel="noopener noreferrer" className="ml-1 inline-block text-[10px] text-blue-400 hover:underline">
                          ▶ видео
                        </a>
                      )}
                      {safeAttachmentUrl(l.story_media_url) && (
                        <a href={safeAttachmentUrl(l.story_media_url)!} target="_blank" rel="noopener noreferrer" className="ml-1 inline-block text-[10px] text-emerald-400 hover:underline">
                          ▶ видео шопа
                        </a>
                      )}
                    </div>
                  </div>
                </td>
                <td className="p-3 text-xs text-cream-100/80">{l.profiles?.name}</td>
                <td className="p-3 font-medium text-gold-400">{formatPrice(l.price, l.currency)}</td>
                <td className="p-3">
                  <span className={cn('badge', getStatusColor(l.status))}>{getStatusLabel(l.status)}</span>
                </td>
                <td className="p-3">
                  <div className="flex justify-end gap-1">
                    {l.status === 'pending' && (
                      <>
                        <button onClick={() => changeStatus(l.id, 'active')} title="Одобрить" className="rounded-lg p-1.5 text-emerald-400 hover:bg-emerald-500/10">
                          <Check size={16} />
                        </button>
                        <button onClick={() => changeStatus(l.id, 'rejected')} title="Отклонить" className="rounded-lg p-1.5 text-coral-400 hover:bg-coral-500/10">
                          <Ban size={16} />
                        </button>
                      </>
                    )}
                    {l.status !== 'blocked' && l.status !== 'pending' && (
                      <button onClick={() => changeStatus(l.id, 'blocked')} title="Заблокировать" className="rounded-lg p-1.5 text-amber-600 hover:bg-amber-50">
                        <Ban size={16} />
                      </button>
                    )}
                    {l.status === 'blocked' && (
                      <button onClick={() => changeStatus(l.id, 'active')} title="Разблокировать" className="rounded-lg p-1.5 text-coral-400 hover:bg-coral-500/10">
                        <Check size={16} />
                      </button>
                    )}
                    <button onClick={() => deleteListing(l.id)} title="Удалить" className="rounded-lg p-1.5 text-coral-400 hover:bg-coral-500/10">
                      <Trash2 size={16} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// =================== Categories ===================
function AdminCategories({ categories, refresh }: { categories: Category[]; refresh: () => void }) {
  const [editing, setEditing] = useState<Category | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState({ name: '', slug: '', icon: 'Tag', parent_id: '', sort_order: 0 });

  const topCats = categories.filter((c) => !c.parent_id);

  // Глубина category вычисляется по цепочке parent_id, чтобы в селекте можно
  // было выбрать родителя любого уровня (в том числе второго для третьего).
  function categoryDepth(cat: Category): number {
    let depth = 0;
    let parentId = cat.parent_id;
    const seen = new Set<string>([cat.id]);
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      depth += 1;
      parentId = categories.find((c) => c.id === parentId)?.parent_id ?? null;
    }
    return depth;
  }

  function isDescendant(candidateId: string, ancestorId: string): boolean {
    let parentId = categories.find((c) => c.id === candidateId)?.parent_id ?? null;
    const seen = new Set<string>();
    while (parentId && !seen.has(parentId)) {
      if (parentId === ancestorId) return true;
      seen.add(parentId);
      parentId = categories.find((c) => c.id === parentId)?.parent_id ?? null;
    }
    return false;
  }

  const parentOptions = categories
    .map((cat) => ({ cat, depth: categoryDepth(cat) }))
    .sort((a, b) => a.depth - b.depth || a.cat.sort_order - b.cat.sort_order || a.cat.name.localeCompare(b.cat.name));

  function openCreate(parentId?: string) {
    setEditing(null);
    setForm({ name: '', slug: '', icon: 'Tag', parent_id: parentId ?? '', sort_order: 0 });
    setShowModal(true);
  }

  function openEdit(cat: Category) {
    setEditing(cat);
    setForm({
      name: cat.name, slug: cat.slug, icon: cat.icon, parent_id: cat.parent_id ?? '', sort_order: cat.sort_order,
    });
    setShowModal(true);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const slug = form.slug || slugify(form.name);
    if (!form.name.trim()) return;

    const payload = {
      name: form.name,
      slug,
      icon: form.icon,
      parent_id: form.parent_id || null,
      sort_order: form.sort_order,
    };

    try {
      if (editing) {
        await updateCategory(editing.id, payload);
        toast.success('Категория обновлена');
      } else {
        await createCategory(payload);
        toast.success('Категория создана');
      }
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Ошибка');
    }
    setShowModal(false);
    refresh();
  }

  async function deleteCat(cat: Category) {
    if (!confirm(`Удалить категорию "${cat.name}"?`)) return;
    try {
      await deleteCategory(cat.id);
      toast.success('Категория удалена');
      refresh();
    } catch (err: LegacyAny) {
      toast.error(err?.message ?? 'Ошибка');
    }
  }

  const iconOptions = ['Tag', 'Car', 'Home', 'Briefcase', 'Wrench', 'Tv', 'Smartphone', 'Laptop', 'Shirt', 'TreePine', 'PawPrint', 'Baby', 'Music', 'Package', 'Building', 'Store', 'Dumbbell', 'Book', 'Dog', 'Cat'];

  return (
    <div>
      <div className="mb-4 flex justify-end">
        <button onClick={() => openCreate()} className="btn-primary">
          <Plus size={18} /> Создать категорию
        </button>
      </div>

      <div className="space-y-3">
        {topCats.map((cat) => {
          const subs = categories.filter((c) => c.parent_id === cat.id);
          const Icon = ICON_MAP[cat.icon] ?? Tag;
          return (
            <div key={cat.id} className="card p-3">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-ink-800/60 text-cream-100/60">
                  <Icon size={18} />
                </div>
                <span className="flex-1 font-semibold text-cream-50">{cat.name}</span>
                <span className="text-xs text-cream-100/80">{cat.slug}</span>
                <span className={cn('badge', cat.is_active ? 'bg-coral-500/15 text-coral-400' : 'bg-ink-800/60 text-cream-100/80')}>
                  {cat.is_active ? 'Активна' : 'Скрыта'}
                </span>
                <button onClick={() => openCreate(cat.id)} className="rounded-lg p-1.5 text-cream-100/60 hover:bg-white/10" title="Добавить подкатегорию">
                  <Plus size={16} />
                </button>
                <button onClick={() => openEdit(cat)} className="rounded-lg p-1.5 text-cream-100/60 hover:bg-white/10 hover:text-gold-400">
                  <Edit size={16} />
                </button>
                <button onClick={() => deleteCat(cat)} className="rounded-lg p-1.5 text-cream-100/60 hover:bg-coral-500/10 hover:text-coral-400">
                  <Trash2 size={16} />
                </button>
              </div>
              {subs.length > 0 && (
                <div className="mt-2 ml-12 flex flex-wrap gap-2">
                  {subs.map((sub) => (
                    <span key={sub.id} className="inline-flex items-center gap-1 rounded-lg bg-ink-800/60 px-2.5 py-1 text-xs text-cream-100/80">
                      {sub.name}
                      <button onClick={() => openEdit(sub)} className="text-cream-100/60 hover:text-gold-400"><Edit size={12} /></button>
                      <button onClick={() => deleteCat(sub)} className="text-cream-100/60 hover:text-coral-400"><Trash2 size={12} /></button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <Modal open={showModal} onClose={() => setShowModal(false)} title={editing ? 'Редактировать категорию' : 'Новая категория'}>
        <form onSubmit={save} className="space-y-4">
          <div>
            <label className="label">Название</label>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input" required />
          </div>
          <div>
            <label className="label">Slug (URL)</label>
            <input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder={slugify(form.name) || 'auto'} className="input" />
          </div>
          <div>
            <label className="label">Иконка</label>
            <select value={form.icon} onChange={(e) => setForm({ ...form, icon: e.target.value })} className="input">
              {iconOptions.map((ic) => {
                return <option key={ic} value={ic}>{ic}</option>;
              })}
            </select>
          </div>
          <div>
            <label className="label">Родительская категория</label>
            <select value={form.parent_id} onChange={(e) => setForm({ ...form, parent_id: e.target.value })} className="input">
              <option value="">Нет (основная категория)</option>
              {parentOptions.map(({ cat, depth }) => {
                const invalid = Boolean(editing && (cat.id === editing.id || isDescendant(cat.id, editing.id)));
                return (
                  <option key={cat.id} value={cat.id} disabled={invalid}>
                    {'— '.repeat(depth)}{cat.name}
                  </option>
                );
              })}
            </select>
          </div>
          <div>
            <label className="label">Порядок сортировки</label>
            <input type="number" value={form.sort_order} onChange={(e) => setForm({ ...form, sort_order: Number(e.target.value) })} className="input" />
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => setShowModal(false)} className="btn-secondary flex-1">Отмена</button>
            <button type="submit" className="btn-primary flex-1"><Save size={18} /> Сохранить</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// =================== Settings ===================
/** Синонимы из JSONB/строки -> текст «ключ = значение, значение». */
function synonymsToText(raw: SiteSettings['search_synonyms']): string {
  if (!raw) return '';
  if (typeof raw === 'string') return raw;
  return Object.entries(raw)
    .map(([key, values]) => `${key} = ${Array.isArray(values) ? values.join(', ') : values}`)
    .join('\n');
}

/** Текст «ключ = значение, значение» -> объект для JSONB. */
function parseSynonymsText(text: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const line of text.split(/\r?\n/)) {
    const [left, right] = line.split('=');
    const key = left?.trim().toLowerCase();
    if (!key || !right) continue;
    const values = right.split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);
    if (values.length) out[key] = [...new Set(values)];
  }
  return out;
}

function AdminSettings({ settings, refresh }: { settings: SiteSettings | null; refresh: () => void }) {
  const [form, setForm] = useState({
    site_name: settings?.site_name ?? '',
    contact_name: settings?.contact_name ?? '',
    contact_inn: settings?.contact_inn ?? '',
    contact_email: settings?.contact_email ?? '',
    contact_phone: settings?.contact_phone ?? '',
    hero_title: settings?.hero_title ?? '',
    hero_subtitle: settings?.hero_subtitle ?? '',
    rules: settings?.rules ?? '',
    map_provider: settings?.map_provider ?? 'yandex',
    analytics_head: settings?.analytics_head ?? '',
    analytics_body: settings?.analytics_body ?? '',
    online_consultant_code: settings?.online_consultant_code ?? '',
    telegram_bot_token: settings?.telegram_bot_token ?? '',
    telegram_admin_chat_id: settings?.telegram_admin_chat_id ?? '',
    max_bot_token: settings?.max_bot_token ?? '',
    max_admin_chat_id: settings?.max_admin_chat_id ?? '',
    sms_provider: settings?.sms_provider ?? '',
    delivery_provider: settings?.delivery_provider ?? '',
    smtp_host: settings?.smtp_host ?? '',
    smtp_port: settings?.smtp_port ?? 587,
    smtp_secure: settings?.smtp_secure ?? 'STARTTLS',
    smtp_user: settings?.smtp_user ?? '',
    smtp_pass: settings?.smtp_pass ?? '',
    smtp_from_email: settings?.smtp_from_email ?? '',
    smtp_from_name: settings?.smtp_from_name ?? 'OkiOk',
  });
  const [requireEmailVerification, setRequireEmailVerification] = useState(
    settings?.require_email_verification ?? false
  );
  const [mailEnabled, setMailEnabled] = useState(settings?.mail_enabled ?? false);
  const [shopDomainsEnabled, setShopDomainsEnabled] = useState(settings?.shop_domains_enabled ?? true);
  const [safeDealsEnabled, setSafeDealsEnabled] = useState(settings?.safe_deals_enabled ?? false);
  const [searchSmart, setSearchSmart] = useState(settings?.search_smart_enabled ?? true);
  const [searchTypos, setSearchTypos] = useState(settings?.search_typo_tolerance ?? true);
  const [searchMinLength, setSearchMinLength] = useState(settings?.search_min_query_length ?? 2);
  const [searchSynonyms, setSearchSynonyms] = useState(synonymsToText(settings?.search_synonyms));
  const [testEmail, setTestEmail] = useState('');
  const [sendingTest, setSendingTest] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (settings) {
      setForm({
        site_name: settings.site_name,
        contact_name: settings.contact_name ?? '',
        contact_inn: settings.contact_inn ?? '',
        contact_email: settings.contact_email,
        contact_phone: settings.contact_phone,
        hero_title: settings.hero_title,
        hero_subtitle: settings.hero_subtitle,
        rules: settings.rules,
        map_provider: settings.map_provider ?? 'yandex',
        analytics_head: settings.analytics_head ?? '',
        analytics_body: settings.analytics_body ?? '',
        online_consultant_code: settings.online_consultant_code ?? '',
        telegram_bot_token: settings.telegram_bot_token ?? '',
        telegram_admin_chat_id: settings.telegram_admin_chat_id ?? '',
        max_bot_token: settings.max_bot_token ?? '',
        max_admin_chat_id: settings.max_admin_chat_id ?? '',
        sms_provider: settings.sms_provider ?? '',
        delivery_provider: settings.delivery_provider ?? '',
        smtp_host: settings.smtp_host ?? '',
        smtp_port: settings.smtp_port ?? 587,
        smtp_secure: settings.smtp_secure ?? 'STARTTLS',
        smtp_user: settings.smtp_user ?? '',
        smtp_pass: settings.smtp_pass ?? '',
        smtp_from_email: settings.smtp_from_email ?? '',
        smtp_from_name: settings.smtp_from_name ?? 'OkiOk',
      });
      setRequireEmailVerification(settings.require_email_verification ?? false);
      setMailEnabled(settings.mail_enabled ?? false);
      setShopDomainsEnabled(settings.shop_domains_enabled ?? true);
      setSafeDealsEnabled(settings.safe_deals_enabled ?? false);
      setSearchSmart(settings.search_smart_enabled ?? true);
      setSearchTypos(settings.search_typo_tolerance ?? true);
      setSearchMinLength(settings.search_min_query_length ?? 2);
      setSearchSynonyms(synonymsToText(settings.search_synonyms));
    }
  }, [settings]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await updateSettings({
        site_name: form.site_name,
        contact_name: form.contact_name,
        contact_inn: form.contact_inn,
        contact_email: form.contact_email,
        contact_phone: form.contact_phone,
        hero_title: form.hero_title,
        hero_subtitle: form.hero_subtitle,
        rules: form.rules,
        require_email_verification: requireEmailVerification,
        map_provider: form.map_provider,
        analytics_head: form.analytics_head,
        analytics_body: form.analytics_body,
        online_consultant_code: form.online_consultant_code,
        telegram_bot_token: form.telegram_bot_token,
        telegram_admin_chat_id: form.telegram_admin_chat_id,
        max_bot_token: form.max_bot_token,
        max_admin_chat_id: form.max_admin_chat_id,
        sms_provider: form.sms_provider,
        delivery_provider: form.delivery_provider,
        mail_enabled: mailEnabled,
        shop_domains_enabled: shopDomainsEnabled,
        safe_deals_enabled: safeDealsEnabled,
        search_smart_enabled: searchSmart,
        search_typo_tolerance: searchTypos,
        search_min_query_length: searchMinLength,
        search_synonyms: parseSynonymsText(searchSynonyms),
        smtp_host: form.smtp_host,
        smtp_port: form.smtp_port,
        smtp_secure: form.smtp_secure,
        smtp_user: form.smtp_user,
        smtp_pass: form.smtp_pass,
        smtp_from_email: form.smtp_from_email,
        smtp_from_name: form.smtp_from_name,
      });
      setSaving(false);
      toast.success('Настройки сохранены');
      refresh();
    } catch (err: LegacyAny) {
      setSaving(false);
      toast.error(err?.message ?? 'Ошибка');
    }
  }

  return (
    <div className="max-w-2xl">
      <form onSubmit={save} className="card space-y-4 p-6">
        <div>
          <label className="label">Название сайта</label>
          <input value={form.site_name} onChange={(e) => setForm({ ...form, site_name: e.target.value })} className="input" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">Название для контактов (ИП / ООО)</label>
            <input value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} className="input" placeholder="ИП Иванов И.И." />
          </div>
          <div>
            <label className="label">ИНН</label>
            <input value={form.contact_inn} onChange={(e) => setForm({ ...form, contact_inn: e.target.value })} className="input" placeholder="1234567890" />
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">Email для связи</label>
            <input value={form.contact_email} onChange={(e) => setForm({ ...form, contact_email: e.target.value })} className="input" />
          </div>
          <div>
            <label className="label">Телефон для связи</label>
            <input value={form.contact_phone} onChange={(e) => setForm({ ...form, contact_phone: e.target.value })} className="input" />
          </div>
        </div>
        <div className="flex items-center justify-between gap-4 rounded-lg bg-white/5 p-4">
          <div>
            <p className="font-medium text-cream-50">Требовать подтверждение email</p>
            <p className="text-xs text-cream-100/70">
              Если включено, новые пользователи должны подтвердить email кодом из письма при регистрации.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setRequireEmailVerification((v) => !v)}
            aria-pressed={requireEmailVerification}
            className={cn(
              'relative h-7 w-12 shrink-0 rounded-full transition-colors',
              requireEmailVerification ? 'bg-gold-400' : 'bg-white/15'
            )}
          >
            <span
              className={cn(
                'absolute top-1 h-5 w-5 rounded-full bg-white transition-all',
                requireEmailVerification ? 'left-6' : 'left-1'
              )}
            />
          </button>
        </div>

        <div>
          <label className="label">Заголовок на главной</label>
          <input value={form.hero_title} onChange={(e) => setForm({ ...form, hero_title: e.target.value })} className="input" />
        </div>
        <div>
          <label className="label">Подзаголовок на главной</label>
          <input value={form.hero_subtitle} onChange={(e) => setForm({ ...form, hero_subtitle: e.target.value })} className="input" />
        </div>
        <div>
          <label className="label">Правила публикации</label>
          <textarea value={form.rules} onChange={(e) => setForm({ ...form, rules: e.target.value })} rows={4} className="input resize-none" />
        </div>

        {/* ===== Интеграции ===== */}
        <div className="border-t border-white/10 pt-4">
          <h3 className="mb-3 font-display text-lg text-cream-50">Интеграции</h3>

          <div>
            <label className="label">Провайдер карт</label>
            <select value={form.map_provider} onChange={(e) => setForm({ ...form, map_provider: e.target.value })} className="input">
              <option value="yandex">Яндекс.Карты</option>
              <option value="google">Google Maps</option>
              <option value="osm">OpenStreetMap</option>
            </select>
          </div>

          <div className="mt-3">
            <label className="label">{'Аналитика в <head> (HTML-код)'}</label>
            <textarea value={form.analytics_head} onChange={(e) => setForm({ ...form, analytics_head: e.target.value })} rows={3} className="input resize-none font-mono text-xs" />
          </div>

          <div className="mt-3">
            <label className="label">Аналитика в body (HTML-код)</label>
            <textarea value={form.analytics_body} onChange={(e) => setForm({ ...form, analytics_body: e.target.value })} rows={3} className="input resize-none font-mono text-xs" />
          </div>

          <div className="mt-3">
            <label className="label">Код онлайн-консультанта (HTML-код)</label>
            <textarea value={form.online_consultant_code} onChange={(e) => setForm({ ...form, online_consultant_code: e.target.value })} rows={3} className="input resize-none font-mono text-xs" />
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Telegram Bot Token</label>
              <input value={form.telegram_bot_token} onChange={(e) => setForm({ ...form, telegram_bot_token: e.target.value })} className="input font-mono text-xs" placeholder="123456:ABC-..." />
            </div>
            <div>
              <label className="label">Telegram Admin Chat ID</label>
              <input value={form.telegram_admin_chat_id} onChange={(e) => setForm({ ...form, telegram_admin_chat_id: e.target.value })} className="input font-mono text-xs" placeholder="-100123456789" />
            </div>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">MAX Bot Token</label>
              <input value={form.max_bot_token} onChange={(e) => setForm({ ...form, max_bot_token: e.target.value })} className="input font-mono text-xs" placeholder="f9LHodD0cOLOEjdWQ..." />
            </div>
            <div>
              <label className="label">MAX Admin Chat ID</label>
              <input value={form.max_admin_chat_id} onChange={(e) => setForm({ ...form, max_admin_chat_id: e.target.value })} className="input font-mono text-xs" placeholder="12345678" />
            </div>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">SMS-провайдер</label>
              <input value={form.sms_provider} onChange={(e) => setForm({ ...form, sms_provider: e.target.value })} className="input" placeholder="(пусто = тестовый режим)" />
            </div>
            <div>
              <label className="label">Провайдер доставки</label>
              <input value={form.delivery_provider} onChange={(e) => setForm({ ...form, delivery_provider: e.target.value })} className="input" placeholder="(пусто = тестовый режим)" />
            </div>
          </div>
        </div>

        {/* ===== Почта / SMTP ===== */}
        <div className="border-t border-white/10 pt-4">
          <h3 className="mb-3 font-display text-lg text-cream-50">Поддомены магазинов</h3>
          <div className="flex items-center justify-between gap-4 rounded-lg bg-white/5 p-4">
            <div>
              <p className="font-medium text-cream-50">Услуга покупки и аренды доменов</p>
              <p className="text-xs text-cream-100/70">
                При выключении услуга полностью исчезает из кабинета и страницы услуг,
                покупка и одобрение заявок запрещены.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShopDomainsEnabled((v) => !v)}
              aria-pressed={shopDomainsEnabled}
              className={cn(
                'relative h-7 w-12 shrink-0 rounded-full transition-colors',
                shopDomainsEnabled ? 'bg-gold-400' : 'bg-white/15'
              )}
            >
              <span
                className={cn(
                  'absolute top-1 h-5 w-5 rounded-full bg-white transition-all',
                  shopDomainsEnabled ? 'left-6' : 'left-1'
                )}
              />
            </button>
          </div>
        </div>

        {/* ===== Безопасные сделки ===== */}
        <div className="border-t border-white/10 pt-4">
          <h3 className="mb-3 font-display text-lg text-cream-50">Безопасные сделки</h3>
          <div className="flex items-center justify-between gap-4 rounded-lg bg-white/5 p-4">
            <div>
              <p className="font-medium text-cream-50">Оплата через платформу (эскроу)</p>
              <p className="text-xs text-cream-100/70">
                При выключении споры и заказы скрыты из панелей и мобильного приложения,
                выплаты и возвраты по ним запрещены. Исторические данные сохраняются.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSafeDealsEnabled((v) => !v)}
              aria-pressed={safeDealsEnabled}
              className={cn(
                'relative h-7 w-12 shrink-0 rounded-full transition-colors',
                safeDealsEnabled ? 'bg-gold-400' : 'bg-white/15'
              )}
            >
              <span
                className={cn(
                  'absolute top-1 h-5 w-5 rounded-full bg-white transition-all',
                  safeDealsEnabled ? 'left-6' : 'left-1'
                )}
              />
            </button>
          </div>
        </div>

        {/* ===== Умный поиск ===== */}
        <div className="border-t border-white/10 pt-4">
          <h3 className="mb-3 font-display text-lg text-cream-50">Умный поиск</h3>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-4 rounded-lg bg-white/5 p-4">
              <div>
                <p className="font-medium text-cream-50">Разбивать запрос на слова и искать по релевантности</p>
                <p className="text-xs text-cream-100/70">
                  Все слова должны найтись (в заголовке, описании или категории), а совпадения
                  в заголовке поднимаются выше. Синонимы учитываются.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSearchSmart((v) => !v)}
                aria-pressed={searchSmart}
                className={cn(
                  'relative h-7 w-12 shrink-0 rounded-full transition-colors',
                  searchSmart ? 'bg-gold-400' : 'bg-white/15'
                )}
              >
                <span
                  className={cn(
                    'absolute top-1 h-5 w-5 rounded-full bg-white transition-all',
                    searchSmart ? 'left-6' : 'left-1'
                  )}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 rounded-lg bg-white/5 p-4">
              <div>
                <p className="font-medium text-cream-50">Прощать опечатки</p>
                <p className="text-xs text-cream-100/70">
                  Нечёткое совпадение (pg_trgm): «телефо» найдёт «телефон». Работает только вместе
                  с умным поиском.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSearchTypos((v) => !v)}
                aria-pressed={searchTypos}
                className={cn(
                  'relative h-7 w-12 shrink-0 rounded-full transition-colors',
                  searchTypos ? 'bg-gold-400' : 'bg-white/15'
                )}
              >
                <span
                  className={cn(
                    'absolute top-1 h-5 w-5 rounded-full bg-white transition-all',
                    searchTypos ? 'left-6' : 'left-1'
                  )}
                />
              </button>
            </div>

            <div>
              <label className="label">Минимальная длина слова запроса</label>
              <input
                type="number"
                min={1}
                max={10}
                value={searchMinLength}
                onChange={(e) => setSearchMinLength(Number(e.target.value))}
                className="input max-w-[160px]"
              />
            </div>

            <div>
              <label className="label">Синонимы (по строкам: слово = синоним, синоним)</label>
              <textarea
                value={searchSynonyms}
                onChange={(e) => setSearchSynonyms(e.target.value)}
                rows={4}
                className="input font-mono text-sm"
                placeholder={'телефон = смартфон, мобильник\nавто = машина'}
              />
            </div>
          </div>
        </div>

        <div className="border-t border-white/10 pt-4">
          <h3 className="mb-3 font-display text-lg text-cream-50">Почта (SMTP)</h3>

          <div className="flex items-center justify-between gap-4 rounded-lg bg-white/5 p-4">
            <div>
              <p className="font-medium text-cream-50">Включить отправку писем</p>
              <p className="text-xs text-cream-100/70">
                Письма регистрации и восстановления пароля отправляются только при включённой отправке.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setMailEnabled((v) => !v)}
              aria-pressed={mailEnabled}
              className={cn(
                'relative h-7 w-12 shrink-0 rounded-full transition-colors',
                mailEnabled ? 'bg-gold-400' : 'bg-white/15'
              )}
            >
              <span
                className={cn(
                  'absolute top-1 h-5 w-5 rounded-full bg-white transition-all',
                  mailEnabled ? 'left-6' : 'left-1'
                )}
              />
            </button>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">SMTP хост</label>
              <input value={form.smtp_host} onChange={(e) => setForm({ ...form, smtp_host: e.target.value })} className="input" placeholder="smtp.example.com" />
            </div>
            <div>
              <label className="label">SMTP порт</label>
              <input type="number" value={form.smtp_port} onChange={(e) => setForm({ ...form, smtp_port: Number(e.target.value) })} className="input" placeholder="587" />
            </div>
          </div>

          <div className="mt-3">
            <label className="label">Шифрование</label>
            <select value={form.smtp_secure} onChange={(e) => setForm({ ...form, smtp_secure: e.target.value })} className="input">
              <option value="STARTTLS">STARTTLS (587)</option>
              <option value="SSL">SSL (465)</option>
              <option value="TLS">TLS</option>
              <option value="NONE">Нет</option>
            </select>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">SMTP логин</label>
              <input value={form.smtp_user} onChange={(e) => setForm({ ...form, smtp_user: e.target.value })} className="input" placeholder="login@example.com" autoComplete="off" />
            </div>
            <div>
              <label className="label">SMTP пароль</label>
              <input type="password" value={form.smtp_pass} onChange={(e) => setForm({ ...form, smtp_pass: e.target.value })} className="input" placeholder="••••••••" autoComplete="new-password" />
            </div>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Email отправителя</label>
              <input value={form.smtp_from_email} onChange={(e) => setForm({ ...form, smtp_from_email: e.target.value })} className="input" placeholder="no-reply@okiok.ru" />
            </div>
            <div>
              <label className="label">Имя отправителя</label>
              <input value={form.smtp_from_name} onChange={(e) => setForm({ ...form, smtp_from_name: e.target.value })} className="input" placeholder="OkiOk" />
            </div>
          </div>
        </div>

        <button type="submit" disabled={saving} className="btn-primary">
          {saving ? <div className="h-5 w-5 animate-spin rounded-full border-2 border-white border-t-transparent" /> : <><Save size={18} /> Сохранить настройки</>}
        </button>
      </form>

      {/* Тестовое письмо */}
      <div className="card mt-4 space-y-3 p-6">
        <h3 className="font-display text-lg text-cream-50">Тестовое письмо</h3>
        <p className="text-xs text-cream-100/70">
          Отправьте тестовое письмо, чтобы проверить корректность SMTP-настроек. Нажмите «Сохранить настройки» перед отправкой.
        </p>
        <div className="flex gap-2">
          <input
            value={testEmail}
            onChange={(e) => setTestEmail(e.target.value)}
            placeholder="email@example.com"
            className="input flex-1"
          />
          <button
            type="button"
            disabled={sendingTest || !testEmail}
            onClick={async () => {
              setSendingTest(true);
              try {
                await sendTestMail(testEmail.trim());
                toast.success('Тестовое письмо отправлено');
                setTestEmail('');
              } catch (err: LegacyAny) {
                toast.error(err?.message ?? 'Ошибка отправки');
              } finally {
                setSendingTest(false);
              }
            }}
            className="btn-accent shrink-0"
          >
            <Send size={16} /> {sendingTest ? 'Отправка...' : 'Отправить'}
          </button>
        </div>
      </div>

      <div className="mt-6">
        <AdminNotificationSettingsPanel />
      </div>
    </div>
  );
}

// =================== Support (tickets) ===================
function AdminSupport() {
  const { user } = useAuth();
  const [tickets, setTickets] = useState<LegacyAnyArray>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [active, setActive] = useState<LegacyAny | null>(null);
  const [messages, setMessages] = useState<LegacyAnyArray>([]);
  const [reply, setReply] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);

  const load = useCallback(() => {
    let cancelled = false;
    fetchSupportTickets()
      .then((data) => { if (!cancelled) setTickets(data); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => { load(); }, [load]);

  async function openTicket(t: LegacyAny) {
    setActive(t);
    try {
      const data = await fetchMessages(t.id);
      setMessages(data);
    } catch {
      setMessages([]);
    }
  }

  async function sendReply() {
    if (!active || (!reply.trim() && !file) || !user) return;
    setSending(true);
    try {
      const data = await sendMessageWithAttachment(active.id, reply.trim(), file);
      setMessages((prev) => [...prev, data]);
      setReply('');
      setFile(null);
      if (active.ticket_status === 'open') {
        await updateTicketStatus(active.id, 'answered');
        setActive({ ...active, ticket_status: 'answered' });
        load();
      }
      toast.success('Ответ отправлен');
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка отправки');
    }
    setSending(false);
  }

  async function changeStatus(status: string) {
    if (!active) return;
    try {
      await updateTicketStatus(active.id, status);
      setActive({ ...active, ticket_status: status });
      toast.success('Статус обновлён');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  // ИИ-ассистент: черновик ответа по переписке (GigaChat на сервере).
  async function generateAiDraft() {
    if (!active) return;
    setAiBusy(true);
    try {
      const draft = await generateSupportAiDraft(active.id);
      setReply(draft);
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'ИИ не ответил, попробуйте позже');
    }
    setAiBusy(false);
  }

  const filtered = tickets.filter((t) => {
    if (filter === 'all') return true;
    return t.ticket_status === filter;
  });

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2">
        {(['all', 'open', 'answered', 'closed'] as const).map((s) => (
          <button
            key={s}
            onClick={() => setFilter(s)}
            className={cn(
              'rounded-lg px-3 py-1.5 text-sm font-medium',
              filter === s ? 'bg-coral-500/20 text-coral-400' : 'bg-ink-800/60 text-cream-100/80 hover:bg-ink-800'
            )}
          >
            {s === 'all' ? 'Все' : s === 'open' ? 'Открытые' : s === 'answered' ? 'Отвеченные' : 'Закрытые'}
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        {/* Ticket list */}
        <div className="card divide-y divide-white/10 overflow-y-auto lg:max-h-[70vh]">
          {loading ? (
            <div className="p-6 text-center text-sm text-cream-100/60">Загрузка...</div>
          ) : filtered.length === 0 ? (
            <div className="p-6 text-center text-sm text-cream-100/60">Нет обращений</div>
          ) : (
            filtered.map((t) => (
              <button
                key={t.id}
                onClick={() => openTicket(t)}
                className={cn(
                  'flex w-full flex-col gap-1 p-3 text-left transition-colors hover:bg-white/5',
                  active?.id === t.id && 'bg-coral-500/10'
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold text-cream-50">{t.subject || 'Обращение'}</span>
                  <span className={cn('badge shrink-0', t.ticket_status === 'closed' ? 'bg-ink-800/60 text-cream-100/70' : t.ticket_status === 'answered' ? 'bg-gold-500/15 text-gold-400' : 'bg-coral-500/15 text-coral-400')}>
                    {t.ticket_status === 'closed' ? 'Закрыт' : t.ticket_status === 'answered' ? 'Отвечен' : 'Открыт'}
                  </span>
                </div>
                <span className="truncate text-xs text-cream-100/70">
                  {t.other_participant?.name || 'Пользователь'}
                </span>
                <span className="truncate text-xs text-cream-100/50">{t.last_message}</span>
                <span className="text-[10px] text-cream-100/40">{formatDate(t.created_at)}</span>
              </button>
            ))
          )}
        </div>

        {/* Conversation */}
        <div className="card flex h-[70vh] flex-col overflow-hidden">
          {!active ? (
            <div className="flex flex-1 items-center justify-center text-sm text-cream-100/60">
              Выберите обращение
            </div>
          ) : (
            <>
              <div className="flex items-center gap-3 border-b border-white/10 p-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-coral-500/15 text-sm font-bold text-coral-400">
                  {(active.other_participant?.name || '?')[0]}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-cream-50">{active.subject || 'Обращение'}</p>
                  <p className="truncate text-xs text-cream-100/60">{active.other_participant?.name || 'Пользователь'}</p>
                </div>
                <select
                  value={active.ticket_status}
                  onChange={(e) => changeStatus(e.target.value)}
                  className="input w-auto text-xs"
                >
                  <option value="open">Открыт</option>
                  <option value="answered">Отвечен</option>
                  <option value="closed">Закрыт</option>
                </select>
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto p-4">
                {messages.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-sm text-cream-100/60">Нет сообщений</div>
                ) : (
                  messages.map((msg: LegacyAny) => {
                    const isAdminMsg = msg.sender_type === 'admin';
                    return (
                      <div key={msg.id} className={cn('flex', isAdminMsg ? 'justify-end' : 'justify-start')}>
                        <div className={cn('max-w-[78%] rounded-2xl px-4 py-2.5 text-sm', isAdminMsg ? 'bg-gold-500/20 text-cream-50' : 'bg-ink-800/60 text-cream-50')}>
                          {msg.body && <p className="whitespace-pre-wrap">{msg.body}</p>}
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-2">
                              {msg.attachments.map((a: LegacyAny) => {
                                const href = safeAttachmentUrl(a.file_path);
                                if (!href) return null;
                                return (
                                  <a key={a.id} href={href} target="_blank" rel="noreferrer" className="text-xs text-gold-400 hover:underline">
                                    {a.file_name || 'Вложение'}
                                  </a>
                                );
                              })}
                            </div>
                          )}
                          <p className={cn('mt-1 text-[10px]', isAdminMsg ? 'text-cream-100/60' : 'text-cream-100/80')}>
                            {formatDate(msg.created_at)}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="border-t border-white/10 p-3">
                {file && (
                  <div className="mb-2 flex items-center gap-2 rounded-lg bg-ink-800/60 px-3 py-2 text-xs text-cream-100/80">
                    {file.name}
                    <button onClick={() => setFile(null)} className="ml-auto text-coral-400 hover:underline">Убрать</button>
                  </div>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={generateAiDraft}
                    disabled={aiBusy || !active}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-white/10 text-cream-100/70 hover:border-gold-400/40 hover:text-gold-400 disabled:opacity-40"
                    title="ИИ-черновик ответа"
                    aria-label="ИИ-черновик ответа"
                  >
                    {aiBusy ? <span className="ok-spinner" /> : <Sparkles size={18} />}
                  </button>
                  <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/10 text-cream-100/70 hover:border-gold-400/40 hover:text-gold-400">
                    <Plus size={18} />
                    <input type="file" accept="image/*" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                  </label>
                  <input
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && sendReply()}
                    placeholder="Ответить пользователю..."
                    className="input flex-1"
                  />
                  <button onClick={sendReply} disabled={sending || (!reply.trim() && !file)} className="btn-primary shrink-0">
                    <Send size={18} />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// =================== Admin notification channels ===================
function AdminNotificationSettingsPanel() {
  const [settings, setSettings] = useState<AdminNotificationSettings>({ admin_email: true, admin_site: true });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetchAdminNotificationSettings()
      .then((s) => { if (!cancelled) setSettings(s); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  async function toggle(key: keyof AdminNotificationSettings) {
    const next = { ...settings, [key]: !settings[key] };
    setSettings(next);
    try {
      const saved = await updateAdminNotificationSettings({ [key]: next[key] });
      setSettings({ ...next, ...saved });
      toast.success('Настройки уведомлений обновлены');
    } catch (e: LegacyAny) {
      setSettings(settings);
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  const items = [
    { key: 'admin_site' as const, label: 'На сайте', desc: 'Бейдж и уведомления в панели администратора', icon: Bell },
    { key: 'admin_email' as const, label: 'Email', desc: 'Письма администраторам на почту (при настроенном SMTP)', icon: MailIcon },
  ];

  if (loading) return <div className="h-24 animate-pulse rounded-xl bg-ink-800/60" />;

  return (
    <div className="card divide-y divide-white/10">
      <div className="flex items-center gap-3 p-4">
        <Bell size={18} className="text-gold-400" />
        <h3 className="font-semibold text-cream-50">Каналы уведомлений администратора</h3>
      </div>
      {items.map((item) => {
        const Icon = item.icon;
        const value = settings[item.key];
        return (
          <div key={item.key} className="flex items-center justify-between gap-4 p-4">
            <div className="flex items-start gap-3">
              <Icon size={18} className={cn('mt-0.5', value ? 'text-gold-400' : 'text-cream-100/40')} />
              <div>
                <p className="font-medium text-cream-50">{item.label}</p>
                <p className="text-xs text-cream-100/60">{item.desc}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => toggle(item.key)}
              aria-pressed={value}
              className={cn('relative h-7 w-12 shrink-0 rounded-full transition-colors', value ? 'bg-gold-400' : 'bg-white/15')}
            >
              <span className={cn('absolute top-1 h-5 w-5 rounded-full bg-white transition-all', value ? 'left-6' : 'left-1')} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

// =================== Companies ===================
function AdminCompanies() {
  const [companies, setCompanies] = useState<LegacyAnyArray>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [editCompany, setEditCompany] = useState<LegacyAny | null>(null);

  const load = useCallback(() => {
    let cancelled = false;
    fetchAdminCompanies()
      .then((data) => {
        if (!cancelled) setCompanies(data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => { load(); }, [load]);

  async function toggleActive(c: LegacyAny) {
    try {
      await updateAdminCompany(c.id, { is_active: !c.is_active });
      toast.success(c.is_active ? 'Компания заблокирована' : 'Компания активирована');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  async function toggleRecommended(c: LegacyAny) {
    try {
      await updateAdminCompany(c.id, { is_recommended: !c.is_recommended });
      toast.success(c.is_recommended ? 'Рекомендация снята' : 'Магазин рекомендуем');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  async function deleteCompany(id: string) {
    if (!confirm('Удалить компанию навсегда?')) return;
    try {
      await deleteAdminCompany(id);
      toast.success('Компания удалена');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  const filtered = companies.filter((c) => {
    if (filter === 'pending' && c.status !== 'pending') return false;
    if (filter === 'active' && (c.status !== 'active' || !c.is_active)) return false;
    if (filter === 'blocked' && c.status !== 'rejected' && c.is_active) return false;
    if (filter === 'unverified' && c.verification_status === 'approved') return false;
    if (search && !c.name.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-cream-100/60" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Поиск компаний..." className="input pl-10" />
        </div>
        <select value={filter} onChange={(e) => setFilter(e.target.value)} className="input w-auto">
          <option value="all">Все</option>
          <option value="pending">На модерации</option>
          <option value="active">Активные</option>
          <option value="blocked">Заблокированные</option>
          <option value="unverified">Неверифицированные</option>
        </select>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-white/10 text-left text-xs text-cream-100/80">
            <tr>
              <th className="p-3 font-medium">Компания</th>
              <th className="p-3 font-medium">Рейтинг</th>
              <th className="p-3 font-medium">Создана</th>
              <th className="p-3 font-medium">Статус</th>
              <th className="p-3 font-medium text-right">Действия</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {loading ? (
              <tr><td colSpan={5} className="p-8 text-center text-cream-100/80">Загрузка...</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={5} className="p-8 text-center text-cream-100/80">Нет компаний</td></tr>
            ) : filtered.map((c) => (
              <tr key={c.id} className="hover:bg-white/5">
                <td className="p-3">
                  <div className="flex items-center gap-2">
                    <div className="h-8 w-8 shrink-0 overflow-hidden rounded-lg bg-ink-800/60">
                      {c.logo ? <img src={c.logo} alt="" className="h-full w-full object-cover" /> : (
                        <div className="flex h-full w-full items-center justify-center text-xs text-cream-100/60"><Store size={14} /></div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <button onClick={() => navigate(`/company/${c.slug}`)} className="block truncate text-left font-medium text-cream-50 hover:text-gold-400">
                        {c.name}<VerifiedIcon company={{ is_verified: !!c.is_verified, verification_status: c.verification_status }} />
                      </button>
                      <p className="text-xs text-cream-100/80">/{c.slug}</p>
                    </div>
                  </div>
                </td>
                <td className="p-3 text-xs text-cream-100/80">{Number(c.rating ?? 0).toFixed(1)} ({c.reviews_count ?? 0})</td>
                <td className="p-3 text-xs text-cream-100/80">{formatDate(c.created_at)}</td>
                <td className="p-3">
                  <div className="flex flex-wrap gap-1">
                    {c.status === 'pending' && (
                      <span className="badge bg-amber-500/15 text-amber-400">На модерации</span>
                    )}
                    {c.status === 'rejected' && (
                      <span className="badge bg-coral-500/15 text-coral-400">Не одобрена</span>
                    )}
                    {c.status === 'active' && (
                      <span className="badge bg-emerald-500/15 text-emerald-400">Активна</span>
                    )}
                    {!c.is_active && (
                      <span className="badge bg-coral-500/15 text-coral-400">Заблок.</span>
                    )}
                    {c.is_recommended && <span className="badge bg-emerald-500/15 text-emerald-400">Рекомендуем</span>}
                    {c.verification_status === 'approved' && <span className="badge bg-emerald-500/15 text-emerald-400">Проверена</span>}
                    {c.verification_status === 'pending' && <span className="badge bg-amber-500/15 text-amber-400">На проверке</span>}
                    {c.verification_status === 'rejected' && <span className="badge bg-coral-500/15 text-coral-400">Верификация отклонена</span>}
                  </div>
                </td>
                <td className="p-3 text-right">
                  <div className="flex justify-end gap-1">
                    <button onClick={() => setEditCompany(c)} title="Редактировать" className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-cream-100/60 hover:bg-gold-500/10 hover:text-gold-400">
                      <Edit size={14} />
                    </button>
                    <button
                      onClick={() => navigate('/admin/verification')}
                      title={c.verification_status === 'approved' ? 'Верифицирована администрацией' : 'Открыть проверку компаний'}
                      className={cn(
                        'flex h-8 w-8 items-center justify-center rounded-lg border',
                        c.verification_status === 'approved'
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'
                          : 'border-white/10 text-cream-100/60 hover:bg-emerald-500/10 hover:text-emerald-400'
                      )}
                    >
                      <Shield size={14} />
                    </button>
                    <button onClick={() => toggleRecommended(c)} title="Рекомендуем в Шопах" className={cn('flex h-8 w-8 items-center justify-center rounded-lg border', c.is_recommended ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400' : 'border-white/10 text-cream-100/60 hover:bg-emerald-500/10 hover:text-emerald-400')}>
                      <Star size={14} fill={c.is_recommended ? 'currentColor' : 'none'} />
                    </button>
                    <button onClick={() => toggleActive(c)} title="Блокировка" className={cn('flex h-8 w-8 items-center justify-center rounded-lg border', !c.is_active ? 'border-coral-500/40 bg-coral-500/15 text-coral-400' : 'border-white/10 text-cream-100/60 hover:bg-coral-500/10 hover:text-coral-400')}>
                      <Ban size={14} />
                    </button>
                    <button onClick={() => deleteCompany(c.id)} title="Удалить" className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-cream-100/60 hover:bg-coral-500/10 hover:text-coral-400">
                      <Trash2 size={14} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editCompany && (
        <AdminCompanyEditModal company={editCompany} onClose={() => setEditCompany(null)} onSaved={load} />
      )}
    </div>
  );
}

// =================== Companies on moderation ===================
function AdminCompaniesModeration({ initialTab = 'moderation' }: {
  initialTab?: 'moderation' | 'verification';
}) {
  const [companies, setCompanies] = useState<LegacyAnyArray>([]);
  const [loading, setLoading] = useState(true);
  const [innerTab, setInnerTab] = useState<'moderation' | 'verification'>(initialTab);

  const load = useCallback(() => {
    let cancelled = false;
    fetchAdminPendingCompanies()
      .then((data) => {
        if (!cancelled) setCompanies(data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => { load(); }, [load]);

  async function approve(c: LegacyAny) {
    try {
      await updateAdminCompany(c.id, { status: 'active', is_active: true });
      toast.success(`Компания «${c.name}» одобрена`);
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  async function reject(c: LegacyAny) {
    if (!confirm(`Отклонить компанию «${c.name}»?`)) return;
    try {
      await updateAdminCompany(c.id, { status: 'rejected', is_active: false });
      toast.success(`Компания «${c.name}» отклонена`);
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  async function removeCompany(id: string) {
    if (!confirm('Удалить компанию навсегда?')) return;
    try {
      await deleteAdminCompany(id);
      toast.success('Компания удалена');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  return (
    <div>
      <div className="ok-tabbar vf-admin-tabs" style={{ marginBottom: 16 }}>
        <button type="button" className={cn('ok-tab', innerTab === 'moderation' && 'active')}
          onClick={() => setInnerTab('moderation')}>
          Модерация компаний
        </button>
        <button type="button" className={cn('ok-tab', innerTab === 'verification' && 'active')}
          onClick={() => setInnerTab('verification')}>
          Проверка компаний
        </button>
      </div>

      {innerTab === 'verification' ? (
        <AdminVerificationQueue />
      ) : (
      <>
      <div className="mb-4 flex items-center gap-3">
        <h2 className="text-lg font-bold text-cream-50">Компании на модерации</h2>
        <span className="badge bg-gold-500/15 text-gold-400">{companies.length}</span>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-white/10 text-left text-xs text-cream-100/80">
            <tr>
              <th className="p-3 font-medium">Компания</th>
              <th className="p-3 font-medium">Владелец</th>
              <th className="p-3 font-medium">ИНН/ОГРН</th>
              <th className="p-3 font-medium">Сайт</th>
              <th className="p-3 font-medium">Описание</th>
              <th className="p-3 font-medium">Создана</th>
              <th className="p-3 font-medium text-right">Действия</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {loading ? (
              <tr><td colSpan={7} className="p-8 text-center text-cream-100/80">Загрузка...</td></tr>
            ) : companies.length === 0 ? (
              <tr><td colSpan={7} className="p-8 text-center text-cream-100/80">Нет компаний, ожидающих модерации</td></tr>
            ) : companies.map((c) => (
              <tr key={c.id} className="hover:bg-white/5">
                <td className="p-3">
                  <div className="flex items-center gap-2">
                    <div className="h-8 w-8 shrink-0 overflow-hidden rounded-lg bg-ink-800/60">
                      {c.logo ? <img src={c.logo} alt="" className="h-full w-full object-cover" /> : (
                        <div className="flex h-full w-full items-center justify-center text-xs text-cream-100/60"><Store size={14} /></div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <button onClick={() => navigate(`/company/${c.slug}`)} className="block truncate text-left font-medium text-cream-50 hover:text-gold-400">
                        {c.name}<VerifiedIcon company={{ is_verified: !!c.is_verified, verification_status: c.verification_status }} />
                      </button>
                      <p className="text-xs text-cream-100/60">/{c.slug}</p>
                    </div>
                  </div>
                </td>
                <td className="p-3 text-xs text-cream-100/80">{c.owner_name || '—'}</td>
                <td className="p-3 text-xs text-cream-100/80">{c.inn || '—'}</td>
                <td className="p-3 text-xs text-cream-100/80">{(() => {
                  const href = safeExternalUrl(c.website);
                  return href ? <a href={href} target="_blank" rel="noreferrer" className="text-gold-400 hover:underline">{c.website}</a> : '—';
                })()}</td>
                <td className="p-3 text-xs text-cream-100/80 max-w-[240px]">
                  <p className="line-clamp-2">{c.description || '—'}</p>
                </td>
                <td className="p-3 text-xs text-cream-100/80">{formatDate(c.created_at)}</td>
                <td className="p-3 text-right">
                  <div className="flex justify-end gap-1">
                    <button onClick={() => approve(c)} title="Одобрить" className="flex h-8 items-center gap-1 rounded-lg bg-gold-500/15 px-2 text-xs font-semibold text-gold-400 hover:bg-gold-500/25">
                      <Check size={14} /> Одобрить
                    </button>
                    <button onClick={() => reject(c)} title="Отклонить" className="flex h-8 items-center gap-1 rounded-lg border border-white/10 px-2 text-xs font-semibold text-cream-100/70 hover:bg-coral-500/10 hover:text-coral-400">
                      <Ban size={14} /> Отклонить
                    </button>
                    <button onClick={() => removeCompany(c.id)} title="Удалить" className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-cream-100/60 hover:bg-coral-500/10 hover:text-coral-400">
                      <Trash2 size={14} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </>
      )}
    </div>
  );
}

function AdminCompanyEditModal({ company, onClose, onSaved }: { company: LegacyAny; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    name: company.name ?? '',
    description: company.description ?? '',
    phone: company.phone ?? '',
    email: company.email ?? '',
    website: company.website ?? '',
    address: company.address ?? '',
    is_active: company.is_active ?? true,
    rating: company.rating ?? 0,
  });
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      // Админская модалка должна идти через админский PATCH: обычный
      // /companies/:id не разрешает is_verified и молча игнорировал галочку.
      await updateAdminCompany(company.id, {
        name: form.name.trim(),
        description: form.description,
        phone: form.phone,
        email: form.email,
        website: form.website,
        address: form.address,
        is_active: form.is_active,
      });
      setSaving(false);
      toast.success('Компания обновлена');
      onSaved();
      onClose();
    } catch (err: LegacyAny) {
      setSaving(false);
      toast.error(err?.message ?? 'Ошибка');
    }
  }

  return (
    <Modal open onClose={onClose} title="Редактирование компании" size="lg">
      <form onSubmit={save} className="space-y-3">
        <div>
          <label className="label">Название</label>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input" />
        </div>
        <div>
          <label className="label">Описание</label>
          <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} className="input resize-none" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Телефон</label>
            <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="input" />
          </div>
          <div>
            <label className="label">Email</label>
            <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="input" />
          </div>
          <div>
            <label className="label">Сайт</label>
            <input value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} className="input" />
          </div>
          <div>
            <label className="label">Рейтинг</label>
            <input type="number" step="0.1" min="0" max="5" value={form.rating} onChange={(e) => setForm({ ...form, rating: Number(e.target.value) })} className="input" />
          </div>
        </div>
        <div>
          <label className="label">Адрес</label>
          <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="input" />
        </div>
        <p className="text-xs text-cream-100/50">
          Верификация выполняется только через раздел «Проверка компаний» после проверки реквизитов администратором.
        </p>
        <div className="flex gap-4">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} className="h-4 w-4 rounded border-white/20 text-gold-500" />
            Активна
          </label>
        </div>
        <div className="flex gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-secondary flex-1">Отмена</button>
          <button type="submit" disabled={saving} className="btn-primary flex-1">
            {saving ? 'Сохранение...' : 'Сохранить'}
          </button>
        </div>
      </form>
    </Modal>
  );
}


// =================== Admin: Payment Providers ===================
function AdminPaymentProviders() {
  const [providers, setProviders] = useState<LegacyAnyArray>([]);
  const [loading, setLoading] = useState(true);
  const [edit, setEdit] = useState<LegacyAny>(null);

  const load = useCallback(async () => {
    try {
      const { fetchAdminPaymentProviders } = await import('@/lib/api');
      setProviders(await fetchAdminPaymentProviders());
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка загрузки');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const toggle = async (p: LegacyAny, field: 'enabled' | 'test_mode') => {
    try {
      const { updateAdminPaymentProvider } = await import('@/lib/api');
      await updateAdminPaymentProvider(p.id, { [field]: !p[field] });
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  };

  const save = async () => {
    if (!edit) return;
    // textarea редактирует JSON как текст — перед отправкой обязательно
    // парсим и показываем ошибку, иначе на сервер уходит строка и настройки
    // платёжного провайдера молча ломаются.
    let config: Record<string, unknown>;
    try {
      const raw = typeof edit.config === 'string' ? edit.config : JSON.stringify(edit.config ?? {});
      const parsed = raw.trim() ? JSON.parse(raw) : {};
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Ожидается JSON-объект');
      config = parsed;
    } catch (e: LegacyAny) {
      toast.error(`Некорректный JSON: ${e?.message ?? 'ошибка синтаксиса'}`);
      return;
    }
    try {
      const { createAdminPaymentProvider, updateAdminPaymentProvider } = await import('@/lib/api');
      if (edit.isNew) {
        await createAdminPaymentProvider({
          code: edit.code, name: edit.name, enabled: edit.enabled, test_mode: edit.test_mode, config,
        });
      } else {
        await updateAdminPaymentProvider(edit.id, {
          name: edit.name, enabled: edit.enabled, test_mode: edit.test_mode, config,
        });
      }
      setEdit(null);
      toast.success('Сохранено');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  };

  if (loading) return <p className="text-cream-100/70">Загрузка...</p>;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-cream-50">Платёжные системы</h2>
        <button
          onClick={() => setEdit({ isNew: true, code: '', name: '', enabled: false, test_mode: true, config: {} })}
          className="btn-accent"
        >
          <Plus size={16} /> Добавить
        </button>
      </div>
      <p className="text-xs text-cream-100/50">Поддерживаются только: ЮMoney, ЮKassa, РобоКасса, Т-Банк, Lava.</p>

      <div className="grid gap-3 sm:grid-cols-2">
        {providers.map((p) => (
          <div key={p.id} className="rounded-2xl bg-ink-800/60 p-4">
            <div className="mb-2 flex items-center justify-between">
              <div>
                <div className="font-semibold text-cream-50">{p.name}</div>
                <div className="text-xs text-cream-100/50">{p.code}</div>
              </div>
              <div className="flex items-center gap-1">
                <button onClick={() => toggle(p, 'enabled')} className={cn('rounded-lg px-3 py-1 text-xs font-medium', p.enabled ? 'bg-[#34d399]/15 text-[#34d399]' : 'bg-ink-900 text-cream-100/60')}>
                  {p.enabled ? 'Активна' : 'Выкл'}
                </button>
                <button onClick={() => toggle(p, 'test_mode')} className="rounded-lg bg-ink-900 px-3 py-1 text-xs font-medium text-cream-100/60">
                  {p.test_mode ? 'Тест' : 'Боевой'}
                </button>
              </div>
            </div>
            <button onClick={() => setEdit({ ...p, config: p.config || {} })} className="btn-secondary w-full text-sm">
              <Edit size={14} /> Настроить
            </button>
          </div>
        ))}
      </div>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.isNew ? 'Добавить систему' : `Настройка: ${edit?.name}`}>
        {edit && (
          <div className="space-y-3">
            <div>
              <label className="label">Код системы</label>
              <input
                value={edit.code}
                disabled={!edit.isNew}
                onChange={(e) => setEdit({ ...edit, code: e.target.value })}
                className="input"
                placeholder="yoomoney | yookassa | robokassa | tbank | lava"
              />
            </div>
            <div>
              <label className="label">Название</label>
              <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} className="input" />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={edit.enabled} onChange={(e) => setEdit({ ...edit, enabled: e.target.checked })} className="h-4 w-4 rounded border-white/20" />
              Активна
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={edit.test_mode} onChange={(e) => setEdit({ ...edit, test_mode: e.target.checked })} className="h-4 w-4 rounded border-white/20" />
              Тестовый режим
            </label>
            <div>
              <label className="label">Ключи API (JSON)</label>
              <textarea
                value={typeof edit.config === 'string' ? edit.config : JSON.stringify(edit.config, null, 2)}
                onChange={(e) => setEdit({ ...edit, config: e.target.value })}
                rows={6}
                className="input font-mono text-xs"
                placeholder='{"secret_key": "...", "shop_id": "...", "merchant_id": "..."}'
              />
            </div>
            <div className="flex gap-2">
              <button onClick={() => setEdit(null)} className="btn-secondary flex-1">Отмена</button>
              <button onClick={save} className="btn-primary flex-1">Сохранить</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

// =================== Заказы / аукционы / арбитраж (admin) ===================
// Удалены вместе с подсистемами безопасных сделок и аукционов.

// =================== Admin: Отзывы ===================
function AdminReviewsTab() {
  const [reviews, setReviews] = useState<LegacyAnyArray>([]);
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { getAdminReviews } = await import('@/lib/api');
      const data = await getAdminReviews({
        type: (typeFilter as LegacyAny) || undefined,
        status: statusFilter || undefined,
        limit: 200,
      });
      setReviews(data);
    } catch { /* ignore */ }
    setLoading(false);
  }, [typeFilter, statusFilter]);

  useEffect(() => { load(); }, [load]);

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2">
        {[['', 'Все'], ['user', 'Пользователи'], ['company', 'Компании'], ['listing', 'Товары']].map(([val, label]) => (
          <button key={val} onClick={() => setTypeFilter(val)} className={cn('rounded-lg px-3 py-1.5 text-sm font-medium', typeFilter === val ? 'bg-gold-500/20 text-gold-400' : 'bg-ink-800/60 text-cream-100/80 hover:bg-ink-800')}>
            {label}
          </button>
        ))}
      </div>
      {loading ? (
        <div className="space-y-3">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-16 animate-pulse rounded-xl bg-ink-800/60" />)}</div>
      ) : reviews.length === 0 ? (
        <div className="card py-12 text-center text-cream-100/70">Нет отзывов</div>
      ) : (
        <div className="space-y-3">
          {reviews.map((r) => (
            <div key={r.id} className="card p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Star size={14} className="fill-gold-400 text-gold-400" />
                  <span className="text-sm font-semibold text-cream-50">{r.reviewer_name || '—'}</span>
                  <span className="text-xs text-cream-100/60">{r.target_user_id ? 'Пользователь' : r.company_id ? 'Компания' : 'Товар'}</span>
                </div>
                <span className={cn('badge', r.status === 'visible' ? 'bg-emerald-500/15 text-emerald-400' : 'bg-coral-500/15 text-coral-400')}>{r.status}</span>
              </div>
              {r.title && <p className="mt-2 text-sm font-semibold text-cream-50">{r.title}</p>}
              <p className="mt-1 text-sm text-cream-100/80">{r.comment || 'Без текста'}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// =================== Admin: Жалобы на отзывы ===================
function AdminReviewComplaintsTab() {
  const [complaints, setComplaints] = useState<LegacyAnyArray>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { getAdminReviewComplaints } = await import('@/lib/api');
      const data = await getAdminReviewComplaints();
      setComplaints(data);
    } catch { /* ignore */ }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  async function resolve(c: LegacyAny, decision: 'keep' | 'hide' | 'delete') {
    if (!window.confirm(`Применить решение: ${decision}?`)) return;
    try {
      const { resolveReviewComplaint } = await import('@/lib/api');
      await resolveReviewComplaint(c.id, decision);
      toast.success('Жалоба решена');
      load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  return (
    <div className="space-y-3">
      {loading ? (
        <div className="space-y-3">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-20 animate-pulse rounded-xl bg-ink-800/60" />)}</div>
      ) : complaints.length === 0 ? (
        <div className="card py-12 text-center text-cream-100/70">Нет жалоб на отзывы</div>
      ) : (
        complaints.map((c) => (
          <div key={c.id} className="card p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-cream-50">{c.reason}</p>
              <span className={cn('badge', c.status === 'open' ? 'bg-amber-500/15 text-amber-400' : 'bg-ink-800/60 text-cream-100/80')}>{c.status}</span>
            </div>
            <p className="mt-1 text-sm text-cream-100/80">{c.review_comment || 'Без текста отзыва'}</p>
            <p className="mt-1 text-xs text-cream-100/60">Жалоба от: {c.reporter_name || '—'}</p>
            {c.status === 'open' && (
              <div className="mt-3 flex flex-wrap gap-2">
                <button onClick={() => resolve(c, 'keep')} className="btn-secondary">Оставить</button>
                <button onClick={() => resolve(c, 'hide')} className="btn-secondary">Скрыть</button>
                <button onClick={() => resolve(c, 'delete')} className="btn-danger">Удалить</button>
              </div>
            )}
          </div>
        ))
      )}
    </div>
  );
}

// =================== Admin: Stories (модерация) ===================
function AdminStoriesTab() {
  const [stories, setStories] = useState<LegacyAnyArray>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [includeExpired, setIncludeExpired] = useState(false);
  const [modalStory, setModalStory] = useState<LegacyAny>(null);

  const load = useCallback(async (reset = false) => {
    if (reset) { setLoading(true); setOffset(0); }
    else setLoadingMore(true);
    try {
      const { getAdminUserStories } = await import('@/lib/api');
      const data = await getAdminUserStories({
        limit: 20,
        offset: reset ? 0 : offset,
        search: search || undefined,
        include_all: includeExpired,
      });
      if (reset) setStories(data.stories);
      else setStories((prev) => [...prev, ...data.stories]);
      setHasMore(data.has_more);
      setOffset(reset ? data.stories.length : offset + data.stories.length);
    } catch { /* ignore */ }
    setLoading(false);
    setLoadingMore(false);
  }, [offset, search, includeExpired]);

  // `load` зависит от offset и при сбросе сама обновляет его; включение её
  // в deps вызвало бы повторный запрос после каждого ответа.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(true); }, [search, includeExpired]);

  async function remove(s: LegacyAny) {
    if (!window.confirm('Удалить историю?')) return;
    try {
      const { deleteUserStory } = await import('@/lib/api');
      await deleteUserStory(s.id);
      toast.success('История удалена');
      if (modalStory?.id === s.id) setModalStory(null);
      load(true);
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  async function moderate(s: LegacyAny, status: string) {
    if (!s.listing_id) return;
    try {
      await updateAdminListingStatus(s.listing_id, status);
      toast.success(status === 'active' ? 'Одобрено' : 'Отклонено');
      if (modalStory?.id === s.id) setModalStory({ ...modalStory, listing_status: status });
      load(true);
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Ошибка');
    }
  }

  const filtered = stories.filter((s) => {
    if (statusFilter === 'all') return true;
    if (statusFilter === 'pending') return s.listing_status === 'pending';
    if (statusFilter === 'active') return s.listing_status === 'active' || !s.listing_status;
    return true;
  });

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') setSearch(searchInput); }}
          placeholder="Поиск по имени или товару..."
          className="input flex-1 min-w-[200px]"
        />
        <button onClick={() => setSearch(searchInput)} className="btn-secondary">Найти</button>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="input w-auto">
          <option value="all">Все</option>
          <option value="pending">На модерации</option>
          <option value="active">Активные</option>
        </select>
        <label className="flex items-center gap-2 text-sm text-cream-100/70">
          <input type="checkbox" checked={includeExpired} onChange={(e) => setIncludeExpired(e.target.checked)} className="h-4 w-4" />
          Показать истёкшие
        </label>
      </div>

      {loading ? (
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-8">
          {Array.from({ length: 12 }).map((_, i) => <div key={i} className="aspect-[9/16] animate-pulse rounded-lg bg-ink-800/60" />)}
        </div>
      ) : filtered.length === 0 ? (
        <div className="card py-12 text-center text-cream-100/70">Нет историй</div>
      ) : (
        <>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-8">
            {filtered.map((s) => (
              <button
                key={s.id}
                onClick={() => setModalStory(s)}
                className="group relative aspect-[9/16] overflow-hidden rounded-lg border border-white/10 bg-ink-800/60 transition-all hover:border-gold-400/40 hover:shadow-lg"
              >
                {s.media_type === 'video' ? (
                  <video src={s.media_url} poster={s.cover_image || undefined} muted playsInline preload="metadata" className="h-full w-full object-cover" />
                ) : (
                  <img src={s.media_url} alt="" className="h-full w-full object-cover" />
                )}
                {s.listing_status === 'pending' && (
                  <span className="absolute left-1 top-1 rounded bg-amber-500/80 px-1 py-0.5 text-[8px] font-bold text-ink-950">
                    МОДЕР
                  </span>
                )}
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-1.5 pt-4">
                  <p className="truncate text-[10px] font-medium text-cream-50">{s.user_name || 'Неизвестный'}</p>
                </div>
              </button>
            ))}
          </div>
          {hasMore && (
            <div className="mt-4 text-center">
              <button onClick={() => load(false)} disabled={loadingMore} className="btn-secondary">
                {loadingMore ? 'Загрузка...' : 'Загрузить ещё'}
              </button>
            </div>
          )}
        </>
      )}

      {modalStory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4" onClick={() => setModalStory(null)}>
          <div className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-white/10 bg-ink-900 p-4" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => setModalStory(null)} className="absolute right-3 top-3 z-10 rounded-full bg-black/50 p-1.5 text-white hover:bg-black/70">
              <X size={18} />
            </button>
            <div className="aspect-[9/16] max-h-[60vh] overflow-hidden rounded-xl bg-ink-950">
              {modalStory.media_type === 'video' ? (
                <video src={modalStory.media_url} poster={modalStory.cover_image || undefined} controls autoPlay muted playsInline className="h-full w-full object-contain" />
              ) : (
                <img src={modalStory.media_url} alt="" className="h-full w-full object-contain" />
              )}
            </div>
            <div className="mt-4 space-y-3">
              <div>
                <p className="text-sm font-medium text-cream-50">{modalStory.user_name || 'Неизвестный'}</p>
                {modalStory.listing_title && (
                  <p className="text-xs font-semibold text-cream-100/80">{modalStory.listing_title}</p>
                )}
                {modalStory.listing_description && (
                  <p className="mt-1 text-sm text-cream-100/70">{modalStory.listing_description}</p>
                )}
                {modalStory.caption && modalStory.caption !== modalStory.listing_title && (
                  <p className="mt-1 text-sm text-cream-100/60 italic">{modalStory.caption}</p>
                )}
                <div className="mt-2 flex flex-wrap gap-3 text-xs text-cream-100/60">
                  {modalStory.listing_price != null && (
                    <span className="font-semibold text-gold-400">{Number(modalStory.listing_price).toLocaleString('ru-RU')} ₽</span>
                  )}
                  {modalStory.listing_city && <span>📍 {modalStory.listing_city}</span>}
                  {modalStory.media_type && <span>📎 {modalStory.media_type === 'video' ? 'Видео' : 'Фото'}</span>}
                </div>
                {modalStory.listing_status && modalStory.listing_status !== 'active' && (
                  <span className="mt-1 inline-block rounded bg-amber-500/20 px-2 py-0.5 text-xs font-bold text-amber-300">
                    {modalStory.listing_status === 'pending' ? 'НА МОДЕРАЦИИ' : modalStory.listing_status}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {modalStory.listing_id && modalStory.listing_status === 'pending' && (
                  <>
                    <button onClick={() => moderate(modalStory, 'active')} className="flex-1 rounded-lg bg-emerald-500/15 px-4 py-2.5 text-sm font-semibold text-emerald-400 transition-colors hover:bg-emerald-500/25">
                      ✓ Одобрить
                    </button>
                    <button onClick={() => moderate(modalStory, 'rejected')} className="flex-1 rounded-lg bg-coral-500/15 px-4 py-2.5 text-sm font-semibold text-coral-400 transition-colors hover:bg-coral-500/25">
                      ✕ Отклонить
                    </button>
                  </>
                )}
                <button onClick={() => remove(modalStory)} className="rounded-lg bg-white/5 px-4 py-2.5 text-sm font-medium text-cream-100/60 transition-colors hover:bg-coral-500/10 hover:text-coral-400">
                  Удалить
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// =================== Промокоды ===================
interface PromoCampaign {
  id: string;
  name: string;
  code: string;
  type: 'balance' | 'discount_service' | 'discount_commission';
  value: number;
  filter_type: 'all' | 'birthday' | 'new_users';
  filter_new_users_days: number | null;
  applicable_services: string[];
  starts_at: string | null;
  ends_at: string | null;
  max_uses_total: number | null;
  max_uses_per_user: number | null;
  min_balance_topup: number;
  birthday_bonus_amount: number;
  is_active: boolean;
  used_count?: number;
  created_at: string;
}

function AdminPromos() {
  const [campaigns, setCampaigns] = useState<PromoCampaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<PromoCampaign | null>(null);
  const [showModal, setShowModal] = useState(false);
  type PromoForm = Omit<PromoCampaign, 'id' | 'used_count' | 'created_at'> & { id?: string };
  const emptyForm: PromoForm = {
    name: '', code: '', type: 'balance', value: 0,
    filter_type: 'all', filter_new_users_days: 7,
    applicable_services: [], starts_at: null, ends_at: null,
    max_uses_total: null, max_uses_per_user: 1,
    min_balance_topup: 0, birthday_bonus_amount: 0, is_active: true,
  };
  const [form, setForm] = useState<PromoForm>(emptyForm);

  const load = useCallback(async () => {
    try { setCampaigns(await fetchAdminPromos()); } catch { /* ignore */ }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  function openNew() { setEditing(null); setForm(emptyForm); setShowModal(true); }
  function openEdit(c: PromoCampaign) { setEditing(c); setForm({ ...emptyForm, ...c }); setShowModal(true); }

  async function save() {
    if (!form.name.trim() || !form.code.trim()) { toast.error('name и code обязательны'); return; }
      form.code = form.code.trim().toUpperCase();
    try {
      if (editing) await updateAdminPromo(editing.id, form);
      else await createAdminPromo(form);
      toast.success('Кампания сохранена');
      setShowModal(false);
      load();
    } catch (e: LegacyAny) { toast.error(e?.message ?? 'Ошибка'); }
  }

  async function remove(c: PromoCampaign) {
    if (!window.confirm(`Удалить кампанию «${c.name}»?`)) return;
    try { await deleteAdminPromo(c.id); toast.success('Удалено'); load(); }
    catch (e: LegacyAny) { toast.error(e?.message ?? 'Ошибка'); }
  }

  const typeLabels: Record<string, string> = {
    balance: 'Бонус на баланс', discount_service: 'Скидка на услуги', discount_commission: 'Снижение комиссии',
  };
  const filterLabels: Record<string, string> = {
    all: 'Все', birthday: 'Именинники', new_users: 'Новые',
  };

  if (loading) return <div className="h-40 animate-pulse rounded-xl bg-ink-800/60" />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-cream-50">Промокоды ({campaigns.length})</h2>
        <button onClick={openNew} className="btn-primary"><Plus size={16} /> Создать</button>
      </div>

      {campaigns.length === 0 ? (
        <p className="card p-6 text-center text-sm text-cream-100/60">Промокодов пока нет</p>
      ) : (
        <div className="card divide-y divide-white/10">
          {campaigns.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-cream-50">{c.name}</p>
                  <span className="badge bg-gold-500/15 text-gold-400 font-mono">{c.code}</span>
                  <span className="badge bg-ink-800/60 text-cream-100/80">{typeLabels[c.type] ?? c.type}</span>
                  <span className="badge bg-ink-800/60 text-cream-100/80">{filterLabels[c.filter_type] ?? c.filter_type}</span>
                  <span className={cn('badge', c.is_active ? 'bg-emerald-500/15 text-emerald-400' : 'bg-ink-800/60 text-cream-100/60')}>
                    {c.is_active ? 'Активна' : 'Выкл'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-cream-100/60">
                  {c.type === 'balance' ? `Бонус: ${c.value} ₽` : `Значение: ${c.value}`}
                  {c.used_count != null && ` · использований: ${c.used_count}`}
                  {c.max_uses_total && ` / лимит: ${c.max_uses_total}`}
                  {c.starts_at && ` · с ${new Date(c.starts_at).toLocaleDateString('ru')}`}
                  {c.ends_at && ` · до ${new Date(c.ends_at).toLocaleDateString('ru')}`}
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                <button onClick={() => openEdit(c)} className="btn-secondary"><Edit size={14} /> Прав.</button>
                <button onClick={() => remove(c)} className="btn-secondary"><Trash2 size={14} /> Удал.</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={showModal} onClose={() => setShowModal(false)} title={editing ? 'Редактировать промокод' : 'Новый промокод'} size="md">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="label">Название *</label><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input" /></div>
            <div><label className="label">Код *</label><input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} onBlur={() => setForm((prev) => ({ ...prev, code: prev.code.trim().toUpperCase() }))} className="input font-mono" autoCapitalize="characters" autoCorrect="off" spellCheck={false} inputMode="text" /></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Тип</label>
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as LegacyAny })} className="input">
                <option value="balance">Бонус на баланс</option>
                <option value="discount_service">Скидка на услуги</option>
                <option value="discount_commission">Снижение комиссии</option>
              </select>
            </div>
            <div><label className="label">Значение{form.type === 'balance' ? ' (₽)' : ' (%)'}</label><input type="number" value={form.value} onChange={(e) => setForm({ ...form, value: Number(e.target.value) })} className="input" /></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Фильтр аудитории</label>
              <select value={form.filter_type} onChange={(e) => setForm({ ...form, filter_type: e.target.value as LegacyAny })} className="input">
                <option value="all">Все</option>
                <option value="birthday">Именинники</option>
                <option value="new_users">Новые пользователи</option>
              </select>
            </div>
            {form.filter_type === 'new_users' && (
              <div><label className="label">Дней для «новых»</label><input type="number" value={form.filter_new_users_days ?? 7} onChange={(e) => setForm({ ...form, filter_new_users_days: Number(e.target.value) })} className="input" /></div>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><label className="label">Лимит (всего)</label><input type="number" value={form.max_uses_total ?? ''} onChange={(e) => setForm({ ...form, max_uses_total: e.target.value ? Number(e.target.value) : null })} className="input" placeholder="∞" /></div>
            <div><label className="label">Лимит (на юзера)</label><input type="number" value={form.max_uses_per_user ?? 1} onChange={(e) => setForm({ ...form, max_uses_per_user: Number(e.target.value) })} className="input" /></div>
            <div><label className="label">Бонус дня рождения (₽)</label><input type="number" value={form.birthday_bonus_amount} onChange={(e) => setForm({ ...form, birthday_bonus_amount: Number(e.target.value) })} className="input" /></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="label">Начало</label><input type="datetime-local" value={form.starts_at?.slice(0, 16) ?? ''} onChange={(e) => setForm({ ...form, starts_at: e.target.value || null })} className="input" /></div>
            <div><label className="label">Окончание</label><input type="datetime-local" value={form.ends_at?.slice(0, 16) ?? ''} onChange={(e) => setForm({ ...form, ends_at: e.target.value || null })} className="input" /></div>
          </div>
          <label className="flex items-center gap-2 text-sm text-cream-100/80">
            <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} className="rounded border-white/20 bg-ink-800" />
            Активна
          </label>
          <button onClick={save} className="btn-primary w-full">{editing ? 'Сохранить' : 'Создать'}</button>
        </div>
      </Modal>
    </div>
  );
}

// =================== Проверка компаний (верификация) ===================
const VF_PAGE_SIZE = 10;

function VerificationStatusChip({ status }: { status: string }) {
  const labels: Record<string, string> = {
    pending: 'На проверке', approved: 'Одобрена', rejected: 'Отклонена', none: 'Не отправлена',
  };
  return (
    <span className={cn('ok-vf-status', `ok-vf-status--${status}`)}>
      {labels[status] ?? status}
    </span>
  );
}

function AdminVerificationQueue() {
  const [tab, setTab] = useState<'pending' | 'history'>('pending');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [items, setItems] = useState<CompanyVerificationAdminItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CompanyVerificationDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<CompanyVerificationAdminItem | null>(null);
  const [reason, setReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(searchInput.trim()); setPage(0); }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const load = useCallback(async () => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    try {
      const params = { limit: VF_PAGE_SIZE, offset: page * VF_PAGE_SIZE, search };
      const data = tab === 'pending'
        ? await fetchAdminVerificationPending(params)
        : await fetchAdminVerificationHistory(params);
      if (!cancelled) { setItems(data.requests); setTotal(data.total); }
    } catch {
      if (!cancelled) setFailed(true);
    } finally {
      if (!cancelled) setLoading(false);
    }
    return () => { cancelled = true; };
  }, [tab, page, search]);

  useEffect(() => { void load(); }, [load]);

  async function openDetail(companyId: string) {
    setDetailId(companyId);
    setDetail(null);
    setDetailLoading(true);
    try {
      const data = await fetchAdminVerificationDetail(companyId);
      if (!data) toast.error('Заявка не найдена');
      setDetail(data);
    } catch {
      toast.error('Не удалось загрузить детали заявки');
    } finally {
      setDetailLoading(false);
    }
  }

  async function approve(companyId: string) {
    setBusyId(companyId);
    try {
      await approveCompanyVerification(companyId);
      toast.success('Компания верифицирована');
      if (detailId === companyId) setDetailId(null);
      await load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Не удалось одобрить заявку');
    } finally {
      setBusyId(null);
    }
  }

  function openReject(item: CompanyVerificationAdminItem) {
    setRejectTarget(item);
    setReason('');
  }

  async function confirmReject() {
    if (!rejectTarget) return;
    if (!reason.trim()) { toast.error('Укажите причину отклонения'); return; }
    setBusyId(rejectTarget.company_id);
    try {
      await rejectCompanyVerification(rejectTarget.company_id, reason.trim());
      toast.success('Заявка отклонена');
      setRejectTarget(null);
      if (detailId === rejectTarget.company_id) setDetailId(null);
      await load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Не удалось отклонить заявку');
    } finally {
      setBusyId(null);
    }
  }

  const pages = Math.max(1, Math.ceil(total / VF_PAGE_SIZE));

  return (
    <div>
      <div className="vf-admin-toolbar">
        <div className="ok-tabbar">
          <button type="button" className={cn('ok-tab', tab === 'pending' && 'active')}
            onClick={() => { setTab('pending'); setPage(0); }}>Очередь заявок</button>
          <button type="button" className={cn('ok-tab', tab === 'history' && 'active')}
            onClick={() => { setTab('history'); setPage(0); }}>История решений</button>
        </div>
        <div className="vf-admin-search">
          <Search size={16} />
          <input value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Поиск по компании или ИНН" aria-label="Поиск заявок" />
        </div>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-white/10 text-left text-xs text-cream-100/80">
            <tr>
              <th className="p-3 font-medium">Компания</th>
              <th className="p-3 font-medium">Подана</th>
              <th className="p-3 font-medium">ИНН / ОГРН</th>
              <th className="p-3 font-medium">Контакт</th>
              <th className="p-3 font-medium">Документы</th>
              <th className="p-3 font-medium">Статус</th>
              <th className="p-3 font-medium text-right">Действия</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {loading ? (
              <tr><td colSpan={7} className="p-8 text-center text-cream-100/70">Загрузка...</td></tr>
            ) : failed ? (
              <tr><td colSpan={7} className="p-8 text-center text-cream-100/70">
                Не удалось загрузить заявки.
                <button type="button" className="btn btn-tonal" style={{ marginLeft: 10 }} onClick={() => void load()}>
                  Повторить
                </button>
              </td></tr>
            ) : items.length === 0 ? (
              <tr><td colSpan={7} className="p-8 text-center text-cream-100/70">
                {tab === 'pending' ? 'Новых заявок на проверку нет' : 'История решений пуста'}
              </td></tr>
            ) : items.map((item) => (
              <tr key={`${item.id}-${item.company_id}`} className="hover:bg-white/5">
                <td className="p-3">
                  <div className="flex items-center gap-2">
                    <div className="h-8 w-8 shrink-0 overflow-hidden rounded-lg bg-ink-800/60">
                      {item.company_logo
                        ? <img src={item.company_logo} alt="" className="h-full w-full object-cover" />
                        : <div className="flex h-full w-full items-center justify-center text-xs text-cream-100/60"><Store size={14} /></div>}
                    </div>
                    <div className="min-w-0">
                      <button type="button" onClick={() => void openDetail(item.company_id)}
                        className="block truncate text-left font-medium text-cream-50 hover:text-gold-400">
                        {item.company_name || 'Компания'}
                        <VerifiedIcon company={{ verification_status: item.status }} />
                      </button>
                      <p className="text-xs text-cream-100/60">{item.owner_name || item.owner_email || '—'}</p>
                    </div>
                  </div>
                </td>
                <td className="p-3 text-xs text-cream-100/80">{formatDate(item.created_at)}</td>
                <td className="p-3 text-xs text-cream-100/80">{item.inn || '—'}<br />{item.ogrn || '—'}</td>
                <td className="p-3 text-xs text-cream-100/80">{item.contact_person || '—'}</td>
                <td className="p-3 text-xs text-cream-100/80">{item.documents.length || '—'}</td>
                <td className="p-3"><VerificationStatusChip status={item.status} /></td>
                <td className="p-3 text-right">
                  <div className="flex flex-wrap justify-end gap-1">
                    <button type="button" onClick={() => void openDetail(item.company_id)}
                      className="flex h-8 items-center gap-1 rounded-lg border border-white/10 px-2 text-xs font-semibold text-cream-100/70 hover:bg-white/5">
                      <Eye size={14} /> Детали
                    </button>
                    {tab === 'pending' && (
                      <>
                        <button type="button" disabled={busyId === item.company_id}
                          onClick={() => void approve(item.company_id)}
                          className="flex h-8 items-center gap-1 rounded-lg bg-gold-500/15 px-2 text-xs font-semibold text-gold-400 hover:bg-gold-500/25 disabled:opacity-40">
                          <Check size={14} /> Одобрить
                        </button>
                        <button type="button" disabled={busyId === item.company_id}
                          onClick={() => openReject(item)}
                          className="flex h-8 items-center gap-1 rounded-lg border border-white/10 px-2 text-xs font-semibold text-cream-100/70 hover:bg-coral-500/10 hover:text-coral-400 disabled:opacity-40">
                          <Ban size={14} /> Отклонить
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!loading && !failed && total > VF_PAGE_SIZE && (
        <div className="vf-admin-pager">
          <button type="button" className="btn btn-tonal" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
            Назад
          </button>
          <span>Страница {page + 1} из {pages}</span>
          <button type="button" className="btn btn-tonal" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
            Далее
          </button>
        </div>
      )}

      <Modal open={!!detailId} onClose={() => setDetailId(null)} size="lg" title="Заявка на верификацию">
        {detailLoading ? (
          <div className="p-6"><div className="skeleton" style={{ height: 240, borderRadius: 16 }} /></div>
        ) : detail ? (
          <div className="vf-admin-detail">
            <div className="vf-admin-detail-head">
              <div className="flex items-center gap-2">
                <h3>{detail.company?.name || detail.request.company_id}</h3>
                <VerifiedIcon company={{ verification_status: detail.request.status }} />
              </div>
              <VerificationStatusChip status={detail.request.status} />
            </div>

            <div className="vf-admin-detail-grid">
              <div><span>ИНН</span><strong>{detail.request.inn || '—'}</strong></div>
              <div><span>ОГРН</span><strong>{detail.request.ogrn || '—'}</strong></div>
              <div><span>КПП</span><strong>{detail.request.kpp || '—'}</strong></div>
              <div><span>Сайт</span><strong>{detail.request.website || '—'}</strong></div>
              <div className="wide"><span>Юридический адрес</span><strong>{detail.request.legal_address || '—'}</strong></div>
              <div className="wide"><span>Контактное лицо</span><strong>{detail.request.contact_person || '—'}</strong></div>
              <div><span>Владелец</span><strong>{detail.owner?.name || detail.owner?.email || '—'}</strong></div>
              <div><span>Статус компании</span><strong>{detail.company?.status ?? '—'}</strong></div>
            </div>

            <div className="vf-admin-detail-block">
              <strong>Документы</strong>
              {detail.request.documents.length === 0 ? <p className="text-cream-100/60">Не приложены</p> : (
                <ul className="ok-verify-doc-list">
                  {detail.request.documents.map((url, i) => {
                    const href = safeAttachmentUrl(url);
                    return (
                      <li key={`${url}-${i}`}>
                        <FileText size={14} />
                        {href
                          ? <a href={href} target="_blank" rel="noreferrer">Документ {i + 1} <ExternalLink size={11} /></a>
                          : <span>Документ {i + 1}</span>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {(detail.request.reason || detail.request.rejection_reason) && (
              <div className="vf-admin-detail-block vf-admin-reason">
                <strong>Причина отклонения</strong>
                <p>{detail.request.reason || detail.request.rejection_reason}</p>
              </div>
            )}

            <div className="vf-admin-detail-actions">
              <button type="button" className="btn btn-tonal" onClick={() => setDetailId(null)}>Закрыть</button>
              {detail.request.status === 'pending' && (
                <>
                  <button type="button" className="btn btn-danger"
                    onClick={() => {
                      setDetailId(null);
                      setRejectTarget({
                        ...detail.request,
                        company_name: detail.company?.name ?? '',
                        company_logo: detail.company?.logo ?? '',
                      });
                      setReason('');
                    }}>
                    Отклонить
                  </button>
                  <button type="button" className="btn btn-primary" disabled={busyId === detail.request.company_id}
                    onClick={() => void approve(detail.request.company_id)}>
                    {busyId === detail.request.company_id ? '…' : 'Одобрить'}
                  </button>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="p-6">Заявка не найдена</div>
        )}
      </Modal>

      <Modal open={!!rejectTarget} onClose={() => setRejectTarget(null)} title="Отклонить заявку" size="md">
        <div className="vf-admin-reject">
          <p className="text-cream-100/70" style={{ fontSize: 13 }}>
            Компания «{rejectTarget?.company_name || '—'}». Укажите причину — владелец увидит её и сможет отправить заявку повторно.
          </p>
          <label className="label">Причина отклонения <span style={{ color: 'var(--error)' }}>*</span></label>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={4} className="input resize-none"
            placeholder="Например: не совпадают реквизиты, нечитаемый документ" />
          <div className="vf-admin-detail-actions">
            <button type="button" className="btn btn-tonal" onClick={() => setRejectTarget(null)}>Отмена</button>
            <button type="button" className="btn btn-danger" disabled={!reason.trim() || !!busyId}
              onClick={() => void confirmReject()}>
              {busyId ? '…' : 'Отклонить'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

// =================== Домена магазинов (модерация поддоменов) ===================

function DomainStatusChip({ status }: { status: string }) {
  const labels: Record<string, string> = {
    pending: 'На проверке', approved: 'Одобрён', rejected: 'Отклонён', none: 'Нет заявки',
  };
  return (
    <span className={cn('ok-vf-status', `ok-vf-status--${status}`)}>
      {labels[status] ?? status}
    </span>
  );
}

function AdminDomainsQueue() {
  const [tab, setTab] = useState<'pending' | 'history'>('pending');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<AdminDomainItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminDomainDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<AdminDomainItem | null>(null);
  const [reason, setReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const load = useCallback(async () => {
    let cancelled = false;
    setLoading(true);
    try {
      const params = { limit: 50, search };
      const data = tab === 'pending'
        ? await fetchAdminDomainsPending(params)
        : await fetchAdminDomainsHistory(params);
      if (!cancelled) { setItems(data.requests); setTotal(data.total); }
    } finally {
      if (!cancelled) setLoading(false);
    }
    return () => { cancelled = true; };
  }, [tab, search]);

  useEffect(() => { void load(); }, [load]);

  async function openDetail(id: string) {
    setDetailId(id);
    setDetail(null);
    setDetailLoading(true);
    try {
      const data = await fetchAdminDomainDetail(id);
      if (!data) toast.error('Заявка не найдена');
      setDetail(data);
    } catch {
      toast.error('Не удалось загрузить детали заявки');
    } finally {
      setDetailLoading(false);
    }
  }

  async function approve(id: string) {
    setBusyId(id);
    try {
      const result = await approveShopDomain(id);
      if (result.tls && result.tls.ok === false) {
        toast.info('Заявка одобрена. SSL-сертификат выпускается — адрес заработает в течение пары минут');
      } else {
        toast.success('Заявка одобрена — адрес подключён');
      }
      if (detailId === id) setDetailId(null);
      await load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Не удалось одобрить заявку');
    } finally {
      setBusyId(null);
    }
  }

  function openReject(item: AdminDomainItem) {
    setRejectTarget(item);
    setReason('');
  }

  async function confirmReject() {
    if (!rejectTarget) return;
    if (!reason.trim()) { toast.error('Укажите причину отклонения'); return; }
    setBusyId(rejectTarget.id);
    try {
      await rejectShopDomain(rejectTarget.id, reason.trim());
      toast.success('Заявка отклонена');
      setRejectTarget(null);
      if (detailId === rejectTarget.id) setDetailId(null);
      await load();
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Не удалось отклонить заявку');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <div className="vf-admin-toolbar">
        <div className="ok-tabbar">
          <button type="button" className={cn('ok-tab', tab === 'pending' && 'active')}
            onClick={() => setTab('pending')}>Очередь заявок</button>
          <button type="button" className={cn('ok-tab', tab === 'history' && 'active')}
            onClick={() => setTab('history')}>История</button>
        </div>
        <div className="dmn-admin-tools">
          <div className="vf-admin-search">
            <Search size={16} />
            <input value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Поддомен, компания или владелец" aria-label="Поиск заявок на поддомены" />
          </div>
          <button type="button" className="btn btn-tonal" onClick={() => void load()} disabled={loading} title="Обновить список">
            <RefreshCw size={15} className={loading ? 'animate-spin' : undefined} /> Обновить
          </button>
        </div>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-white/10 text-left text-xs text-cream-100/80">
            <tr>
              <th className="p-3 font-medium">Поддомен</th>
              <th className="p-3 font-medium">Компания</th>
              <th className="p-3 font-medium">Режим</th>
              <th className="p-3 font-medium">Подана</th>
              <th className="p-3 font-medium">Статус</th>
              <th className="p-3 font-medium text-right">Действия</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {loading ? (
              <tr><td colSpan={6} className="p-8 text-center text-cream-100/70">Загрузка...</td></tr>
            ) : items.length === 0 ? (
              <tr><td colSpan={6} className="p-8 text-center text-cream-100/70">
                {tab === 'pending' ? 'Новых заявок на поддомены нет' : 'История решений пуста'}
              </td></tr>
            ) : items.map((item) => (
              <tr key={item.id || `${item.company_id}-${item.name}`} className="hover:bg-white/5">
                <td className="p-3">
                  <button type="button" onClick={() => void openDetail(item.id)}
                    className="flex items-center gap-2 text-left font-medium text-cream-50 hover:text-gold-400">
                    <Globe size={15} className="shrink-0 text-cream-100/50" />
                    {item.name || item.subdomain || '—'}.okiok.ru
                  </button>
                </td>
                <td className="p-3 text-xs text-cream-100/80">
                  {item.company_name || item.company?.name || '—'}
                  {(item.owner_name || item.owner_email) && (
                    <div className="text-cream-100/50">{item.owner_name || item.owner_email}</div>
                  )}
                </td>
                <td className="p-3 text-xs text-cream-100/80">{item.mode === 'buy' ? 'Покупка' : 'Аренда'}</td>
                <td className="p-3 text-xs text-cream-100/80">{item.created_at ? formatDateTime(item.created_at) : '—'}</td>
                <td className="p-3"><DomainStatusChip status={item.status} /></td>
                <td className="p-3 text-right">
                  <div className="flex flex-wrap justify-end gap-1">
                    <button type="button" onClick={() => void openDetail(item.id)}
                      className="flex h-8 items-center gap-1 rounded-lg border border-white/10 px-2 text-xs font-semibold text-cream-100/70 hover:bg-white/5">
                      <Eye size={14} /> Детали
                    </button>
                    {tab === 'pending' && item.status === 'pending' && (
                      <>
                        <button type="button" disabled={!!busyId} onClick={() => void approve(item.id)}
                          className="flex h-8 items-center gap-1 rounded-lg bg-gold-500/15 px-2 text-xs font-semibold text-gold-400 hover:bg-gold-500/25 disabled:opacity-40">
                          <Check size={14} /> Одобрить
                        </button>
                        <button type="button" disabled={!!busyId} onClick={() => openReject(item)}
                          className="flex h-8 items-center gap-1 rounded-lg border border-white/10 px-2 text-xs font-semibold text-cream-100/70 hover:bg-coral-500/10 hover:text-coral-400 disabled:opacity-40">
                          <Ban size={14} /> Отклонить
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!loading && total > 50 && (
        <p className="dmn-admin-total">Заявок: {total}. Показаны последние 50.</p>
      )}

      <Modal open={!!detailId} onClose={() => setDetailId(null)} size="lg" title="Заявка на поддомен магазина">
        {detailLoading ? (
          <div className="p-6"><div className="skeleton" style={{ height: 220, borderRadius: 16 }} /></div>
        ) : detail ? (
          <div className="vf-admin-detail">
            <div className="vf-admin-detail-head">
              <div className="flex items-center gap-2">
                <h3>{detail.request.name || detail.request.subdomain || '—'}.okiok.ru</h3>
              </div>
              <DomainStatusChip status={detail.request.status} />
            </div>
            <div className="vf-admin-detail-grid">
              <div><span>Компания</span><strong>{detail.company?.name || '—'}</strong></div>
              <div><span>Владелец</span><strong>{detail.owner?.name || detail.owner?.email || '—'}</strong></div>
              <div><span>Режим</span><strong>{detail.request.mode === 'buy' ? 'Покупка' : 'Аренда'}</strong></div>
              <div><span>Подана</span><strong>{detail.request.created_at ? formatDateTime(detail.request.created_at) : '—'}</strong></div>
              <div><span>Рассмотрена</span><strong>{detail.request.reviewed_at ? formatDateTime(detail.request.reviewed_at) : '—'}</strong></div>
              <div><span>ID заявки</span><strong>{detail.request.id || '—'}</strong></div>
            </div>
            {detail.request.reject_reason && (
              <div className="vf-admin-detail-block vf-admin-reason">
                <strong>Причина отклонения</strong>
                <p>{detail.request.reject_reason}</p>
              </div>
            )}
            <div className="vf-admin-detail-actions">
              <button type="button" className="btn btn-tonal" onClick={() => setDetailId(null)}>Закрыть</button>
              {detail.request.status === 'pending' && (
                <>
                  <button type="button" className="btn btn-danger" disabled={!!busyId}
                    onClick={() => {
                      setDetailId(null);
                      setRejectTarget({ ...detail.request, company_name: detail.company?.name ?? '' });
                      setReason('');
                    }}>
                    Отклонить
                  </button>
                  <button type="button" className="btn btn-primary" disabled={!!busyId}
                    onClick={() => void approve(detail.request.id)}>
                    {busyId === detail.request.id ? '…' : 'Одобрить'}
                  </button>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="p-6">Заявка не найдена</div>
        )}
      </Modal>

      <Modal open={!!rejectTarget} onClose={() => setRejectTarget(null)} title="Отклонить заявку на поддомен" size="md">
        <div className="vf-admin-reject">
          <p className="text-cream-100/70" style={{ fontSize: 13 }}>
            Заявка «{rejectTarget?.name || rejectTarget?.subdomain || '—'}.okiok.ru»
            ({rejectTarget?.company_name || 'компания не указана'}). Укажите причину — владелец увидит её и сможет отправить заявку повторно.
          </p>
          <label className="label">Причина отклонения <span style={{ color: 'var(--error)' }}>*</span></label>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={4} className="input resize-none"
            placeholder="Например: имя занято брендом другой компании" />
          <div className="vf-admin-detail-actions">
            <button type="button" className="btn btn-tonal" onClick={() => setRejectTarget(null)}>Отмена</button>
            <button type="button" className="btn btn-danger" disabled={!reason.trim() || !!busyId}
              onClick={() => void confirmReject()}>
              {busyId ? '…' : 'Отклонить'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

