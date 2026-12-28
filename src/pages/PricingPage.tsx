import { getErrorMessage } from '@/lib/utils';
import type { LegacyAnyRecord } from '@/lib/legacyTypes';
import { useCallback, useEffect, useState } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { useSEO } from '@/lib/seo';
import { fetchServices, fetchUserListings, fetchListingById, buyService, buyCompanyService, fetchMyBoostCredits, checkShopDomain, buyShopDomain, getMyShopDomain, getShopDomainRequest, fetchPackageMatrix, type PackageMatrix } from '@/lib/api';
import { fetchUserCompany } from '@/lib/api';
import { navigate, redirectToAuthCurrent } from '@/lib/router';
import { useAuth } from '@/lib/auth';
import { toast } from '@/components/Toast';
import { OkModal } from '@/components/ui/OkModal';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { CopyButton } from '@/components/ui/CopyButton';
import type { PaidService, SiteSettings, Category, Listing, ShopDomainInfo } from '@/lib/types';
import { formatPrice, cn, formatDateTime } from '@/lib/utils';
import { Check, ArrowUp, Palette, Star, Zap, Flame, Crown, Shield, TrendingUp, Eye, Link as LinkIcon, BarChart3, Package, Building2, Megaphone, RefreshCw, Loader2 } from 'lucide-react';

interface PricingPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  onSearch: (q: string, c: string) => void;
  promoteId?: string;
}

const CODE_ICONS: LegacyAnyRecord = {
  bump: ArrowUp,
  highlight: Palette,
  vip: Star,
  urgent: Zap,
  story: Flame,
  pkg_basic: Package,
  pkg_advanced: Crown,
  pkg_premium: Star,
  co_bump: ArrowUp,
  co_highlight: Palette,
  co_vip_magazine: Crown,
  co_verified: Shield,
  co_unlimited: TrendingUp,
  co_seo: LinkIcon,
  co_analytics: BarChart3,
  co_premium_vitrina: Eye,
  co_shop_promo: Megaphone,
};

const EMPTY_DOMAIN_INFO: ShopDomainInfo = { domain: null, request: null, status: 'none' };

const FEATURES: Record<string, string[]> = {
  bump: ['Поднятие в топ выдачи', 'Больше просмотров', 'Эффект сразу'],
  highlight: ['Яркая рамка карточки', 'Выделяется среди конкурентов', 'Повышение кликабельности'],
  vip: ['Золотой бейдж VIP', 'Приоритет в поиске', 'Особое оформление'],
  urgent: ['Пометка «Срочно»', 'Привлекает внимание', 'Быстрый результат'],
  story: ['Публикация на 24 часа', 'Видна всем пользователям', 'Привлекает подписчиков'],
  pkg_basic: ['Ускоренная проверка компании', 'Поднятие в топ ×2', 'Выделение цветом ×3', 'До 50 объявлений'],
  pkg_advanced: ['Всё из «Базовый»', 'Безлимит объявлений', 'VIP-магазин', 'SEO-ссылка', 'AI-помощник в чате', 'Реклама магазина на главной', 'Бусты: топ ×2, выделение ×3'],
  pkg_premium: ['Всё из «Продвинутый»', 'Премиум-витрина', 'Расширенная аналитика', 'Приоритет в каталоге', 'Бусты: топ ×2, выделение ×3'],
};

type PricingTab = 'individual' | 'company';

function readInitialTab(): PricingTab {
  if (typeof window === 'undefined') return 'individual';
  return new URLSearchParams(window.location.search).get('tab') === 'company' ? 'company' : 'individual';
}

/** Объявление компании (магазина) продвигается пакетами, а не услугами физлиц. */
function isCompanyListing(l: Listing): boolean {
  return l.company_id != null || l.seller_role === 'business' || !!l.company_slug;
}

/**
 * Платные услуги в оформлении шаблона: заголовок страницы, переключатель
 * «для объявлений / для компаний», сетка тарифов .ok-plans и панели
 * отдельных услуг. Покупка, лимиты и SEO-ссылка — прежняя логика.
 */
