import type { LegacyAny } from '@/lib/legacyTypes';
import { Suspense, useEffect, useState, useCallback } from 'react';
import { lazyRoute } from '@/lib/lazyRoute';

import { AuthProvider, useAuth } from '@/lib/auth';
import { ToastProvider } from '@/components/Toast';
import { useRouter, navigate, matchRoute, withReturnUrl } from '@/lib/router';
import { fetchCategories, fetchSiteSettings } from '@/lib/api';
import type { Category, SiteSettings } from '@/lib/types';
import FullScreenLoader from '@/components/FullScreenLoader';
import RouteErrorBoundary from '@/components/RouteErrorBoundary';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { LegalPage, LegalSection, LegalParagraph } from '@/components/LegalPage';
import { ContactsPage } from '@/pages/ContactsPage';
import { useOkiOkModules } from '@/lib/okiokModules';

// Постраничный code-splitting: каждая страница — отдельный chunk,
// грузится только при переходе на неё (ускоряет первую загрузку на мобильных).
import { AppLayout } from '@/components/AppLayout';
import { PageTransition } from '@/components/ui/PageTransition';

// lazyRoute = lazy() + 2 внутренних ретрая + «Повторить» без перезагрузки
// через per-route ErrorBoundary (см. RouteErrorBoundary).
const HomePage = lazyRoute('HomePage', () => import('@/pages/HomePage').then((m) => ({ default: m.HomePage })));
const AuthPage = lazyRoute('AuthPage', () => import('@/pages/AuthPage').then((m) => ({ default: m.AuthPage })));
const ForgotPasswordPage = lazyRoute('ForgotPasswordPage', () => import('@/pages/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazyRoute('ResetPasswordPage', () => import('@/pages/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage })));
const VerifyEmailPage = lazyRoute('VerifyEmailPage', () => import('@/pages/VerifyEmailPage').then((m) => ({ default: m.VerifyEmailPage })));
const SearchPage = lazyRoute('SearchPage', () => import('@/pages/SearchPage').then((m) => ({ default: m.SearchPage })));
const SeoLandingPage = lazyRoute('SeoLandingPage', () => import('@/pages/SeoLandingPage').then((m) => ({ default: m.SeoLandingPage })));
const CatalogPage = lazyRoute('CatalogPage', () => import('@/pages/CatalogPage').then((m) => ({ default: m.CatalogPage })));
const ListingDetailPage = lazyRoute('ListingDetailPage', () => import('@/pages/ListingDetailPage').then((m) => ({ default: m.ListingDetailPage })));
const CreateListingPage = lazyRoute('CreateListingPage', () => import('@/pages/CreateListingPage').then((m) => ({ default: m.CreateListingPage })));
const DashboardPage = lazyRoute('DashboardPage', () => import('@/pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const StorePage = lazyRoute('StorePage', () => import('@/pages/StorePage').then((m) => ({ default: m.StorePage })));
const PricingPage = lazyRoute('PricingPage', () => import('@/pages/PricingPage').then((m) => ({ default: m.PricingPage })));
const RulesPage = lazyRoute('RulesPage', () => import('@/pages/RulesPage').then((m) => ({ default: m.RulesPage })));
const AdminPage = lazyRoute('AdminPage', () => import('@/pages/AdminPage').then((m) => ({ default: m.AdminPage })));
const CompanyProfilePage = lazyRoute('CompanyProfilePage', () => import('@/pages/CompanyProfilePage').then((m) => ({ default: m.CompanyProfilePage })));
const MessagesPage = lazyRoute('MessagesPage', () => import('@/pages/MessagesPage').then((m) => ({ default: m.MessagesPage })));
const ChatPage = lazyRoute('ChatPage', () => import('@/pages/ChatPage').then((m) => ({ default: m.ChatPage })));
const WalletPage = lazyRoute('WalletPage', () => import('@/pages/WalletPage').then((m) => ({ default: m.WalletPage })));
const StoresPage = lazyRoute('StoresPage', () => import('@/pages/StoresPage').then((m) => ({ default: m.StoresPage })));
const ShopsPage = lazyRoute('ShopsPage', () => import('@/pages/ShopsPage').then((m) => ({ default: m.ShopsPage })));
const CompanyJoinPage = lazyRoute('CompanyJoinPage', () => import('@/pages/CompanyJoinPage').then((m) => ({ default: m.CompanyJoinPage })));
const OperatorPanelPage = lazyRoute('OperatorPanelPage', () => import('@/pages/OperatorPanelPage').then((m) => ({ default: m.default })));
const NotificationsPage = lazyRoute('NotificationsPage', () => import('@/pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage })));
const PaymentSuccessPage = lazyRoute('PaymentSuccessPage', () => import('@/pages/PaymentSuccessPage').then((m) => ({ default: m.PaymentSuccessPage })));
const PaymentErrorPage = lazyRoute('PaymentErrorPage', () => import('@/pages/PaymentErrorPage').then((m) => ({ default: m.PaymentErrorPage })));
const AutoRepliesPage = lazyRoute('AutoRepliesPage', () => import('@/pages/AutoRepliesPage').then((m) => ({ default: m.AutoRepliesPage })));

function AppContent() {
  const { route } = useRouter();
  const { user, isOperator, isAdmin, loading: authLoading } = useAuth();
  const moduleDefinitions = useOkiOkModules();
  const [categories, setCategories] = useState<Category[]>([]);
  const [settings, setSettings] = useState<SiteSettings | null>(null);
  // Флаг «приложение ещё грузится». Пока true — показываем единый
  // полноэкранный лоадер и НЕ рендерим контент (никаких скелетонов).
  const [booting, setBooting] = useState(true);

  const loadData = useCallback(() => {
    fetchCategories().then(setCategories).catch(() => {});
    fetchSiteSettings().then(setSettings).catch(() => {});
  }, []);

  // Начальная загрузка: категории и настройки нужны для оболочки/навигации.
  // Чанки страниц грузятся лениво по маршруту — предзагрузка главной не должна
  // блокировать первый экран (особенно на поддомене магазина и слабых сетях).
  // Страховочный таймаут гарантирует, что лоадер не «зависнет» навсегда.
  useEffect(() => {
    let cancelled = false;
    let settled = false;

    const finish = (cats?: Category[], st?: SiteSettings | null) => {
      if (cancelled || settled) return;
      settled = true;
      if (cats) setCategories(cats);
      if (st !== undefined) setSettings(st);
      setBooting(false);
    };

    const safety = window.setTimeout(() => finish(), 8000);

    Promise.all([fetchCategories(), fetchSiteSettings()])
      .then(([cats, st]) => finish(cats, st))
      .catch(() => finish());

    // Фоновая подгрузка главной — без влияния на boot.
    import('@/pages/HomePage').catch(() => {});

    return () => {
      cancelled = true;
      window.clearTimeout(safety);
    };
  }, []);

  useEffect(() => {
    if (!booting) return;
    // Скрыть лоадер, если первичные данные не понадобились (fallback).
    // (Основная логика уже выше; здесь можно добавить доп. условия.)
  }, [booting]);

  // Редирект на вход для /create — только в эффекте: navigate() во время
  // рендера нарушает правила React и дублируется в StrictMode.
  useEffect(() => {
    // Пока идёт проверка /auth/me, user ещё null: без этой проверки
    // авторизованного пользователя выбрасывало на форму входа при холодной
    // загрузке защищённого URL (/create → /signin?next=/create).
    if (authLoading) return;
    if (route.path === '/create' && !user) {
      navigate(withReturnUrl('/create'));
    }
  }, [route.path, user, authLoading]);

  const handleSearch = useCallback((query: string, city: string) => {
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (city) params.set('city', city);
    navigate(`/search?${params.toString()}`);
  }, []);

  const path = route.path;
  const q = route.query.get('q') ?? '';
  const city = route.query.get('city') ?? '';
  const sort = route.query.get('sort') ?? 'new';
  const featuredOnly = route.query.get('featured') === 'true';
  const companyOnly = route.query.get('company') === '1';
  // Аукционы удалены — фильтр по типу объявления больше не используется.

  // Route matching
  let m;
  let page;

  // Страницы, зарегистрированные runtime-модулями. Проверяются после ядра,
  // но до 404 — модуль может добавлять новые разделы без правки App.tsx.
  let modulePageMatch: { component: React.ComponentType<LegacyAny>; params: Record<string, string>; layout?: boolean } | null = null;
  for (const mod of moduleDefinitions) {
    for (const def of mod.routes ?? []) {
      const params = matchRoute(def.path, path);
      if (params) {
        modulePageMatch = { component: def.component, params, layout: def.layout };
        break;
      }
    }
    if (modulePageMatch) break;
  }

  if (path === '/' || path === '') {
    page = <HomePage settings={settings} categories={categories} onSearch={handleSearch} />;
  } else if (path === '/signin') {
    page = <AuthPage settings={settings} categories={categories} mode="signin" />;
  } else if (path === '/signup') {
    page = <AuthPage settings={settings} categories={categories} mode="signup" />;
  } else if (path === '/forgot') {
    page = <ForgotPasswordPage settings={settings} categories={categories} />;
  } else if (path === '/reset-password') {
    const resetToken = route.query.get('token') || '';
    page = <ResetPasswordPage settings={settings} categories={categories} token={resetToken} />;
  } else if (path === '/verify-email') {
    page = <VerifyEmailPage settings={settings} categories={categories} />;
  } else if (path === '/search') {
    page = (
      <SearchPage
        settings={settings}
        categories={categories}
        searchQuery={q}
        city={city}
        sort={sort}
        featuredOnly={featuredOnly}
        companyOnly={companyOnly}
      />
    );
  } else if ((m = matchRoute('/category/:slug', path))) {
    page = (
      <SearchPage
        settings={settings}
        categories={categories}
        categorySlug={m.slug}
        city={city}
        sort={sort}
      />
    );
  } else if ((m = matchRoute('/product/:slug', path))) {
    page = <ListingDetailPage slug={m.slug} settings={settings} categories={categories} onSearch={handleSearch} />;
  } else if (path === '/create' && !user) {
    // Редирект на вход выполняет useEffect выше (не во время рендера).
    page = null;
  } else if (path === '/create') {
    page = <CreateListingPage settings={settings} categories={categories} />;
  } else if ((m = matchRoute('/edit/:id', path))) {
    page = <CreateListingPage settings={settings} categories={categories} editId={m.id} />;
  } else if ((m = matchRoute('/promote/:id', path))) {
    page = <PricingPage settings={settings} categories={categories} onSearch={handleSearch} promoteId={m.id} />;
  } else if ((m = matchRoute('/l/:slug', path))) {
    // SEO-посадочная: категория × город × фильтр со своим текстом.
    page = <SeoLandingPage slug={m.slug} settings={settings} categories={categories} onSearch={handleSearch} />;
  } else if (path === '/contacts') {
    page = <ContactsPage settings={settings} categories={categories} onSearch={handleSearch} />;
  } else if (path === '/offer') {
    page = <LegalPage title="Публичная оферта">
      <LegalSection num={1} title="Общие положения">
        <LegalParagraph>Настоящий документ является официальным предложением (публичной офертой) {settings?.contact_name || 'ИП Кушнир С.О.'} для заключения договора на оказание информационных услуг по размещению объявлений на сайте <strong>okiok.ru</strong>.</LegalParagraph>
        <LegalParagraph>Совершение действий по регистрации на сайте и/или размещения объявлений означает полное и безоговорочное принятие (акцепт) настоящей оферты.</LegalParagraph>
      </LegalSection>
      <LegalSection num={2} title="Предмет договора">
        <LegalParagraph>Исполнитель предоставляет Пользователю доступ к функционалу сайта для размещения объявлений о продаже товаров и услуг.</LegalParagraph>
        <LegalParagraph>Услуги оказываются на условиях, описанных на сайте в разделе &laquo;Платные услуги&raquo;.</LegalParagraph>
      </LegalSection>
      <LegalSection num={3} title="Права и обязанности сторон">
        <LegalParagraph>Пользователь обязуется размещать достоверную информацию и не нарушать действующее законодательство РФ.</LegalParagraph>
        <LegalParagraph>Исполнитель оставляет за собой право удалять объявления, нарушающие правила площадки.</LegalParagraph>
      </LegalSection>
      <LegalSection num={4} title="Ответственность">
        <LegalParagraph>Исполнитель не несёт ответственности за качество товаров, размещённых Пользователями.</LegalParagraph>
        <LegalParagraph>Стороны несут ответственность в соответствии с действующим законодательством РФ.</LegalParagraph>
      </LegalSection>
      <LegalSection num={5} title="Заключительные положения">
        <LegalParagraph>Настоящая оферта вступает в силу с момента её размещения на сайте.</LegalParagraph>
        <LegalParagraph>Исполнитель вправе вносить изменения в оферту. Актуальная версия доступна по адресу <strong>okiok.ru/offer</strong>.</LegalParagraph>
      </LegalSection>
    </LegalPage>;
  } else if (path === '/privacy') {
    page = <LegalPage title="Политика конфиденциальности">
      <LegalSection num={1} title="Сбор персональных данных">
        <LegalParagraph>При регистрации на сайте <strong>okiok.ru</strong> мы собираем: адрес электронной почты, имя пользователя, номер телефона (при указании).</LegalParagraph>
        <LegalParagraph>При размещении объявлений могут дополнительно собираться: фотографии товаров, геолокация, описание.</LegalParagraph>
      </LegalSection>
      <LegalSection num={2} title="Использование данных">
        <LegalParagraph>Персональные данные используются исключительно для предоставления сервиса, связи с пользователем и обработки сделок.</LegalParagraph>
        <LegalParagraph>Мы не передаём персональные данные третьим лицам, за исключением случаев, предусмотренных законодательством РФ.</LegalParagraph>
      </LegalSection>
      <LegalSection num={3} title="Cookies">
        <LegalParagraph>Сайт использует файлы cookie для улучшения пользовательского опыта и обеспечения работоспособности сервиса.</LegalParagraph>
      </LegalSection>
      <LegalSection num={4} title="Безопасность">
        <LegalParagraph>Мы принимаем технические и организационные меры для защиты персональных данных от несанкционированного доступа.</LegalParagraph>
      </LegalSection>
      <LegalSection num={5} title="Контакты">
        <LegalParagraph>По вопросам обработки персональных данных: {settings?.contact_email ? <a href={`mailto:${settings.contact_email}`} className="text-gold-400 hover:underline">{settings.contact_email}</a> : <span className="text-cream-100/40">не указан</span>}</LegalParagraph>
      </LegalSection>
    </LegalPage>;
  } else if (path === '/user-agreement') {
    page = <LegalPage title="Пользовательское соглашение">
      <LegalSection num={1} title="Предмет соглашения">
        <LegalParagraph>Настоящее соглашение определяет условия использования сайта <strong>okiok.ru</strong> (далее — Сайт).</LegalParagraph>
        <LegalParagraph>Использование Сайта означает полное принятие настоящего соглашения.</LegalParagraph>
      </LegalSection>
      <LegalSection num={2} title="Регистрация и аккаунт">
        <LegalParagraph>Для использования полного функционала Сайта необходима регистрация.</LegalParagraph>
        <LegalParagraph>Пользователь несёт ответственность за безопасность своего аккаунта и пароля.</LegalParagraph>
        <LegalParagraph>Запрещается использовать аккаунт другого пользователя без его согласия.</LegalParagraph>
      </LegalSection>
      <LegalSection num={3} title="Размещение объявлений">
        <LegalParagraph>Пользователь имеет право размещать объявления о продаже товаров и услуг, не запрещённых законодательством РФ.</LegalParagraph>
        <LegalParagraph>Запрещается размещение: оружия, наркотиков, контрафактной продукции, порнографических материалов.</LegalParagraph>
        <LegalParagraph>Администрация Сайта оставляет за собой право удалять объявления без предварительного уведомления.</LegalParagraph>
      </LegalSection>
      <LegalSection num={4} title="Ответственность">
        <LegalParagraph>Сайт выступает как площадка для связи между покупателями и продавцами и не несёт ответственности за качество товаров и безопасность сделок.</LegalParagraph>
        <LegalParagraph>Пользователи несут персональную ответственность за законность размещённых объявлений.</LegalParagraph>
      </LegalSection>
      <LegalSection num={5} title="Изменения">
        <LegalParagraph>Администрация Сайта оставляет за собой право изменять настоящее соглашение. Актуальная версия доступна по адресу <strong>okiok.ru/user-agreement</strong>.</LegalParagraph>
      </LegalSection>
    </LegalPage>;
  } else if (path === '/pricing') {
    page = <PricingPage settings={settings} categories={categories} onSearch={handleSearch} />;
  } else if (path === '/rules') {
    page = <RulesPage settings={settings} categories={categories} onSearch={handleSearch} />;
  } else if (path === '/notifications') {
    page = <NotificationsPage settings={settings} categories={categories} onSearch={handleSearch} />;
  } else if (path.startsWith('/dashboard')) {
    page = <DashboardPage settings={settings} categories={categories} route={route} onSearch={handleSearch} />;
  } else if ((m = matchRoute('/store/:userId', path))) {
    page = <StorePage userId={m.userId} settings={settings} categories={categories} onSearch={handleSearch} />;
  } else if (path === '/company/edit') {
    // Алиас: реальное редактирование — /dashboard/company. Без этого route
    // /company/:slug перехватывает "edit" и открывает несуществующую компанию.
    page = <DashboardPage settings={settings} categories={categories} route={route} onSearch={handleSearch} />;
  } else if ((m = matchRoute('/company/:id/join/:code', path))) {
    // Ссылка приглашения из кабинета компании: /company/<id>/join/<code>.
    page = <CompanyJoinPage code={m.code} />;
  } else if ((m = matchRoute('/company/:slug', path))) {
    page = <CompanyProfilePage slug={m.slug} settings={settings} categories={categories} onSearch={handleSearch} />;
  } else if (path === '/catalog') {
    page = <CatalogPage settings={settings} categories={categories} onSearch={handleSearch} />;
  } else if (path === '/stores') {
    page = <StoresPage settings={settings} categories={categories} onSearch={handleSearch} />;
  } else if (path === '/shops') {
    const storyId = route.query.get('story');
    page = (
      <ShopsPage
        settings={settings}
        startStoryId={storyId}
        onBack={() => navigate('/')}
      />
    );
  } else if ((m = matchRoute('/company/join/:code', path))) {
    page = <CompanyJoinPage code={m.code} />;
  } else if (path === '/messages' && route.query.get('tab') === 'support') {
    page = <MessagesPage settings={settings} categories={categories} route={route} onSearch={handleSearch} tab="support" />;
  } else if (path === '/messages') {
    page = <MessagesPage settings={settings} categories={categories} route={route} onSearch={handleSearch} />;
  } else if ((m = matchRoute('/messages/:id', path))) {
    page = <ChatPage settings={settings} categories={categories} onSearch={handleSearch} conversationId={m.id} />;
  } else if (path === '/support') {
    page = <MessagesPage settings={settings} categories={categories} route={route} onSearch={handleSearch} tab="support" />;
  } else if ((m = matchRoute('/support/:id', path))) {
    page = <ChatPage settings={settings} categories={categories} onSearch={handleSearch} isSupport conversationId={m.id} />;
  } else if (path === '/payment-success') {
    page = <PaymentSuccessPage />;
  } else if (path === '/payment-error') {
    page = <PaymentErrorPage />;
  } else if (path === '/auto-replies') {
    page = <AutoRepliesPage settings={settings} categories={categories} />;
  } else if (path === '/wallet') {
    page = <WalletPage settings={settings} categories={categories} onSearch={handleSearch} />;
  } else if (path === '/operator' && (isOperator || isAdmin)) {
    page = <OperatorPanelPage />;
  } else if (isOperator && (path === '/admin' || path.startsWith('/admin/'))) {
    page = <OperatorPanelPage />;
  } else if (path === '/admin' || path.startsWith('/admin/')) {
    page = (
      <AdminPage
        settings={settings}
        categories={categories}
        refreshSettings={loadData}
        refreshCategories={loadData}
      />
    );
  } else if (modulePageMatch) {
    const ModulePage = modulePageMatch.component;
    const moduleContent = (
      <ModulePage
        route={route}
        params={modulePageMatch.params}
        settings={settings}
        categories={categories}
        onSearch={handleSearch}
      />
    );
    page = modulePageMatch.layout === false
      ? moduleContent
      : (
        <AppLayout settings={settings} categories={categories} onSearch={handleSearch}>
          {moduleContent}
        </AppLayout>
      );
  } else if (path === '/shop-not-found') {
    // Поддомен магазина не найден/освободился: показываем 404 магазина,
    // а не главную OkiOk.
    page = <NotFoundPage settings={settings} categories={categories} shopMode />;
  } else {
    // 404 внутри AppLayout (шапка/нижняя навигация на всех страницах) +
    // явный meta robots=noindex в самом компоненте.
    page = <NotFoundPage settings={settings} categories={categories} />;
  }

  // Пока приложение «загружается» — показываем ТОЛЬКО полноэкранный лоадер.
  // Никаких заглушек/скелетонов/частичного контента.
  if (booting) {
    return <FullScreenLoader />;
  }

  // Пока не пришёл ответ /auth/me,user равен null — и любой защищённый
  // экран успевал сработать редирект на /signin, обрывая сессию. Поэтому
  // ждём завершения проверки авторизации, прежде чем что-либо рендерить.
  if (authLoading) {
    return <FullScreenLoader />;
  }

  // Per-route ErrorBoundary изолирует падение чанка/страницы: остальной сайт
  // продолжает работать, а кнопка «Повторить» не перезагружает вкладку.
  return (
    <RouteErrorBoundary resetKey={path}>
      <Suspense fallback={<FullScreenLoader />}>
        <PageTransition>{page}</PageTransition>
      </Suspense>
    </RouteErrorBoundary>
  );
}

function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <AppContent />
      </ToastProvider>
    </AuthProvider>
  );
}

export default App;