export function PricingPage({ settings, categories, onSearch, promoteId }: PricingPageProps) {
  const { user } = useAuth();
  const [individual, setIndividual] = useState<PaidService[]>([]);
  const [packages, setPackages] = useState<PaidService[]>([]);
  const [matrix, setMatrix] = useState<PackageMatrix | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<PricingTab>(readInitialTab);
  const [promoteListing, setPromoteListing] = useState<Listing | null>(null);
  const [promoteResolved, setPromoteResolved] = useState(!promoteId);
  const [pickService, setPickService] = useState<PaidService | null>(null);
  const [pickListings, setPickListings] = useState<Listing[]>([]);
  const [seoSlug, setSeoSlug] = useState('');
  const [seoModalService, setSeoModalService] = useState<PaidService | null>(null);
  const [buying, setBuying] = useState(false);
  const [buyingKey, setBuyingKey] = useState<string | null>(null);
  const [successKey, setSuccessKey] = useState<string | null>(null);
  const [credits, setCredits] = useState<{ bump: number; highlight: number; vip: number } | null>(null);
  const [domainName, setDomainName] = useState('');
  const [domainMode, setDomainMode] = useState<'rent' | 'buy'>('rent');
  const [domainMessage, setDomainMessage] = useState('');
  const [domainInfo, setDomainInfo] = useState<ShopDomainInfo>(EMPTY_DOMAIN_INFO);
  const [domainStatusBusy, setDomainStatusBusy] = useState(false);
  const [domainBuying, setDomainBuying] = useState(false);

  function markSuccess(key: string) {
    setSuccessKey(key);
    window.setTimeout(() => setSuccessKey((curr) => (curr === key ? null : curr)), 1800);
  }

  useSEO({ title: `Платные услуги — ${settings?.site_name ?? 'Объявления'}`, description: 'Продвижение объявлений, услуги для компаний и физических лиц.' });

  const loadDomain = useCallback(async () => {
    const co = await fetchUserCompany().catch(() => null);
    if (!co) { setDomainInfo(EMPTY_DOMAIN_INFO); return; }
    setDomainInfo(await getMyShopDomain(co.id));
  }, []);

  /** Явное обновление статуса: и /my, и отдельный роут заявки. */
  const refreshDomain = useCallback(async () => {
    const co = await fetchUserCompany().catch(() => null);
    if (!co) return;
    setDomainStatusBusy(true);
    try {
      const [mine, request] = await Promise.all([
        getMyShopDomain(co.id),
        getShopDomainRequest(co.id),
      ]);
      if (request.request || request.status !== 'none') {
        setDomainInfo({
          domain: mine.domain ?? request.domain,
          request: request.request ?? mine.request,
          status: request.request ? request.status : mine.status,
        });
      } else {
        setDomainInfo(mine);
      }
    } finally {
      setDomainStatusBusy(false);
    }
  }, []);

  useEffect(() => {
    Promise.all([
      fetchServices('individual'),
      fetchServices('package'),
      fetchPackageMatrix().catch(() => null),
    ]).then(([ind, pkg, matrix]) => {
      setIndividual(ind);
      setPackages(pkg);
      setMatrix(matrix);
      setLoading(false);
    }).catch(() => setLoading(false));
    if (user) {
      fetchMyBoostCredits().then(setCredits).catch(() => {});
      void loadDomain();
    } else {
      setDomainInfo(EMPTY_DOMAIN_INFO);
    }
  }, [user, loadDomain]);

  // Пришли по «Продвинуть» из объявления: подгружаем его, чтобы показать
  // баннер и правильно выбрать раздел (компания → пакеты, не модалка).
  useEffect(() => {
    if (!promoteId) { setPromoteListing(null); setPromoteResolved(true); return; }
    let cancelled = false;
    setPromoteResolved(false);
    fetchListingById(promoteId)
      .then((l) => {
        if (cancelled) return;
        setPromoteListing(l);
        setTab(l && isCompanyListing(l) ? 'company' : 'individual');
      })
      .catch(() => { if (!cancelled) setPromoteListing(null); })
      .finally(() => { if (!cancelled) setPromoteResolved(true); });
    return () => { cancelled = true; };
  }, [promoteId]);

  // Пока заявка на модерации, статус обновляется сам раз в 15 секунд.
  useEffect(() => {
    if (domainInfo.status !== 'pending') return;
    const timer = window.setInterval(() => { void refreshDomain(); }, 15000);
    return () => window.clearInterval(timer);
  }, [domainInfo.status, refreshDomain]);

  async function handleBuyIndividual(svc: PaidService) {
    if (!user) { redirectToAuthCurrent(); return; }

    // Модалка выбора объявления показывается всегда — в том числе при
    // переходе с кнопки «Продвинуть» из конкретного объявления: исходное
    // объявление просто стоит первым и подсвечено.
    const all = await fetchUserListings(user.id).catch(() => []);
    const active = all.filter(
      (l) => (l.status === 'active' || l.status === 'boosted') && !isCompanyListing(l)
    );
    const picked = promoteListing && !isCompanyListing(promoteListing)
      ? active.find((l) => l.id === promoteListing.id) ?? null
      : null;
    const rest = active.filter((l) => l.id !== picked?.id);
    const ordered = picked ? [picked, ...rest] : rest;

    if (ordered.length === 0) {
      toast.error('У вас нет активных объявлений');
      return;
    }
    setPickListings(ordered.slice(0, 20));
    setPickService(svc);
  }

  async function doBuyIndividual(svc: PaidService, listingId?: string) {
    if (buying) return;
    const key = `ind:${svc.id}`;
    setBuying(true);
    setBuyingKey(key);
    try {
      await buyService(svc.id, listingId);
      toast.success(`Услуга «${svc.name}» активирована! Списано ${formatPrice(svc.price)}`);
      setPickService(null);
      markSuccess(key);
      // Если пришли с promoteId — возвращаемся в кабинет
      if (promoteId) window.setTimeout(() => navigate('/dashboard'), 450);
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось купить услугу'));
    } finally {
      setBuying(false);
      setBuyingKey(null);
    }
  }

  async function handleBuyPackage(svc: PaidService) {
    if (!user) { redirectToAuthCurrent(); return; }
    const co = await fetchUserCompany().catch(() => null);
    if (!co) {
      toast.error('Сначала создайте компанию в кабинете');
      navigate('/dashboard/company');
      return;
    }
    // SEO-ссылка входит в «Продвинутый» и «Премиум» — просим slug при покупке
    // и продлении (при продлении сервер сам подставит текущий адрес компании).
    if (svc.code === 'pkg_advanced' || svc.code === 'pkg_premium') {
      setSeoModalService(svc);
      return;
    }
    const key = `co:${svc.id}`;
    setBuyingKey(key);
    try {
      await buyCompanyService(svc.id, co.id);
      fetchMyBoostCredits().then(setCredits).catch(() => {});
      toast.success(`Пакет «${svc.name}» активирован! Списано ${formatPrice(svc.price)}`);
      markSuccess(key);
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось купить пакет'));
    } finally {
      setBuyingKey(null);
    }
  }

  async function handleCheckDomain() {
    const name = domainName.trim();
    if (!name) { setDomainMessage('Введите имя поддомена'); return; }
    try {
      const r = await checkShopDomain(name);
      setDomainMessage(r.available ? `«${r.name}.okiok.ru» свободен` : `«${r.name}.okiok.ru» уже занят`);
    } catch (e) {
      setDomainMessage(getErrorMessage(e, 'Не удалось проверить имя'));
    }
  }

  async function handleBuyDomain() {
    if (!user) { redirectToAuthCurrent(); return; }
    const name = domainName.trim();
    if (!name) { setDomainMessage('Введите имя поддомена'); return; }
    setDomainBuying(true);
    try {
      const co = await fetchUserCompany();
      if (!co) { toast.error('Сначала создайте компанию'); navigate('/dashboard/company'); return; }
      const r = await buyShopDomain({ name, mode: domainMode, companyId: co.id });
      // Адрес считается неподключённым до решения модератора.
      setDomainInfo({ domain: r.domain, request: r.request, status: 'pending' });
      toast.success('Заявка отправлена на проверку');
      setDomainMessage(`Заявка на «${name}.okiok.ru» отправлена на проверку. Адрес заработает после одобрения администратором.`);
      setDomainName('');
      window.setTimeout(() => { void refreshDomain(); }, 1500);
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось купить адрес'));
    } finally {
      setDomainBuying(false);
    }
  }

  function handleRetryDomain() {
    const name = domainInfo.request?.name || domainInfo.request?.subdomain || domainInfo.domain?.subdomain || '';
    setDomainName(name);
    setDomainMessage('Измените имя при необходимости и отправьте заявку повторно.');
  }

  async function handleBuySeo() {
    if (!user || !seoModalService) return;
    const co = await fetchUserCompany().catch(() => null);
    if (!co) { toast.error('Компания не найдена'); return; }
    if (!seoSlug.trim() || seoSlug.trim().length < 3) {
      toast.error('Введите URL минимум 3 символа (латиница, цифры, дефис)');
      return;
    }
    try {
      await buyCompanyService(seoModalService.id, co.id, undefined, seoSlug.trim());
      toast.success(`SEO-ссылка «${seoSlug.trim()}» активирована!`);
      setSeoModalService(null);
      setSeoSlug('');
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось купить SEO-ссылку'));
    }
  }

  return (
    <AppLayout settings={settings} categories={categories} onSearch={onSearch}>
      <div style={{ maxWidth: 1100, margin: '0 auto' }}>
        <div className="ok-page-head">
          <div style={{ minWidth: 0 }}>
            {promoteId && (
              <button
                type="button"
                onClick={() => (window.history.length > 1 ? window.history.back() : navigate('/dashboard'))}
                className="ok-text-btn"
                style={{ marginBottom: 8 }}
              >
                ← Назад
              </button>
            )}
            <p className="ok-eyebrow">Продвижение</p>
            <h1>{promoteId ? 'Продвижение объявления' : 'Платные услуги'}</h1>
            <p>
              {promoteId
                ? 'Выберите услугу для продвижения'
                : 'Продвижение объявлений и услуги для компаний'}
            </p>
            {promoteListing && (
              <div className="ok-promote-banner">
                {promoteListing.images?.[0] ? (
                  <img src={promoteListing.images[0]} alt="" />
                ) : (
                  <span className="ok-promote-banner-icon"><Flame size={16} /></span>
                )}
                <span style={{ minWidth: 0 }}>
                  <span className="ok-promote-banner-label">
                    {isCompanyListing(promoteListing) ? 'Объявление компании' : 'Выбранное объявление'}
                  </span>
                  <span className="ok-promote-banner-title">{promoteListing.title}</span>
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Tabs — скрыты при promoteId */}
        {!promoteId && (
          <div style={{ maxWidth: 420, marginBottom: 24 }}>
            <SegmentedControl
              ariaLabel="Тип услуг"
              value={tab}
              onChange={setTab}
              options={[
                { value: 'individual', label: 'Для объявлений', icon: <Flame size={16} /> },
                { value: 'company', label: 'Для компаний', icon: <Building2 size={16} /> },
              ]}
            />
          </div>
        )}

        {loading || (promoteId && !promoteResolved) ? (
          <div className="ok-plans">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="skeleton" style={{ height: 250, borderRadius: 20 }} />
            ))}
          </div>
        ) : tab === 'individual' ? (
          /* ==================== ФИЗЛИЦА (или прямое промо) ==================== */
          <>
          {credits && (credits.bump > 0 || credits.highlight > 0 || credits.vip > 0) && (
            <div className="ok-panel" style={{ marginBottom: 16, padding: 14, fontSize: 13 }}>
              Доступно из купленных пакетов:{' '}
              {credits.bump > 0 && <>поднятий — {credits.bump} · </>}
              {credits.highlight > 0 && <>выделений — {credits.highlight} · </>}
              {credits.vip > 0 && <>VIP — {credits.vip}</>}
              <div style={{ opacity: 0.7, marginTop: 4 }}>
                Применятся автоматически к следующим новым объявлениям.
              </div>
            </div>
          )}
          <div className="ok-plans">
            {individual.filter((s) => s.code !== 'story').map((svc) => {
              const Icon = CODE_ICONS[svc.code] ?? Star;
              const features = FEATURES[svc.code] ?? [];
              return (
                <div key={svc.id} className={cn('ok-plan', svc.code === 'vip' && 'featured')}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span
                      style={{
                        width: 42,
                        height: 42,
                        display: 'grid',
                        placeItems: 'center',
                        borderRadius: 13,
                        background: svc.code === 'vip' ? 'var(--primary)' : 'var(--primary-container)',
                        color: svc.code === 'vip' ? 'var(--on-primary)' : 'var(--on-container)',
                      }}
                    >
                      <Icon size={20} />
                    </span>
                    {svc.code === 'vip' && <span className="ok-card-badge">Популярное</span>}
                  </div>

                  <div>
                    <h3>{svc.name}</h3>
                    <p style={{ marginTop: 4, minHeight: 38 }}>{svc.description}</p>
                  </div>

                  <div className="ok-plan-price">
                    {formatPrice(svc.price)}
                    <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted)' }}>
                      {' '}/ {svc.duration_days} {svc.duration_days === 1 ? 'день' : svc.duration_days < 5 ? 'дня' : 'дней'}
                    </span>
                  </div>

                  {features.length > 0 && (
                    <ul className="ok-plan-features">
                      {features.map((f, i) => (
                        <li key={i}>
                          <Check size={14} /> {f}
                        </li>
                      ))}
                    </ul>
                  )}

                  {(() => {
                    const key = `ind:${svc.id}`;
                    const busy = buyingKey === key;
                    const ok = successKey === key;
                    return (
                      <button
                        type="button"
                        onClick={() => handleBuyIndividual(svc)}
                        disabled={busy}
                        className="btn btn-primary"
                        style={{ minHeight: 44 }}
                      >
                        {busy ? <><Loader2 size={16} className="animate-spin" /> Обработка…</> : ok ? <><Check size={16} /> Активировано</> : 'Купить'}
                      </button>
                    );
                  })()}
                </div>
              );
            })}
          </div>
          </>
        ) : (
          /* ==================== КОМПАНИИ ==================== */
          <>
            {/* Поддомен магазина — только если услуга включена в админке */}
            {settings?.shop_domains_enabled !== false && (
            <div className="ok-panel" style={{ padding: 18, marginBottom: 20 }}>
              <h2 style={{ fontSize: 18, marginBottom: 6 }}>Свой адрес магазина</h2>
              <p style={{ fontSize: 13, opacity: 0.75, marginBottom: 12 }}>
                Запоминающееся имя вида <strong>company.okiok.ru</strong>. Аренда на 30 дней — 990 ₽/мес,
                покупка навсегда — 9 900 ₽ разово. TLS-сертификат не нужен — он общий для всех поддоменов.
              </p>
              {domainInfo.status !== 'none' && (
                <div className={cn('dmn-status', `dmn-status--${domainInfo.status}`)}>
                  <div className="dmn-status-head">
                    <strong>
                      {domainInfo.status === 'pending' && 'Заявка отправлена на проверку'}
                      {domainInfo.status === 'approved' && 'Адрес подключён'}
                      {domainInfo.status === 'rejected' && 'Заявка отклонена'}
                    </strong>
                    <button
                      type="button"
                      className="ok-text-btn"
                      disabled={domainStatusBusy}
                      onClick={() => void refreshDomain()}
                    >
                      <RefreshCw size={13} className={domainStatusBusy ? 'animate-spin' : undefined} />
                      {domainStatusBusy ? 'Проверяем…' : 'Обновить статус'}
                    </button>
                  </div>
                  {(domainInfo.request?.name || domainInfo.domain?.subdomain) && (
                    <p style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span>
                        Поддомен: <strong>{(domainInfo.request?.name || domainInfo.domain?.subdomain)}.okiok.ru</strong>
                        {domainInfo.status === 'approved' && domainInfo.domain?.subdomain && (
                          <> · <a href={`https://${domainInfo.domain.subdomain}.okiok.ru`} target="_blank" rel="noopener noreferrer" className="ok-text-btn">https://{domainInfo.domain.subdomain}.okiok.ru</a></>
                        )}
                      </span>
                      <CopyButton
                        value={`https://${domainInfo.request?.name || domainInfo.domain?.subdomain}.okiok.ru`}
                        label="Адрес магазина"
                        iconSize={13}
                        showToast
                        className="ok-icon-btn"
                      />
                    </p>
                  )}
                  {(domainInfo.request?.reviewed_at || domainInfo.request?.updated_at || domainInfo.request?.created_at) && (
                    <p className="dmn-status-date">
                      {domainInfo.status === 'rejected' ? 'Решение от' : 'Заявка от'}{' '}
                      {formatDateTime(
                        domainInfo.request?.reviewed_at ||
                        domainInfo.request?.updated_at ||
                        domainInfo.request?.created_at ||
                        ''
                      )}
                    </p>
                  )}
                  {domainInfo.status === 'rejected' && domainInfo.request?.reject_reason && (
                    <p className="dmn-status-reason">Причина отклонения: {domainInfo.request.reject_reason}</p>
                  )}
                  {domainInfo.status === 'rejected' && (
                    <button type="button" className="btn btn-tonal" onClick={handleRetryDomain}>
                      Отправить повторно
                    </button>
                  )}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  className="input"
                  style={{ maxWidth: 230 }}
                  placeholder="company"
                  value={domainName}
                  onChange={(e) => { setDomainName(e.target.value.replace(/[^a-zA-Z0-9-]/g, '').toLowerCase()); setDomainMessage(''); }}
                />
                <span style={{ opacity: 0.7 }}>.okiok.ru</span>
                <select value={domainMode} onChange={(e) => setDomainMode(e.target.value as 'rent' | 'buy')} className="input" style={{ maxWidth: 170 }}>
                  <option value="rent">Аренда · 990 ₽/мес</option>
                  <option value="buy">Покупка · 9 900 ₽</option>
                </select>
                <button type="button" className="btn btn-outline" onClick={handleCheckDomain}>Проверить</button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleBuyDomain}
                  disabled={domainInfo.status === 'pending' || domainBuying}
                >
                  {domainBuying ? <><Loader2 size={16} className="animate-spin" /> Отправка…</> : 'Оформить'}
                </button>
              </div>
              {domainMessage && <p style={{ fontSize: 12.5, marginTop: 8, opacity: 0.85 }}>{domainMessage}</p>}
            </div>
            )}

            {/* Пакеты */}
            <div className="ok-section">
              <div className="ok-section-heading">
                <h2>Пакеты услуг</h2>
              </div>
              <div className="ok-plans">
                {packages.map((svc) => {
                  const Icon = CODE_ICONS[svc.code] ?? Package;
                  const features = FEATURES[svc.code] ?? [];
                  const isPremium = svc.code === 'pkg_premium';
                  const isAdvanced = svc.code === 'pkg_advanced';
                  return (
                    <div key={svc.id} className={cn('ok-plan', (isPremium || isAdvanced) && 'featured')}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span
                          style={{
                            width: 42,
                            height: 42,
                            display: 'grid',
                            placeItems: 'center',
                            borderRadius: 13,
                            background: isPremium || isAdvanced ? 'var(--primary)' : 'var(--primary-container)',
                            color: isPremium || isAdvanced ? 'var(--on-primary)' : 'var(--on-container)',
                          }}
                        >
                          <Icon size={20} />
                        </span>
                        {isPremium && <span className="ok-card-badge">Лучший выбор</span>}
                        {isAdvanced && <span className="ok-card-badge">Популярное</span>}
                      </div>

                      <div>
                        <h3>{svc.name}</h3>
                        <p style={{ marginTop: 4, minHeight: 38 }}>{svc.description}</p>
                      </div>

                      <div className="ok-plan-price">
                        {formatPrice(svc.price)}
                        <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted)' }}> / {svc.duration_days} дн</span>
                      </div>

                      {features.length > 0 && (
                        <ul className="ok-plan-features">
                          {features.map((f, i) => (
                            <li key={i}>
                              <Check size={14} /> {f}
                            </li>
                          ))}
                        </ul>
                      )}

                      {(() => {
                        const key = `co:${svc.id}`;
                        const busy = buyingKey === key;
                        const ok = successKey === key;
                        return (
                          <button
                            type="button"
                            onClick={() => handleBuyPackage(svc)}
                            disabled={busy}
                            className={cn('btn', isPremium ? 'btn-primary' : 'btn-tonal')}
                            style={{ minHeight: 44 }}
                          >
                            {busy ? <><Loader2 size={16} className="animate-spin" /> Обработка…</> : ok ? <><Check size={16} /> Активировано</> : 'Оформить пакет'}
                          </button>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Матрица сравнения пакетов */}
            {matrix && matrix.packages.length > 0 && (
              <div className="ok-section">
                <div className="ok-section-heading">
                  <h2>Сравнение пакетов</h2>
                </div>
                <div className="ok-tariff-matrix-wrap">
                  <table className="ok-tariff-matrix">
                    <thead>
                      <tr>
                        <th scope="col">Возможность</th>
                        {matrix.packages.map((p) => (
                          <th key={p.code} scope="col">
                            {p.name}
                            <small>{formatPrice(p.price)}</small>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {matrix.features.map((f) => (
                        <tr key={f.key}>
                          <th scope="row">{f.label}</th>
                          {matrix.packages.map((p) => {
                            const value = p.features[f.key];
                            return (
                              <td key={p.code}>
                                {f.type === 'bool' ? (
                                  value ? (
                                    <Check size={16} className="ok-matrix-yes" aria-label="есть" />
                                  ) : (
                                    <span className="ok-matrix-no" aria-label="нет">—</span>
                                  )
                                ) : f.type === 'count' ? (
                                  Number(value) > 0 ? (
                                    `×${value}`
                                  ) : (
                                    <span className="ok-matrix-no" aria-label="нет">—</span>
                                  )
                                ) : (
                                  String(value ?? '—')
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}

        <div className="ok-panel" style={{ marginTop: 24, textAlign: 'center', fontSize: 13, color: 'var(--muted)' }}>
          <p>
            Оплата списывается с баланса.{' '}
            <button
              type="button"
              onClick={() => navigate('/wallet')}
              className="ok-text-btn"
              style={{ display: 'inline-flex' }}
            >
              Пополнить баланс
            </button>
          </p>
        </div>
      </div>

      {/* Модалка выбора объявления: показывается всегда при покупке услуги
          физлица, даже если пришли по «Продвинуть» из конкретного объявления */}
      <OkModal
        open={!!pickService}
        onClose={() => setPickService(null)}
        title={`Выберите объявление — ${pickService?.name ?? ''}`}
      >
        <div>
          <p className="ok-modal-copy">
            Услуга <b style={{ color: 'var(--primary)' }}>{pickService?.name}</b> будет применена к выбранному объявлению.
            Стоимость: <b style={{ color: 'var(--text)' }}>{formatPrice(pickService?.price ?? 0)}</b>
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {pickListings.map((l) => {
              const origin = !!promoteListing && promoteListing.id === l.id;
              return (
                <button
                  key={l.id}
                  type="button"
                  disabled={buying}
                  onClick={() => {
                    const svc = pickService;
                    if (svc) void doBuyIndividual(svc, l.id);
                  }}
                  className={cn('ok-pick-listing', origin && 'is-origin')}
                >
                  {l.images?.[0] ? (
                    <img src={l.images[0]} alt="" className="ok-pick-thumb" />
                  ) : (
                    <span className="ok-pick-thumb placeholder">
                      <Flame size={18} />
                    </span>
                  )}
                  <span style={{ minWidth: 0, flex: 1, textAlign: 'left' }}>
                    <span className="ok-pick-title">{l.title}</span>
                    <span style={{ fontSize: 12, color: 'var(--primary)' }}>{formatPrice(l.price, l.currency)}</span>
                  </span>
                  {origin && <span className="ok-pick-origin-tag">Исходное объявление</span>}
                </button>
              );
            })}
          </div>
        </div>
      </OkModal>

      {/* SEO Slug Modal */}
      <OkModal
        open={!!seoModalService}
        onClose={() => { setSeoModalService(null); setSeoSlug(''); }}
        title="Введите URL для SEO-ссылки"
      >
        <p className="ok-modal-copy">
          Укажите адрес вашего магазина. Например: <b style={{ color: 'var(--primary)' }}>okio.ru/moehfirma</b>
        </p>
        <label className="ok-field">
          URL-адрес
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="ok-muted" style={{ fontSize: 13, flexShrink: 0 }}>okio.ru/</span>
            <input
              type="text"
              value={seoSlug}
              onChange={(e) => setSeoSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
              placeholder="moehfirma"
              maxLength={60}
              autoFocus
            />
          </div>
        </label>
        <p className="ok-auth-note" style={{ marginTop: -8, marginBottom: 16 }}>
          Только латинские буквы, цифры и дефис. Минимум 3 символа.
        </p>
        <button
          type="button"
          onClick={handleBuySeo}
          disabled={!seoSlug.trim() || seoSlug.trim().length < 3}
          className="btn btn-primary"
          style={{ width: '100%' }}
        >
          Активировать за {formatPrice(seoModalService?.price ?? 0)}
        </button>
      </OkModal>
    </AppLayout>
  );
}
