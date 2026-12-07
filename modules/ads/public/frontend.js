// Ads runtime module — plain browser ESM (no imports, no JSX, no build step).
// Загружается ядром как /modules/ads/frontend.js после установки window.OkiOk.

(function () {
  const OkiOk = window.OkiOk;
  if (!OkiOk) return;

  const { React, hooks, h, Fragment, api, ui, router } = OkiOk;
  const { useState, useEffect, useMemo, useCallback, useRef } = hooks;

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function str(value, fallback = '') {
    return value === null || value === undefined ? fallback : String(value);
  }

  function toInt(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.trunc(n) : fallback;
  }

  function asArray(data, keys) {
    if (Array.isArray(data)) return data;
    if (data && typeof data === 'object') {
      for (const key of keys || []) {
        if (Array.isArray(data[key])) return data[key];
      }
      if (Array.isArray(data.items)) return data.items;
      if (Array.isArray(data.data)) return data.data;
    }
    return [];
  }

  function uuid() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return window.crypto.randomUUID();
      }
    } catch (_) {}
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function safeGet(storage, key) {
    try { return storage ? storage.getItem(key) : null; } catch (_) { return null; }
  }
  function safeSet(storage, key, value) {
    try { if (storage) storage.setItem(key, value); } catch (_) {}
  }
  function readJson(storage, key, fallback) {
    const raw = safeGet(storage, key);
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw);
      return parsed ?? fallback;
    } catch (_) {
      return fallback;
    }
  }
  function writeJson(storage, key, value) {
    safeSet(storage, key, JSON.stringify(value));
  }

  function getSessionId() {
    let id = safeGet(window.localStorage, 'okiok_ad_session');
    if (!id) {
      id = uuid();
      safeSet(window.localStorage, 'okiok_ad_session', id);
    }
    return id;
  }

  function getDevice() {
    const ua = String((window.navigator && window.navigator.userAgent) || '');
    if (/tablet|ipad/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua))) return 'tablet';
    return window.innerWidth < 768 ? 'mobile' : 'desktop';
  }

  function getRegion() {
    try {
      return String(window.localStorage.getItem('selected_city') || '').trim();
    } catch (_) {
      return '';
    }
  }

  function withTargeting(base) {
    const region = getRegion();
    return region ? base + '&region=' + encodeURIComponent(region) : base;
  }

  function isAbsoluteUrl(url) {
    return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(String(url || ''));
  }

  function goTo(target) {
    const url = str(target).trim();
    if (!url) return;
    if (isAbsoluteUrl(url)) {
      window.location.assign(url);
    } else {
      router.navigate(url);
    }
  }

  function pickImage(campaign, device) {
    const mobile = str(campaign.mobile_image_url || campaign.mobileImageUrl);
    const desktop = str(campaign.image_url || campaign.imageUrl);
    if (device === 'mobile' && mobile) return mobile;
    return desktop || mobile;
  }

  function pickTarget(item) {
    return str(item.target_url || item.targetUrl || item.url || item.link);
  }

  function parseJsonMaybe(value, fallback) {
    if (value === null || value === undefined || value === '') return fallback;
    if (typeof value === 'object') return value;
    try { return JSON.parse(String(value)); } catch (_) { return fallback; }
  }

  function parseDate(value) {
    if (!value) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function inDateRange(item, now) {
    const start = parseDate(item.starts_at || item.start_at || item.startsAt || item.startAt);
    const end = parseDate(item.ends_at || item.end_at || item.endsAt || item.endAt);
    if (start && now < start) return false;
    if (end && now > end) return false;
    return true;
  }

  function deviceAllowed(item, device) {
    const raw = parseJsonMaybe(item.devices, ['desktop', 'tablet', 'mobile']);
    const list = Array.isArray(raw) ? raw.map((v) => str(v).toLowerCase()) : [];
    if (!list.length) return true;
    return list.includes(device);
  }

  async function postEvent(payload) {
    const body = Object.assign({
      eventId: 'evt-' + uuid(),
      sessionId: getSessionId(),
      deviceType: getDevice(),
    }, payload || {});
    // Нормализуем имена для разных реализаций бэкенда.
    if (body.campaignId && !body.campaign_id) body.campaign_id = body.campaignId;
    if (body.popupId && !body.popup_id) body.popup_id = body.popupId;
    if (body.slotId && !body.slot_id) body.slot_id = body.slotId;

    try {
      const token = typeof api.getToken === 'function' ? api.getToken() : null;
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      await fetch('/api/ads/events', {
        method: 'POST',
        headers,
        credentials: 'include',
        keepalive: true,
        body: JSON.stringify(body),
      });
    } catch (_) {
      try { await api.post('/ads/events', body); } catch (_) {}
    }
  }

  // ---------------------------------------------------------------------------
  // Promoted shops cache + feed transform
  // ---------------------------------------------------------------------------

  let promotedState = { byCompany: new Map(), byOwner: new Map(), loaded: false };
  const promotedListeners = new Set();

  function notifyPromoted() {
    promotedListeners.forEach(function (fn) { try { fn(); } catch (_) {} });
  }

  function setPromoted(data) {
    const list = asArray(data, ['promotions', 'shops', 'items']);
    const byCompany = new Map();
    const byOwner = new Map();
    for (const row of list) {
      if (!row || typeof row !== 'object') continue;
      const companyId = str(row.company_id || row.companyId || (row.company && row.company.id));
      const ownerId = str(row.owner_user_id || row.ownerUserId || (row.company && row.company.user_id));
      const info = {
        badge_text: str(row.badge_text || row.badgeText || 'Продвигаемый магазин'),
        priority: toInt(row.priority, 0),
        company_id: companyId,
        owner_user_id: ownerId,
      };
      if (companyId) byCompany.set(companyId, info);
      if (ownerId) byOwner.set(ownerId, info);
    }
    promotedState = { byCompany, byOwner, loaded: true };
    notifyPromoted();
  }

  async function refreshPromoted() {
    try {
      const data = await api.get('/ads/shops/promoted');
      setPromoted(data);
    } catch (_) {
      // Не ломаем основной интерфейс, если модуль рекламы недоступен.
    }
  }

  function findPromotion(shop) {
    if (!shop) return null;
    const owner = shop.owner && typeof shop.owner === 'object' ? shop.owner : {};
    const companyId = str(shop.company_id || shop.companyId || owner.id || owner.company_id);
    const ownerId = str(shop.owner_user_id || shop.ownerUserId || owner.user_id || owner.userId || shop.user_id);
    if (companyId && promotedState.byCompany.has(companyId)) return promotedState.byCompany.get(companyId);
    if (ownerId && promotedState.byOwner.has(ownerId)) return promotedState.byOwner.get(ownerId);
    // Для company-kind шопа owner.id часто совпадает с id компании.
    if (str(owner.id) && promotedState.byCompany.has(str(owner.id))) return promotedState.byCompany.get(str(owner.id));
    return null;
  }

  function promotedFeedTransform(items) {
    if (!Array.isArray(items) || !items.length || !promotedState.loaded) return items;
    const decorated = items.map(function (item, index) {
      const promo = findPromotion(item);
      return { item, index, promo, priority: promo ? toInt(promo.priority, 0) : -Infinity };
    });
    const hasPromo = decorated.some(function (d) { return !!d.promo; });
    if (!hasPromo) return items;
    decorated.sort(function (a, b) {
      if (!!a.promo !== !!b.promo) return a.promo ? -1 : 1;
      if (a.priority !== b.priority) return b.priority - a.priority;
      return a.index - b.index;
    });
    return decorated.map(function (d) { return d.item; });
  }

  function usePromotedState() {
    const [, force] = useState(0);
    useEffect(function () {
      const fn = function () { force(function (x) { return x + 1; }); };
      promotedListeners.add(fn);
      return function () { promotedListeners.delete(fn); };
    }, []);
    return promotedState;
  }

  // ---------------------------------------------------------------------------
  // Campaign loader hook
  // ---------------------------------------------------------------------------

  function useActiveCampaigns(slotId) {
    const [state, setState] = useState({ loading: true, campaigns: [] });
    const device = getDevice();

    useEffect(function () {
      let alive = true;
      setState({ loading: true, campaigns: [] });
      (async function () {
        try {
          const data = await api.get(withTargeting('/ads/active?slot=' + encodeURIComponent(slotId) + '&device=' + encodeURIComponent(device)));
          if (!alive) return;
          const campaigns = asArray(data, ['campaigns']).filter(function (c) {
            if (!c || c.is_active === false) return false;
            if (!inDateRange(c, new Date())) return false;
            if (!deviceAllowed(c, device)) return false;
            return !!pickImage(c, device);
          });
          setState({ loading: false, campaigns: campaigns });
        } catch (_) {
          if (alive) setState({ loading: false, campaigns: [] });
        }
      })();
      return function () { alive = false; };
    }, [slotId, device]);

    return state;
  }

  function useImpressionOnce(item, makePayload) {
    const sentRef = useRef(new Set());
    useEffect(function () {
      if (!item) return;
      const id = str(item.id || item.campaign_id || item.popup_id);
      if (!id) return;
      if (sentRef.current.has(id)) return;
      sentRef.current.add(id);
      postEvent(makePayload(id));
    }, [item ? str(item.id || item.campaign_id || item.popup_id) : '']);
  }

  // ---------------------------------------------------------------------------
  // Slot: home.hero — full hero replacement carousel
  // ---------------------------------------------------------------------------

  function AdHeroCarousel(props) {
    const slotApi = props && props.slot;
    const device = getDevice();
    const { loading, campaigns } = useActiveCampaigns('hero');
    const [index, setIndex] = useState(0);

    useEffect(function () { setIndex(0); }, [campaigns.length]);

    useEffect(function () {
      if (!slotApi || typeof slotApi.setEmpty !== 'function') return;
      slotApi.setEmpty(!loading && campaigns.length === 0);
    }, [slotApi, loading, campaigns.length]);

    useEffect(function () {
      if (campaigns.length <= 1) return;
      const current = campaigns[index] || campaigns[0];
      const auto = current && (current.auto_rotate === true || current.autoRotate === true);
      if (!auto) return;
      const interval = Math.max(3000, toInt(current.rotation_interval_ms || current.rotationIntervalMs, 5000));
      const t = window.setInterval(function () {
        setIndex(function (i) { return (i + 1) % campaigns.length; });
      }, interval);
      return function () { window.clearInterval(t); };
    }, [campaigns, index]);

    const active = campaigns[index] || null;
    useImpressionOnce(active, function (id) {
      return { eventId: 'imp-hero-' + getSessionId() + '-' + id, type: 'impression', campaignId: id, slotId: 'hero' };
    });

    // Пока данные загружаются, показываем оригинальный hero ядра —
    // так не возникает мигания пустого верхнего блока.
    if (loading) return (props && props.fallback) || null;
    if (campaigns.length === 0) return null;

    const showControls = campaigns.length > 1;

    function renderSlide(campaign, i) {
      const image = pickImage(campaign, device);
      const target = pickTarget(campaign);
      const title = str(campaign.title);
      const desc = str(campaign.description);
      const cta = str(campaign.cta_text || campaign.ctaText || (target ? 'Подробнее' : ''));

      function onClick(e) {
        if (!target) return;
        e.preventDefault();
        postEvent({ eventId: 'clk-hero-' + getSessionId() + '-' + str(campaign.id) + '-' + Date.now(), type: 'click', campaignId: str(campaign.id), slotId: 'hero' });
        goTo(target);
      }

      return h('div', {
        key: str(campaign.id || i),
        className: 'ad-hero__slide',
        role: 'group',
        'aria-roledescription': 'слайд',
        'aria-label': (i + 1) + ' из ' + campaigns.length,
      },
        h('div', { className: 'ad-hero__inner' },
          h('div', { className: 'ad-hero__content' },
            h('span', { className: 'ad-badge' }, 'Реклама'),
            title ? h('h2', { className: 'ad-hero__title' }, title) : null,
            desc ? h('p', { className: 'ad-hero__desc' }, desc) : null,
            target ? h('button', { type: 'button', className: 'btn btn-primary ad-hero__cta', onClick: onClick }, cta || 'Подробнее') : null
          ),
          h('div', { className: 'ad-hero__media' },
            image ? h('img', {
              className: 'ad-hero__img',
              src: image,
              alt: title || 'Рекламный баннер',
              loading: i === 0 ? 'eager' : 'lazy',
              onClick: target ? onClick : undefined,
              style: target ? { cursor: 'pointer' } : undefined,
            }) : null
          )
        )
      );
    }

    return h('section', { className: 'ad-hero', 'aria-label': 'Рекламная карусель' },
      h('div', { className: 'ad-hero__track', style: { transform: 'translateX(-' + (index * 100) + '%)' } },
        campaigns.map(renderSlide)
      ),
      showControls ? h('div', { className: 'ad-hero__controls' },
        h('button', {
          type: 'button', className: 'ad-hero__arrow', 'aria-label': 'Предыдущий баннер',
          onClick: function () { setIndex(function (i) { return (i - 1 + campaigns.length) % campaigns.length; }); }
        }, '‹'),
        h('div', { className: 'ad-hero__dots', role: 'tablist', 'aria-label': 'Слайды' },
          campaigns.map(function (_, i) {
            return h('button', {
              key: i, type: 'button',
              className: 'ad-hero__dot' + (i === index ? ' is-active' : ''),
              'aria-label': 'Слайд ' + (i + 1),
              'aria-current': i === index ? 'true' : undefined,
              onClick: function () { setIndex(i); }
            });
          })
        ),
        h('button', {
          type: 'button', className: 'ad-hero__arrow', 'aria-label': 'Следующий баннер',
          onClick: function () { setIndex(function (i) { return (i + 1) % campaigns.length; }); }
        }, '›')
      ) : null
    );
  }

  // ---------------------------------------------------------------------------
  // Slot: home.afterCategories — horizontal banner/strip
  // ---------------------------------------------------------------------------

  function AdHorizontalStrip(props) {
    const slotApi = props && props.slot;
    const device = getDevice();
    const { loading, campaigns } = useActiveCampaigns('home_after_categories');
    const [index, setIndex] = useState(0);

    useEffect(function () { setIndex(0); }, [campaigns.length]);
    useEffect(function () {
      if (slotApi && typeof slotApi.setEmpty === 'function') {
        slotApi.setEmpty(!loading && campaigns.length === 0);
      }
    }, [slotApi, loading, campaigns.length]);

    useEffect(function () {
      if (campaigns.length <= 1) return;
      const current = campaigns[index] || campaigns[0];
      const auto = current && (current.auto_rotate === true || current.autoRotate === true);
      if (!auto) return;
      const interval = Math.max(3000, toInt(current.rotation_interval_ms || current.rotationIntervalMs, 5000));
      const t = window.setInterval(function () {
        setIndex(function (i) { return (i + 1) % campaigns.length; });
      }, interval);
      return function () { window.clearInterval(t); };
    }, [campaigns, index]);

    const active = campaigns[index] || null;
    useImpressionOnce(active, function (id) {
      return { eventId: 'imp-strip-' + getSessionId() + '-' + id, type: 'impression', campaignId: id, slotId: 'home_after_categories' };
    });

    if (loading || campaigns.length === 0) return null;
    const showControls = campaigns.length > 1;

    function renderSlide(campaign, i) {
      const image = pickImage(campaign, device);
      const target = pickTarget(campaign);
      const title = str(campaign.title);
      const desc = str(campaign.description);
      const cta = str(campaign.cta_text || campaign.ctaText || (target ? 'Открыть' : ''));
      function onClick(e) {
        if (!target) return;
        e.preventDefault();
        postEvent({ eventId: 'clk-strip-' + getSessionId() + '-' + str(campaign.id) + '-' + Date.now(), type: 'click', campaignId: str(campaign.id), slotId: 'home_after_categories' });
        goTo(target);
      }
      return h('div', { key: str(campaign.id || i), className: 'ad-strip__slide' },
        h('div', { className: 'ad-strip__inner' },
          h('div', { className: 'ad-strip__media' },
            image ? h('img', { className: 'ad-strip__img', src: image, alt: title || 'Рекламный баннер', loading: 'lazy', onClick: target ? onClick : undefined, style: target ? { cursor: 'pointer' } : undefined }) : null
          ),
          h('div', { className: 'ad-strip__content' },
            h('span', { className: 'ad-badge' }, 'Реклама'),
            title ? h('h3', { className: 'ad-strip__title' }, title) : null,
            desc ? h('p', { className: 'ad-strip__desc' }, desc) : null,
            target ? h('button', { type: 'button', className: 'btn btn-outline ad-strip__cta', onClick: onClick }, cta || 'Открыть') : null
          )
        )
      );
    }

    return h('section', { className: 'ad-strip ok-section', 'aria-label': 'Рекламный баннер' },
      h('div', { className: 'ad-strip__track', style: { transform: 'translateX(-' + (index * 100) + '%)' } },
        campaigns.map(renderSlide)
      ),
      showControls ? h('div', { className: 'ad-strip__controls' },
        h('button', { type: 'button', className: 'ad-strip__arrow', 'aria-label': 'Предыдущий', onClick: function () { setIndex(function (i) { return (i - 1 + campaigns.length) % campaigns.length; }); } }, '‹'),
        h('div', { className: 'ad-strip__dots' },
          campaigns.map(function (_, i) {
            return h('button', { key: i, type: 'button', className: 'ad-strip__dot' + (i === index ? ' is-active' : ''), 'aria-label': 'Баннер ' + (i + 1), onClick: function () { setIndex(i); } });
          })
        ),
        h('button', { type: 'button', className: 'ad-strip__arrow', 'aria-label': 'Следующий', onClick: function () { setIndex(function (i) { return (i + 1) % campaigns.length; }); } }, '›')
      ) : null
    );
  }

  // ---------------------------------------------------------------------------
  // Универсальный баннер: category_page, listing_page, search_results
  // ---------------------------------------------------------------------------

  function AdBannerBlock(props) {
    const slotId = (props && props.slotId) || 'category_page';
    const device = getDevice();
    const slotApi = props && props.slot;
    const { loading, campaigns } = useActiveCampaigns(slotId);
    const active = campaigns[0] || null;

    useEffect(function () {
      if (slotApi && typeof slotApi.setEmpty === 'function') {
        slotApi.setEmpty(!loading && campaigns.length === 0);
      }
    }, [slotApi, loading, campaigns.length]);

    useImpressionOnce(active, function (id) {
      return {
        eventId: 'imp-banner-' + slotId + '-' + getSessionId() + '-' + id,
        type: 'impression', campaignId: id, slotId: slotId,
      };
    });

    if (loading || !active) return null;

    const image = pickImage(active, device);
    const target = pickTarget(active);
    const title = str(active.title);
    const desc = str(active.description);
    const cta = str(active.cta_text || (target ? 'Подробнее' : ''));

    function onClick(e) {
      if (!target) return;
      e.preventDefault();
      postEvent({
        eventId: 'clk-banner-' + slotId + '-' + getSessionId() + '-' + str(active.id) + '-' + Date.now(),
        type: 'click', campaignId: str(active.id), slotId: slotId,
      });
      goTo(target);
    }

    return h('section', { className: 'ad-strip ok-section', style: { margin: '16px 0' }, 'aria-label': 'Рекламный баннер' },
      h('div', { className: 'ad-strip__inner' },
        h('div', { className: 'ad-strip__media' },
          image ? h('img', { className: 'ad-strip__img', src: image, alt: title || 'Рекламный баннер', loading: 'lazy', onClick: target ? onClick : undefined, style: target ? { cursor: 'pointer' } : undefined }) : null
        ),
        h('div', { className: 'ad-strip__content' },
          h('span', { className: 'ad-badge' }, 'Промо'),
          title ? h('h3', { className: 'ad-strip__title' }, title) : null,
          desc ? h('p', { className: 'ad-strip__desc' }, desc) : null,
          target ? h('button', { type: 'button', className: 'btn btn-outline ad-strip__cta', onClick: onClick }, cta) : null
        )
      )
    );
  }

  // ---------------------------------------------------------------------------
  // Slot: shop.card.badge
  // ---------------------------------------------------------------------------

  function ShopPromoBadge(props) {
    usePromotedState();
    const shop = props && props.shop;
    const promo = findPromotion(shop);
    if (!promo) return null;
    return h('span', { className: 'ad-shop-badge', title: 'Продвигаемый магазин' }, promo.badge_text || 'Продвигаемый магазин');
  }

  // ---------------------------------------------------------------------------
  // Popup logic
  // ---------------------------------------------------------------------------

  function getWeekKey(date) {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const day = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - day);
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const week = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
    return d.getUTCFullYear() + '-W' + week;
  }

  function bumpCounter(key) {
    const n = toInt(safeGet(window.sessionStorage, key), 0) + 1;
    safeSet(window.sessionStorage, key, String(n));
    return n;
  }

  function conditionResult(key, cond, ctx) {
    switch (key) {
      case 'delaySeconds':
      case 'delay_seconds':
        return ctx.secondsSinceOpen >= toInt(cond, 0);
      case 'secondsSinceRouteChange':
      case 'seconds_since_route_change':
        return ctx.secondsSinceRoute >= toInt(cond, 0);
      case 'afterPageViews':
      case 'after_page_views':
        return ctx.pageViews >= toInt(cond, 0);
      case 'afterRouteChanges':
      case 'after_route_changes':
        return ctx.routeChanges >= toInt(cond, 0);
      case 'afterSectionVisits':
      case 'after_section_visits':
        return ctx.sectionVisits >= toInt(cond, 0);
      case 'scrollPercent':
      case 'scroll_percent':
        return ctx.scrollPercent >= toInt(cond, 0);
      case 'returningVisitor':
      case 'returning_visitor':
        return !!cond === !!ctx.returningVisitor;
      case 'activeMinutes':
      case 'active_minutes':
        return ctx.activeMinutes >= toInt(cond, 0);
      case 'hours':
        if (!Array.isArray(cond) || !cond.length) return true;
        return cond.map(function (v) { return toInt(v, -1); }).includes(ctx.now.getHours());
      case 'weekdays':
        if (!Array.isArray(cond) || !cond.length) return true;
        return cond.map(function (v) { return toInt(v, -1); }).includes(ctx.now.getDay());
      default:
        return true;
    }
  }

  function conditionsMatch(popup, ctx) {
    const conditions = parseJsonMaybe(popup.conditions, {}) || {};
    const logic = String(popup.logic || 'AND').toUpperCase() === 'OR' ? 'OR' : 'AND';

    const checks = [];
    // Явные поля из требований.
    if (conditions.delaySeconds != null || conditions.delay_seconds != null) checks.push(['delaySeconds', conditions.delaySeconds ?? conditions.delay_seconds]);
    if (conditions.secondsSinceRouteChange != null || conditions.seconds_since_route_change != null) checks.push(['secondsSinceRouteChange', conditions.secondsSinceRouteChange ?? conditions.seconds_since_route_change]);
    if (conditions.afterPageViews != null || conditions.after_page_views != null) checks.push(['afterPageViews', conditions.afterPageViews ?? conditions.after_page_views]);
    if (conditions.afterRouteChanges != null || conditions.after_route_changes != null) checks.push(['afterRouteChanges', conditions.afterRouteChanges ?? conditions.after_route_changes]);
    if (conditions.afterSectionVisits != null || conditions.after_section_visits != null) checks.push(['afterSectionVisits', conditions.afterSectionVisits ?? conditions.after_section_visits]);
    if (conditions.scrollPercent != null || conditions.scroll_percent != null) checks.push(['scrollPercent', conditions.scrollPercent ?? conditions.scroll_percent]);
    if (conditions.returningVisitor != null || conditions.returning_visitor != null) checks.push(['returningVisitor', conditions.returningVisitor ?? conditions.returning_visitor]);
    if (conditions.activeMinutes != null || conditions.active_minutes != null) checks.push(['activeMinutes', conditions.activeMinutes ?? conditions.active_minutes]);
    if (Array.isArray(conditions.hours) && conditions.hours.length) checks.push(['hours', conditions.hours]);
    if (Array.isArray(conditions.weekdays) && conditions.weekdays.length) checks.push(['weekdays', conditions.weekdays]);

    // Если условий нет — показываем по базовой задержке/расписанию.
    if (!checks.length) {
      const delay = toInt(popup.delay_seconds ?? popup.delaySeconds, 0);
      return ctx.secondsSinceOpen >= delay;
    }

    const results = checks.map(function (pair) { return conditionResult(pair[0], pair[1], ctx); });
    return logic === 'OR' ? results.some(Boolean) : results.every(Boolean);
  }

  function frequencyAllows(popup, now) {
    const frequency = parseJsonMaybe(popup.frequency, {}) || {};
    const id = str(popup.id);
    if (!id) return false;

    const disable = !!(frequency.disableFrequency ?? frequency.disable_frequency);
    if (disable) return true;

    const session = readJson(window.sessionStorage, 'okiok_ad_popup_session', {});
    const store = readJson(window.localStorage, 'okiok_ad_popup_freq', {});
    const rec = store[id] && typeof store[id] === 'object' ? store[id] : {};

    const onceSession = !!(frequency.oncePerSession ?? frequency.once_per_session);
    if (onceSession && session[id]) return false;

    const oncePerHours = toInt(frequency.oncePerHours ?? frequency.once_per_hours, 0);
    if (oncePerHours > 0 && rec.lastShownAt && (now - toInt(rec.lastShownAt, 0)) < oncePerHours * 3600000) return false;

    const suppressHours = toInt(frequency.suppressAfterCloseHours ?? frequency.suppress_after_close_hours, 0);
    if (suppressHours > 0 && rec.lastClosedAt && (now - toInt(rec.lastClosedAt, 0)) < suppressHours * 3600000) return false;

    const maxPerWeek = toInt(frequency.maxPerWeek ?? frequency.max_per_week, 0);
    if (maxPerWeek > 0) {
      const wk = getWeekKey(new Date(now));
      const count = rec.weekKey === wk ? toInt(rec.weekCount, 0) : 0;
      if (count >= maxPerWeek) return false;
    }

    return true;
  }

  function markShown(popup, now) {
    const id = str(popup.id);
    const frequency = parseJsonMaybe(popup.frequency, {}) || {};
    if (frequency.oncePerSession ?? frequency.once_per_session) {
      const session = readJson(window.sessionStorage, 'okiok_ad_popup_session', {});
      session[id] = true;
      writeJson(window.sessionStorage, 'okiok_ad_popup_session', session);
    }
    const store = readJson(window.localStorage, 'okiok_ad_popup_freq', {});
    const rec = store[id] && typeof store[id] === 'object' ? store[id] : {};
    const wk = getWeekKey(new Date(now));
    rec.lastShownAt = now;
    rec.weekKey = wk;
    rec.weekCount = (rec.weekKey === wk ? toInt(rec.weekCount, 0) : 0) + 1;
    store[id] = rec;
    writeJson(window.localStorage, 'okiok_ad_popup_freq', store);
  }

  function markClosed(popup, now) {
    const id = str(popup.id);
    const store = readJson(window.localStorage, 'okiok_ad_popup_freq', {});
    const rec = store[id] && typeof store[id] === 'object' ? store[id] : {};
    rec.lastClosedAt = now;
    store[id] = rec;
    writeJson(window.localStorage, 'okiok_ad_popup_freq', store);
  }

  function AdPopupLayer() {
    const device = getDevice();
    const [popups, setPopups] = useState([]);
    const [queue, setQueue] = useState([]);
    const [active, setActive] = useState(null);
    const [tick, setTick] = useState(0);

    const mountedAt = useRef(Date.now());
    const routeChangedAt = useRef(Date.now());
    const activeSeconds = useRef(toInt(safeGet(window.sessionStorage, 'okiok_ad_active_seconds'), 0));
    const impressed = useRef(new Set());
    const scheduledClose = useRef(null);
    const nextAllowedAt = useRef(0);

    const [pageViews, setPageViews] = useState(0);
    const [routeChanges, setRouteChanges] = useState(0);
    const [sectionVisits, setSectionVisits] = useState(0);
    const [scrollPercent, setScrollPercent] = useState(0);
    const [returningVisitor, setReturningVisitor] = useState(false);

    useEffect(function () {
      const was = safeGet(window.localStorage, 'okiok_ad_visited') === '1';
      setReturningVisitor(was);
      safeSet(window.localStorage, 'okiok_ad_visited', '1');
      setPageViews(bumpCounter('okiok_ad_page_views'));
      const sections = readJson(window.sessionStorage, 'okiok_ad_sections', []);
      setSectionVisits(Array.isArray(sections) ? sections.length : 0);
    }, []);

    useEffect(function () {
      let alive = true;
      (async function () {
        try {
          const data = await api.get(withTargeting('/ads/popups?device=' + encodeURIComponent(device)));
          if (!alive) return;
          const list = asArray(data, ['popups']).filter(function (p) {
            return p && p.is_active !== false && inDateRange(p, new Date()) && deviceAllowed(p, device);
          });
          list.sort(function (a, b) { return toInt(b.priority, 0) - toInt(a.priority, 0); });
          setPopups(list);
        } catch (_) {
          if (alive) setPopups([]);
        }
      })();
      return function () { alive = false; };
    }, [device]);

    useEffect(function () {
      function onHash() {
        routeChangedAt.current = Date.now();
        setRouteChanges(bumpCounter('okiok_ad_route_changes'));
        const hash = window.location.hash.slice(1) || '/';
        const path = hash.split('?')[0] || '/';
        const section = (path.split('/').filter(Boolean)[0] || 'home');
        const sections = readJson(window.sessionStorage, 'okiok_ad_sections', []);
        const arr = Array.isArray(sections) ? sections : [];
        if (!arr.includes(section)) {
          arr.push(section);
          writeJson(window.sessionStorage, 'okiok_ad_sections', arr);
          setSectionVisits(arr.length);
        }
      }
      window.addEventListener('hashchange', onHash);
      return function () { window.removeEventListener('hashchange', onHash); };
    }, []);

    useEffect(function () {
      function onScroll() {
        const doc = document.documentElement;
        const max = Math.max(1, doc.scrollHeight - window.innerHeight);
        const pct = Math.min(100, Math.max(0, Math.round((window.scrollY / max) * 100)));
        setScrollPercent(pct);
      }
      onScroll();
      window.addEventListener('scroll', onScroll, { passive: true });
      return function () { window.removeEventListener('scroll', onScroll); };
    }, []);

    useEffect(function () {
      const t = window.setInterval(function () {
        if (document.visibilityState === 'visible') {
          activeSeconds.current += 1;
          safeSet(window.sessionStorage, 'okiok_ad_active_seconds', String(activeSeconds.current));
        }
        setTick(function (x) { return x + 1; });
      }, 1000);
      return function () { window.clearInterval(t); };
    }, []);

    useEffect(function () {
      if (active || !popups.length) return;
      const nowMs = Date.now();
      if (nowMs < nextAllowedAt.current) return;

      const ctx = {
        now: new Date(nowMs),
        secondsSinceOpen: (nowMs - mountedAt.current) / 1000,
        secondsSinceRoute: (nowMs - routeChangedAt.current) / 1000,
        pageViews: pageViews,
        routeChanges: routeChanges,
        sectionVisits: sectionVisits,
        scrollPercent: scrollPercent,
        returningVisitor: returningVisitor,
        activeMinutes: activeSeconds.current / 60,
      };

      for (const popup of popups) {
        const id = str(popup.id);
        if (!id) continue;
        if (queue.some(function (q) { return str(q.id) === id; })) continue;
        if (!frequencyAllows(popup, nowMs)) continue;
        if (!conditionsMatch(popup, ctx)) continue;
        // Показываем по одному с учётом приоритета.
        setQueue([popup]);
        break;
      }
    }, [tick, popups, active, queue, pageViews, routeChanges, sectionVisits, scrollPercent, returningVisitor]);

    useEffect(function () {
      if (active || !queue.length) return;
      const popup = queue[0];
      setQueue(function (q) { return q.slice(1); });
      setActive(popup);

      const id = str(popup.id);
      const nowMs = Date.now();
      markShown(popup, nowMs);
      if (!impressed.current.has(id)) {
        impressed.current.add(id);
        postEvent({ eventId: 'imp-popup-' + getSessionId() + '-' + id, type: 'impression', popupId: id, slotId: 'global.popup' });
      }

      const visibleSeconds = Math.max(1, toInt(popup.visible_seconds ?? popup.visibleSeconds, 8));
      scheduledClose.current = window.setTimeout(function () {
        setActive(null);
        nextAllowedAt.current = Date.now() + 1500;
      }, visibleSeconds * 1000);

      return function () {
        if (scheduledClose.current) {
          window.clearTimeout(scheduledClose.current);
          scheduledClose.current = null;
        }
      };
    }, [queue, active]);

    const close = useCallback(function (reason) {
      if (!active) return;
      const id = str(active.id);
      if (scheduledClose.current) {
        window.clearTimeout(scheduledClose.current);
        scheduledClose.current = null;
      }
      markClosed(active, Date.now());
      if (reason === 'user') {
        postEvent({ eventId: 'cls-popup-' + getSessionId() + '-' + id + '-' + Date.now(), type: 'close', popupId: id, slotId: 'global.popup' });
      }
      setActive(null);
      nextAllowedAt.current = Date.now() + 1500;
    }, [active]);

    if (!active) return null;

    const image = str(active.image_url || active.imageUrl);
    const title = str(active.title);
    const body = str(active.body || active.description);
    const cta = str(active.cta_text || active.ctaText);
    const target = pickTarget(active);

    function onCta() {
      postEvent({ eventId: 'clk-popup-' + getSessionId() + '-' + str(active.id) + '-' + Date.now(), type: 'click', popupId: str(active.id), slotId: 'global.popup' });
      close('cta');
      if (target) goTo(target);
    }

    return h('aside', { className: 'ad-popup', 'aria-label': 'Рекламное уведомление' },
      h('div', { className: 'ad-popup__card', role: 'dialog', 'aria-label': title || 'Реклама' },
        h('button', { type: 'button', className: 'ad-popup__close', 'aria-label': 'Закрыть', onClick: function () { close('user'); } }, '×'),
        image
          ? h('img', { className: 'ad-popup__image', src: image, alt: '', loading: 'lazy' })
          : h('span', { className: 'ad-popup__icon', 'aria-hidden': 'true' }, '★'),
        h('div', { className: 'ad-popup__body' },
          h('span', { className: 'ad-badge' }, 'Реклама'),
          title ? h('h3', { className: 'ad-popup__title' }, title) : null,
          body ? h('p', { className: 'ad-popup__text' }, body) : null,
          (cta || target) ? h('button', { type: 'button', className: 'btn btn-primary ad-popup__cta', onClick: onCta }, cta || 'Подробнее') : null
        )
      )
    );
  }

  // ---------------------------------------------------------------------------
  // Admin UI
  // ---------------------------------------------------------------------------

  function useAsync(asyncFn, deps) {
    const [state, setState] = useState({ loading: true, data: null, error: null });
    const load = useCallback(async function () {
      setState({ loading: true, data: null, error: null });
      try {
        const data = await asyncFn();
        setState({ loading: false, data: data, error: null });
      } catch (err) {
        setState({ loading: false, data: null, error: err });
      }
    }, deps || []);
    useEffect(function () { load(); }, [load]);
    return { state: state, reload: load };
  }

  function Field(props) {
    return h('label', { className: props.full ? 'full' : undefined },
      h('span', { style: { display: 'block', fontSize: 12, color: 'var(--muted)', marginBottom: 4 } }, props.label),
      props.children
    );
  }

  function Empty(text) {
    return h('div', { className: 'ad-admin__muted', style: { padding: '12px 0' } }, text || 'Нет данных');
  }

  function SectionTitle(text) {
    return h('h3', { style: { margin: '0 0 10px', fontSize: 16 } }, text);
  }

  function AdAdminOverview() {
    const { state, reload } = useAsync(function () { return api.get('/ads/admin/overview'); }, []);
    if (state.loading) return h('div', { className: 'ad-admin__muted' }, 'Загрузка обзора…');
    if (state.error) return h('div', null,
      h('div', { className: 'ad-admin__muted' }, state.error.message || 'Ошибка загрузки'),
      h('button', { type: 'button', className: 'btn btn-outline', onClick: reload }, 'Повторить')
    );
    const d = state.data || {};
    const cards = [
      ['Активные кампании', d.activeCampaigns ?? 0],
      ['Рекламные места', d.slotsCount ?? 0],
      ['Показы', d.impressions ?? 0],
      ['Переходы', d.clicks ?? 0],
      ['CTR', (d.ctr ?? 0) + '%'],
    ];
    return h('div', null,
      h('div', { className: 'ad-admin__grid' },
        cards.map(function (c) {
          return h('div', { key: c[0], className: 'ad-admin__card' },
            h('div', { className: 'ad-admin__muted' }, c[0]),
            h('div', { style: { fontSize: 24, fontWeight: 700, marginTop: 4 } }, String(c[1]))
          );
        })
      ),
      h('div', { style: { marginTop: 16, display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))' } },
        h('div', { className: 'ad-admin__card' },
          SectionTitle('Лучшие кампании'),
          (d.topCampaigns && d.topCampaigns.length) ? h('ul', { style: { margin: 0, paddingLeft: 18 } },
            d.topCampaigns.map(function (c) { return h('li', { key: c.id }, str(c.name) + ' — ' + toInt(c.click_count, 0) + ' кликов'); })
          ) : Empty('Пока нет данных')
        ),
        h('div', { className: 'ad-admin__card' },
          SectionTitle('Скоро завершатся'),
          (d.endingSoon && d.endingSoon.length) ? h('ul', { style: { margin: 0, paddingLeft: 18 } },
            d.endingSoon.map(function (c) { return h('li', { key: c.id }, str(c.name)); })
          ) : Empty('Нет кампаний с близким окончанием')
        ),
        h('div', { className: 'ad-admin__card' },
          SectionTitle('Отключённые площадки'),
          (d.disabledSlots && d.disabledSlots.length) ? h('ul', { style: { margin: 0, paddingLeft: 18 } },
            d.disabledSlots.map(function (s) { return h('li', { key: s.id }, str(s.name)); })
          ) : Empty('Все площадки активны')
        )
      )
    );
  }

  function AdAdminSlots() {
    const [slots, setSlots] = useState([]);
    const [loading, setLoading] = useState(true);
    async function load() {
      setLoading(true);
      try {
        const data = await api.get('/ads/admin/slots');
        setSlots(asArray(data, ['slots']));
      } catch (err) { ui.toast.error(err.message || 'Не удалось загрузить слоты'); }
      finally { setLoading(false); }
    }
    useEffect(function () { load(); }, []);
    async function toggle(slot) {
      try {
        await api.patch('/ads/admin/slots/' + encodeURIComponent(slot.id), { is_active: !slot.is_active });
        ui.toast.success(slot.is_active ? 'Площадка отключена' : 'Площадка включена');
        load();
      } catch (err) { ui.toast.error(err.message || 'Ошибка сохранения'); }
    }
    if (loading) return h('div', { className: 'ad-admin__muted' }, 'Загрузка…');
    if (!slots.length) return Empty('Слоты не найдены');
    return h('div', { className: 'ad-admin__table-wrap' },
      h('table', null,
        h('thead', null, h('tr', null,
          h('th', null, 'Название'), h('th', null, 'Расположение'), h('th', null, 'Формат'), h('th', null, 'Активных кампаний'), h('th', null, 'Статус'), h('th', null, 'Действие')
        )),
        h('tbody', null, slots.map(function (s) {
          return h('tr', { key: s.id },
            h('td', null, h('strong', null, str(s.name)), h('div', { className: 'ad-admin__muted' }, str(s.id))),
            h('td', null, str(s.location || '—')),
            h('td', null, str(s.format || '—')),
            h('td', null, String(toInt(s.active_campaigns, 0))),
            h('td', null, s.is_active ? 'Включён' : 'Выключен'),
            h('td', null, h('button', { type: 'button', className: 'btn btn-outline', onClick: function () { toggle(s); } }, s.is_active ? 'Выключить' : 'Включить'))
          );
        }))
      )
    );
  }

  function CampaignForm(props) {
    const { initial, slots, onSave, onCancel } = props;
    const [form, setForm] = useState(Object.assign({
      name: '', slot_id: (slots[0] && slots[0].id) || 'hero', type: 'banner', status: 'active',
      title: '', description: '', cta_text: '', target_url: '', image_url: '', mobile_image_url: '',
      starts_at: '', ends_at: '', priority: 0, sort_order: 0, is_active: true, auto_rotate: false,
      rotation_interval_ms: 5000, devices: ['desktop', 'tablet', 'mobile'],
    }, initial || {}));
    const [advanced, setAdvanced] = useState(false);
    const [busy, setBusy] = useState(false);

    function set(key, value) { setForm(function (f) { return Object.assign({}, f, { [key]: value }); }); }
    function toggleDevice(dev) {
      setForm(function (f) {
        const cur = Array.isArray(f.devices) ? f.devices.slice() : [];
        const idx = cur.indexOf(dev);
        if (idx >= 0) cur.splice(idx, 1); else cur.push(dev);
        return Object.assign({}, f, { devices: cur.length ? cur : [dev] });
      });
    }
    async function upload(file) {
      if (!file) return;
      try {
        const url = await api.uploadFile(file);
        set('image_url', url);
        ui.toast.success('Изображение загружено');
      } catch (err) { ui.toast.error(err.message || 'Ошибка загрузки'); }
    }
    async function submit(e) {
      e.preventDefault();
      if (!form.name.trim()) { ui.toast.error('Укажите название кампании'); return; }
      setBusy(true);
      try { await onSave(form); } finally { setBusy(false); }
    }

    return h('form', { className: 'ad-admin__form ok-panel', style: { padding: 14, marginBottom: 14 }, onSubmit: submit },
      h(Field, { label: 'Название *' }, h('input', { className: 'input', value: form.name, onChange: function (e) { set('name', e.target.value); } })),
      h(Field, { label: 'Где показывать' },
        h('select', { className: 'input', value: form.slot_id, onChange: function (e) { set('slot_id', e.target.value); } },
          slots.map(function (s) { return h('option', { key: s.id, value: s.id }, str(s.name)); })
        )
      ),
      h(Field, { label: 'Заголовок' }, h('input', { className: 'input', value: form.title || '', onChange: function (e) { set('title', e.target.value); } })),
      h(Field, { label: 'Описание', full: true }, h('textarea', { className: 'input', value: form.description || '', onChange: function (e) { set('description', e.target.value); } })),
      h(Field, { label: 'Кнопка' }, h('input', { className: 'input', value: form.cta_text || '', onChange: function (e) { set('cta_text', e.target.value); } })),
      h(Field, { label: 'Ссылка' }, h('input', { className: 'input', value: form.target_url || '', placeholder: '/search или https://…', onChange: function (e) { set('target_url', e.target.value); } })),
      h(Field, { label: 'Картинка (URL)' }, h('input', { className: 'input', value: form.image_url || '', onChange: function (e) { set('image_url', e.target.value); } })),
      h(Field, { label: 'Или загрузить файл' }, h('input', { type: 'file', accept: 'image/*', onChange: function (e) { upload(e.target.files && e.target.files[0]); } })),
      h('div', { className: 'full' },
        h('button', { type: 'button', className: 'btn btn-outline', onClick: function () { setAdvanced(!advanced); } },
          advanced ? 'Скрыть дополнительные настройки' : 'Дополнительные настройки'
        )
      ),
      advanced ? h('div', { className: 'full', style: { display: 'grid', gap: 10, borderTop: '1px solid var(--outline)', paddingTop: 12 } },
        h(Field, { label: 'Статус' },
          h('select', { className: 'input', value: form.status || 'active', onChange: function (e) { set('status', e.target.value); } },
            [['active', 'Активна'], ['draft', 'Черновик'], ['paused', 'Пауза'], ['archived', 'Архив']].map(function (p) { return h('option', { key: p[0], value: p[0] }, p[1]); })
          )
        ),
        h(Field, { label: 'Дата начала' }, h('input', { type: 'datetime-local', className: 'input', value: str(form.starts_at).slice(0, 16), onChange: function (e) { set('starts_at', e.target.value); } })),
        h(Field, { label: 'Дата окончания' }, h('input', { type: 'datetime-local', className: 'input', value: str(form.ends_at).slice(0, 16), onChange: function (e) { set('ends_at', e.target.value); } })),
        h(Field, { label: 'Приоритет' }, h('input', { type: 'number', className: 'input', value: form.priority ?? 0, onChange: function (e) { set('priority', toInt(e.target.value, 0)); } })),
        h(Field, { label: 'Интервал ротации (мс)' }, h('input', { type: 'number', className: 'input', value: form.rotation_interval_ms ?? 5000, onChange: function (e) { set('rotation_interval_ms', toInt(e.target.value, 5000)); } })),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' } },
          h('label', null, h('input', { type: 'checkbox', checked: !!form.is_active, onChange: function (e) { set('is_active', e.target.checked); } }), ' Активна'),
          h('label', null, h('input', { type: 'checkbox', checked: !!form.auto_rotate, onChange: function (e) { set('auto_rotate', e.target.checked); } }), ' Авто-ротация'),
          ['desktop', 'tablet', 'mobile'].map(function (d) {
            const checked = Array.isArray(form.devices) ? form.devices.includes(d) : true;
            return h('label', { key: d }, h('input', { type: 'checkbox', checked: checked, onChange: function () { toggleDevice(d); } }), ' ' + d);
          })
        )
      ) : null,
      h('div', { className: 'full ad-admin__row-actions' },
        h('button', { type: 'submit', className: 'btn btn-primary', disabled: busy }, busy ? 'Сохранение…' : 'Сохранить'),
        h('button', { type: 'button', className: 'btn btn-outline', onClick: onCancel }, 'Отмена')
      )
    );
  }

  function AdAdminCampaigns() {
    const [campaigns, setCampaigns] = useState([]);
    const [slots, setSlots] = useState([]);
    const [loading, setLoading] = useState(true);
    const [editing, setEditing] = useState(null);
    const [creating, setCreating] = useState(false);

    async function load() {
      setLoading(true);
      try {
        const [c, s] = await Promise.all([api.get('/ads/admin/campaigns'), api.get('/ads/admin/slots')]);
        setCampaigns(asArray(c, ['campaigns']));
        setSlots(asArray(s, ['slots']));
      } catch (err) { ui.toast.error(err.message || 'Ошибка загрузки кампаний'); }
      finally { setLoading(false); }
    }
    useEffect(function () { load(); }, []);

    async function save(form) {
      try {
        if (editing && editing.id) {
          await api.patch('/ads/admin/campaigns/' + encodeURIComponent(editing.id), form);
          ui.toast.success('Кампания обновлена');
        } else {
          await api.post('/ads/admin/campaigns', form);
          ui.toast.success('Кампания создана');
        }
        setEditing(null); setCreating(false);
        load();
      } catch (err) { ui.toast.error(err.message || 'Ошибка сохранения'); }
    }
    async function remove(campaign) {
      if (!window.confirm('Удалить кампанию «' + str(campaign.name) + '»?')) return;
      try {
        await api.del('/ads/admin/campaigns/' + encodeURIComponent(campaign.id));
        ui.toast.success('Кампания удалена');
        load();
      } catch (err) { ui.toast.error(err.message || 'Ошибка удаления'); }
    }

    if (loading) return h('div', { className: 'ad-admin__muted' }, 'Загрузка…');
    return h('div', null,
      h('div', { className: 'ad-admin__row-actions', style: { marginBottom: 12 } },
        h('button', { type: 'button', className: 'btn btn-primary', onClick: function () { setCreating(true); setEditing(null); } }, 'Создать кампанию'),
        h('button', { type: 'button', className: 'btn btn-outline', onClick: load }, 'Обновить')
      ),
      (creating || editing) ? h(CampaignForm, {
        initial: editing || undefined,
        slots: slots,
        onSave: save,
        onCancel: function () { setCreating(false); setEditing(null); }
      }) : null,
      !campaigns.length ? Empty('Кампаний пока нет') :
      h('div', { className: 'ad-admin__table-wrap' },
        h('table', null,
          h('thead', null, h('tr', null,
            h('th', null, 'Название'), h('th', null, 'Слот'), h('th', null, 'Статус'), h('th', null, 'Период'), h('th', null, 'Показы'), h('th', null, 'Клики'), h('th', null, 'Действия')
          )),
          h('tbody', null, campaigns.map(function (c) {
            return h('tr', { key: c.id },
              h('td', null, h('strong', null, str(c.name)), h('div', { className: 'ad-admin__muted' }, str(c.title || ''))),
              h('td', null, str(c.slot_name || c.slot_id)),
              h('td', null, (c.is_active ? 'Активна' : 'Выключена') + ' / ' + str(c.status || '')),
              h('td', null, [c.starts_at ? new Date(c.starts_at).toLocaleString() : '—', c.ends_at ? new Date(c.ends_at).toLocaleString() : '—'].join(' → ')),
              h('td', null, String(toInt(c.impression_count, 0))),
              h('td', null, String(toInt(c.click_count, 0))),
              h('td', null, h('div', { className: 'ad-admin__row-actions' },
                h('button', { type: 'button', className: 'btn btn-outline', onClick: function () { setEditing(c); setCreating(false); } }, 'Редактировать'),
                h('button', { type: 'button', className: 'btn btn-outline', onClick: function () { remove(c); } }, 'Удалить')
              ))
            );
          }))
        )
      )
    );
  }

  function PopupForm(props) {
    const { initial, onSave, onCancel } = props;
    const [form, setForm] = useState(Object.assign({
      name: '', title: '', body: '', image_url: '', cta_text: '', target_url: '',
      is_active: true, priority: 0, start_at: '', end_at: '', delay_seconds: 0,
      visible_seconds: 8, logic: 'AND',
      conditions: JSON.stringify({ delaySeconds: 5 }, null, 2),
      frequency: JSON.stringify({ oncePerSession: true }, null, 2),
      devices: ['desktop', 'tablet', 'mobile'],
    }, initial ? Object.assign({}, initial, {
      conditions: typeof initial.conditions === 'string' ? initial.conditions : JSON.stringify(initial.conditions || {}, null, 2),
      frequency: typeof initial.frequency === 'string' ? initial.frequency : JSON.stringify(initial.frequency || {}, null, 2),
    }) : {}));
    const [busy, setBusy] = useState(false);

    function set(key, value) { setForm(function (f) { return Object.assign({}, f, { [key]: value }); }); }
    function toggleDevice(dev) {
      setForm(function (f) {
        const cur = Array.isArray(f.devices) ? f.devices.slice() : [];
        const idx = cur.indexOf(dev);
        if (idx >= 0) cur.splice(idx, 1); else cur.push(dev);
        return Object.assign({}, f, { devices: cur.length ? cur : [dev] });
      });
    }
    async function upload(file) {
      if (!file) return;
      try { const url = await api.uploadFile(file); set('image_url', url); ui.toast.success('Изображение загружено'); }
      catch (err) { ui.toast.error(err.message || 'Ошибка загрузки'); }
    }
    async function submit(e) {
      e.preventDefault();
      if (!form.name.trim()) { ui.toast.error('Укажите название уведомления'); return; }
      setBusy(true);
      try {
        const payload = Object.assign({}, form, {
          conditions: parseJsonMaybe(form.conditions, {}),
          frequency: parseJsonMaybe(form.frequency, {}),
        });
        await onSave(payload);
      } finally { setBusy(false); }
    }

    return h('form', { className: 'ad-admin__form ok-panel', style: { padding: 14, marginBottom: 14 }, onSubmit: submit },
      h(Field, { label: 'Название *' }, h('input', { className: 'input', value: form.name, onChange: function (e) { set('name', e.target.value); } })),
      h(Field, { label: 'Заголовок' }, h('input', { className: 'input', value: form.title || '', onChange: function (e) { set('title', e.target.value); } })),
      h(Field, { label: 'Текст', full: true }, h('textarea', { className: 'input', value: form.body || '', onChange: function (e) { set('body', e.target.value); } })),
      h(Field, { label: 'Изображение / иконка (URL)' }, h('input', { className: 'input', value: form.image_url || '', onChange: function (e) { set('image_url', e.target.value); } })),
      h(Field, { label: 'Загрузить изображение' }, h('input', { type: 'file', accept: 'image/*', onChange: function (e) { upload(e.target.files && e.target.files[0]); } })),
      h(Field, { label: 'Текст кнопки' }, h('input', { className: 'input', value: form.cta_text || '', onChange: function (e) { set('cta_text', e.target.value); } })),
      h(Field, { label: 'Ссылка перехода' }, h('input', { className: 'input', value: form.target_url || '', onChange: function (e) { set('target_url', e.target.value); } })),
      h(Field, { label: 'Приоритет' }, h('input', { type: 'number', className: 'input', value: form.priority ?? 0, onChange: function (e) { set('priority', toInt(e.target.value, 0)); } })),
      h(Field, { label: 'Начало показа' }, h('input', { type: 'datetime-local', className: 'input', value: str(form.start_at).slice(0, 16), onChange: function (e) { set('start_at', e.target.value); } })),
      h(Field, { label: 'Окончание показа' }, h('input', { type: 'datetime-local', className: 'input', value: str(form.end_at).slice(0, 16), onChange: function (e) { set('end_at', e.target.value); } })),
      h(Field, { label: 'Задержка (сек.)' }, h('input', { type: 'number', className: 'input', value: form.delay_seconds ?? 0, onChange: function (e) { set('delay_seconds', toInt(e.target.value, 0)); } })),
      h(Field, { label: 'Длительность показа (сек.)' }, h('input', { type: 'number', className: 'input', value: form.visible_seconds ?? 8, onChange: function (e) { set('visible_seconds', toInt(e.target.value, 8)); } })),
      h(Field, { label: 'Логика условий' },
        h('select', { className: 'input', value: form.logic || 'AND', onChange: function (e) { set('logic', e.target.value); } },
          h('option', { value: 'AND' }, 'И (AND)'), h('option', { value: 'OR' }, 'ИЛИ (OR)')
        )
      ),
      h(Field, { label: 'Условия (JSON)', full: true }, h('textarea', { className: 'input', value: form.conditions || '{}', onChange: function (e) { set('conditions', e.target.value); } })),
      h(Field, { label: 'Частота (JSON)', full: true }, h('textarea', { className: 'input', value: form.frequency || '{}', onChange: function (e) { set('frequency', e.target.value); } })),
      h('div', { className: 'full ad-admin__muted' }, 'Примеры условий: {"delaySeconds":30} или {"afterRouteChanges":3,"scrollPercent":50}. Частота: {"oncePerSession":true}, {"oncePerHours":24}, {"suppressAfterCloseHours":24}, {"maxPerWeek":3}, {"disableFrequency":true}.'),
      h('div', { className: 'full', style: { display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' } },
        h('label', null, h('input', { type: 'checkbox', checked: !!form.is_active, onChange: function (e) { set('is_active', e.target.checked); } }), ' Активно'),
        ['desktop', 'tablet', 'mobile'].map(function (d) {
          const checked = Array.isArray(form.devices) ? form.devices.includes(d) : true;
          return h('label', { key: d }, h('input', { type: 'checkbox', checked: checked, onChange: function () { toggleDevice(d); } }), ' ' + d);
        })
      ),
      h('div', { className: 'full ad-admin__row-actions' },
        h('button', { type: 'submit', className: 'btn btn-primary', disabled: busy }, busy ? 'Сохранение…' : 'Сохранить'),
        h('button', { type: 'button', className: 'btn btn-outline', onClick: onCancel }, 'Отмена')
      )
    );
  }

  function AdAdminPopups() {
    const [items, setItems] = useState([]);
    const [loading, setLoading] = useState(true);
    const [editing, setEditing] = useState(null);
    const [creating, setCreating] = useState(false);

    async function load() {
      setLoading(true);
      try { const data = await api.get('/ads/admin/popups'); setItems(asArray(data, ['popups'])); }
      catch (err) { ui.toast.error(err.message || 'Ошибка загрузки уведомлений'); }
      finally { setLoading(false); }
    }
    useEffect(function () { load(); }, []);

    async function save(form) {
      try {
        if (editing && editing.id) { await api.patch('/ads/admin/popups/' + encodeURIComponent(editing.id), form); ui.toast.success('Уведомление обновлено'); }
        else { await api.post('/ads/admin/popups', form); ui.toast.success('Уведомление создано'); }
        setEditing(null); setCreating(false); load();
      } catch (err) { ui.toast.error(err.message || 'Ошибка сохранения'); }
    }
    async function remove(p) {
      if (!window.confirm('Удалить уведомление «' + str(p.name) + '»?')) return;
      try { await api.del('/ads/admin/popups/' + encodeURIComponent(p.id)); ui.toast.success('Удалено'); load(); }
      catch (err) { ui.toast.error(err.message || 'Ошибка удаления'); }
    }

    if (loading) return h('div', { className: 'ad-admin__muted' }, 'Загрузка…');
    return h('div', null,
      h('div', { className: 'ad-admin__row-actions', style: { marginBottom: 12 } },
        h('button', { type: 'button', className: 'btn btn-primary', onClick: function () { setCreating(true); setEditing(null); } }, 'Создать уведомление'),
        h('button', { type: 'button', className: 'btn btn-outline', onClick: load }, 'Обновить')
      ),
      (creating || editing) ? h(PopupForm, { initial: editing || undefined, onSave: save, onCancel: function () { setCreating(false); setEditing(null); } }) : null,
      !items.length ? Empty('Уведомлений пока нет') :
      h('div', { className: 'ad-admin__table-wrap' },
        h('table', null,
          h('thead', null, h('tr', null, h('th', null, 'Название'), h('th', null, 'Статус'), h('th', null, 'Приоритет'), h('th', null, 'Период'), h('th', null, 'Действия'))),
          h('tbody', null, items.map(function (p) {
            return h('tr', { key: p.id },
              h('td', null, h('strong', null, str(p.name)), h('div', { className: 'ad-admin__muted' }, str(p.title || ''))),
              h('td', null, p.is_active ? 'Активно' : 'Выключено'),
              h('td', null, String(toInt(p.priority, 0))),
              h('td', null, [p.start_at ? new Date(p.start_at).toLocaleString() : '—', p.end_at ? new Date(p.end_at).toLocaleString() : '—'].join(' → ')),
              h('td', null, h('div', { className: 'ad-admin__row-actions' },
                h('button', { type: 'button', className: 'btn btn-outline', onClick: function () { setEditing(p); setCreating(false); } }, 'Редактировать'),
                h('button', { type: 'button', className: 'btn btn-outline', onClick: function () { remove(p); } }, 'Удалить')
              ))
            );
          }))
        )
      )
    );
  }

  function AdAdminShops() {
    const [items, setItems] = useState([]);
    const [loading, setLoading] = useState(true);
    const [form, setForm] = useState({ companyId: '', badgeText: 'Продвигаемый магазин', priority: 0, startsAt: '', endsAt: '' });

    async function load() {
      setLoading(true);
      try { const data = await api.get('/ads/admin/shops'); setItems(asArray(data, ['promotions', 'shops'])); }
      catch (err) { ui.toast.error(err.message || 'Ошибка загрузки продвижений'); }
      finally { setLoading(false); }
    }
    useEffect(function () { load(); }, []);

    async function add(e) {
      e.preventDefault();
      if (!form.companyId.trim()) { ui.toast.error('Укажите ID компании'); return; }
      try {
        await api.post('/ads/admin/shops', {
          companyId: form.companyId.trim(),
          badgeText: form.badgeText,
          priority: toInt(form.priority, 0),
          startsAt: form.startsAt || null,
          endsAt: form.endsAt || null,
        });
        ui.toast.success('Продвижение сохранено');
        setForm({ companyId: '', badgeText: 'Продвигаемый магазин', priority: 0, startsAt: '', endsAt: '' });
        load();
      } catch (err) { ui.toast.error(err.message || 'Ошибка сохранения'); }
    }
    async function remove(item) {
      if (!window.confirm('Удалить продвижение магазина?')) return;
      try { await api.del('/ads/admin/shops/' + encodeURIComponent(item.id)); ui.toast.success('Удалено'); load(); }
      catch (err) { ui.toast.error(err.message || 'Ошибка удаления'); }
    }

    return h('div', null,
      h('form', { className: 'ad-admin__form ok-panel', style: { padding: 14, marginBottom: 14 }, onSubmit: add },
        h(Field, { label: 'ID компании (UUID) *' }, h('input', { className: 'input', value: form.companyId, onChange: function (e) { setForm(Object.assign({}, form, { companyId: e.target.value })); } })),
        h(Field, { label: 'Текст метки' }, h('input', { className: 'input', value: form.badgeText, onChange: function (e) { setForm(Object.assign({}, form, { badgeText: e.target.value })); } })),
        h(Field, { label: 'Приоритет' }, h('input', { type: 'number', className: 'input', value: form.priority, onChange: function (e) { setForm(Object.assign({}, form, { priority: toInt(e.target.value, 0) })); } })),
        h(Field, { label: 'Начало' }, h('input', { type: 'datetime-local', className: 'input', value: form.startsAt, onChange: function (e) { setForm(Object.assign({}, form, { startsAt: e.target.value })); } })),
        h(Field, { label: 'Окончание' }, h('input', { type: 'datetime-local', className: 'input', value: form.endsAt, onChange: function (e) { setForm(Object.assign({}, form, { endsAt: e.target.value })); } })),
        h('div', { className: 'full ad-admin__row-actions' }, h('button', { type: 'submit', className: 'btn btn-primary' }, 'Добавить / обновить'))
      ),
      loading ? h('div', { className: 'ad-admin__muted' }, 'Загрузка…') :
      !items.length ? Empty('Продвигаемых магазинов нет') :
      h('div', { className: 'ad-admin__table-wrap' },
        h('table', null,
          h('thead', null, h('tr', null, h('th', null, 'Компания'), h('th', null, 'Метка'), h('th', null, 'Приоритет'), h('th', null, 'Период'), h('th', null, 'Действия'))),
          h('tbody', null, items.map(function (p) {
            return h('tr', { key: p.id },
              h('td', null, h('strong', null, str(p.company_name || p.company_id)), h('div', { className: 'ad-admin__muted' }, str(p.company_id))),
              h('td', null, str(p.badge_text)),
              h('td', null, String(toInt(p.priority, 0))),
              h('td', null, [p.starts_at ? new Date(p.starts_at).toLocaleString() : '—', p.ends_at ? new Date(p.ends_at).toLocaleString() : '—'].join(' → ')),
              h('td', null, h('button', { type: 'button', className: 'btn btn-outline', onClick: function () { remove(p); } }, 'Удалить'))
            );
          }))
        )
      )
    );
  }

  function AdAdminStats() {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(false);
    const [filters, setFilters] = useState({ from: '', to: '', slotId: '', campaignId: '' });

    async function load() {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (filters.from) params.set('from', filters.from);
        if (filters.to) params.set('to', filters.to);
        if (filters.slotId) params.set('slotId', filters.slotId);
        if (filters.campaignId) params.set('campaignId', filters.campaignId);
        const qs = params.toString();
        const res = await api.get('/ads/admin/stats' + (qs ? '?' + qs : ''));
        setData(res);
      } catch (err) { ui.toast.error(err.message || 'Ошибка загрузки статистики'); }
      finally { setLoading(false); }
    }
    useEffect(function () { load(); }, []);

    const totals = (data && data.totals) || { impressions: 0, clicks: 0, ctr: 0 };
    return h('div', null,
      h('div', { className: 'ad-admin__form ok-panel', style: { padding: 14, marginBottom: 14 } },
        h(Field, { label: 'С даты' }, h('input', { type: 'datetime-local', className: 'input', value: filters.from, onChange: function (e) { setFilters(Object.assign({}, filters, { from: e.target.value })); } })),
        h(Field, { label: 'По дату' }, h('input', { type: 'datetime-local', className: 'input', value: filters.to, onChange: function (e) { setFilters(Object.assign({}, filters, { to: e.target.value })); } })),
        h(Field, { label: 'Слот' }, h('input', { className: 'input', value: filters.slotId, placeholder: 'hero, ...', onChange: function (e) { setFilters(Object.assign({}, filters, { slotId: e.target.value })); } })),
        h(Field, { label: 'Кампания (UUID)' }, h('input', { className: 'input', value: filters.campaignId, onChange: function (e) { setFilters(Object.assign({}, filters, { campaignId: e.target.value })); } })),
        h('div', { className: 'full ad-admin__row-actions' }, h('button', { type: 'button', className: 'btn btn-primary', onClick: load, disabled: loading }, loading ? 'Загрузка…' : 'Показать'))
      ),
      h('div', { className: 'ad-admin__grid', style: { marginBottom: 14 } },
        [['Показы', totals.impressions], ['Клики', totals.clicks], ['CTR', (totals.ctr || 0) + '%']].map(function (c) {
          return h('div', { key: c[0], className: 'ad-admin__card' }, h('div', { className: 'ad-admin__muted' }, c[0]), h('div', { style: { fontSize: 22, fontWeight: 700 } }, String(c[1])));
        })
      ),
      h('div', { style: { display: 'grid', gap: 16 } },
        h('div', { className: 'ad-admin__card' }, SectionTitle('По кампаниям'),
          (data && data.byCampaign && data.byCampaign.length) ? h('div', { className: 'ad-admin__table-wrap' }, h('table', null,
            h('thead', null, h('tr', null, h('th', null, 'Кампания'), h('th', null, 'Слот'), h('th', null, 'Показы'), h('th', null, 'Клики'), h('th', null, 'CTR'))),
            h('tbody', null, data.byCampaign.map(function (r, i) {
              return h('tr', { key: r.id || i }, h('td', null, str(r.name || r.id || '—')), h('td', null, str(r.slot_id || '—')), h('td', null, String(r.impressions || 0)), h('td', null, String(r.clicks || 0)), h('td', null, (r.ctr || 0) + '%'));
            }))
          )) : Empty('Нет данных')
        ),
        h('div', { className: 'ad-admin__card' }, SectionTitle('По устройствам'),
          (data && data.byDevice && data.byDevice.length) ? h('div', { className: 'ad-admin__table-wrap' }, h('table', null,
            h('thead', null, h('tr', null, h('th', null, 'Устройство'), h('th', null, 'Показы'), h('th', null, 'Клики'))),
            h('tbody', null, data.byDevice.map(function (r, i) {
              return h('tr', { key: i }, h('td', null, str(r.device_type || '—')), h('td', null, String(r.impressions || 0)), h('td', null, String(r.clicks || 0)));
            }))
          )) : Empty('Нет данных')
        ),
        h('div', { className: 'ad-admin__card' }, SectionTitle('По площадкам'),
          (data && data.bySlot && data.bySlot.length) ? h('div', { className: 'ad-admin__table-wrap' }, h('table', null,
            h('thead', null, h('tr', null, h('th', null, 'Слот'), h('th', null, 'Показы'), h('th', null, 'Клики'))),
            h('tbody', null, data.bySlot.map(function (r, i) {
              return h('tr', { key: i }, h('td', null, str(r.slot_id || '—')), h('td', null, String(r.impressions || 0)), h('td', null, String(r.clicks || 0)));
            }))
          )) : Empty('Нет данных')
        )
      )
    );
  }

  function AdAdminPage() {
    const [overview, setOverview] = useState(null);
    const [campaigns, setCampaigns] = useState([]);
    const [slots, setSlots] = useState([]);
    const [loading, setLoading] = useState(true);
    const [creating, setCreating] = useState(false);
    const [editing, setEditing] = useState(null);
    const [busy, setBusy] = useState(false);

    async function load() {
      setLoading(true);
      try {
        const [o, c, s] = await Promise.all([
          api.get('/ads/admin/overview'),
          api.get('/ads/admin/campaigns'),
          api.get('/ads/admin/slots'),
        ]);
        setOverview(o);
        setCampaigns(asArray(c, ['campaigns']));
        setSlots(asArray(s, ['slots']));
      } catch (err) { ui.toast.error(err.message || 'Ошибка загрузки рекламы'); }
      finally { setLoading(false); }
    }
    useEffect(function () { load(); }, []);

    async function seed() {
      setBusy(true);
      try {
        const res = await api.post('/ads/admin/demo/seed', {});
        ui.toast.success('Демо-реклама добавлена во все места');
        await load();
        return res;
      } catch (err) { ui.toast.error(err.message || 'Не удалось добавить демо-рекламу'); }
      finally { setBusy(false); }
    }

    async function clearDemo() {
      if (!window.confirm('Удалить всю демо-рекламу? Ваши кампании не пострадают.')) return;
      setBusy(true);
      try {
        await api.del('/ads/admin/demo/seed');
        ui.toast.success('Демо-реклама удалена');
        await load();
      } catch (err) { ui.toast.error(err.message || 'Не удалось удалить демо-рекламу'); }
      finally { setBusy(false); }
    }

    async function save(form) {
      try {
        if (editing && editing.id) {
          await api.patch('/ads/admin/campaigns/' + encodeURIComponent(editing.id), form);
          ui.toast.success('Кампания обновлена');
        } else {
          await api.post('/ads/admin/campaigns', form);
          ui.toast.success('Кампания создана');
        }
        setEditing(null); setCreating(false);
        await load();
      } catch (err) { ui.toast.error(err.message || 'Ошибка сохранения'); }
    }

    async function toggle(c) {
      try {
        await api.patch('/ads/admin/campaigns/' + encodeURIComponent(c.id), { is_active: !c.is_active });
        await load();
      } catch (err) { ui.toast.error(err.message || 'Не удалось изменить кампанию'); }
    }

    async function remove(c) {
      if (!window.confirm('Удалить кампанию «' + str(c.name) + '»?')) return;
      try {
        await api.del('/ads/admin/campaigns/' + encodeURIComponent(c.id));
        ui.toast.success('Кампания удалена');
        await load();
      } catch (err) { ui.toast.error(err.message || 'Ошибка удаления'); }
    }

    const stats = [
      ['Активных кампаний', overview && overview.activeCampaigns],
      ['Показов', overview && overview.impressions],
      ['Кликов', overview && overview.clicks],
      ['CTR', overview ? overview.ctr + '%' : null],
    ];
    const card = { flex: '1 1 150px', padding: '12px 14px', borderRadius: 14, border: '1px solid var(--outline)', background: 'var(--low, transparent)' };

    return h('div', { className: 'ad-admin' },
      h('section', { className: 'ok-panel', style: { padding: 16 } },
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 14 } },
          h('div', { style: { flex: '1 1 260px' } },
            h('h2', { style: { margin: 0, fontSize: 18 } }, 'Реклама'),
            h('p', { className: 'ad-admin__muted', style: { margin: '4px 0 0' } },
              'Одно место для кампаний и демо-наполнения. Всё лишнее спрятано ниже.'
            )
          ),
          h('button', { type: 'button', className: 'btn btn-primary', disabled: busy, onClick: seed }, 'Заполнить демо-рекламой'),
          h('button', { type: 'button', className: 'btn btn-outline', disabled: busy, onClick: clearDemo }, 'Убрать демо'),
          h('button', { type: 'button', className: 'btn btn-outline', onClick: load }, 'Обновить')
        ),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 10 } },
          stats.map(function (s) {
            return h('div', { key: s[0], style: card },
              h('div', { className: 'ad-admin__muted', style: { fontSize: 12 } }, s[0]),
              h('div', { style: { fontSize: 20, fontWeight: 700, marginTop: 4 } }, loading ? '…' : String(s[1] ?? 0))
            );
          })
        )
      ),

      h('section', { className: 'ok-panel', style: { padding: 16 } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' } },
          h('h3', { style: { margin: 0, fontSize: 16 } }, 'Кампании'),
          h('button', {
            type: 'button', className: 'btn btn-outline', style: { marginLeft: 'auto' },
            onClick: function () { setCreating(!creating); setEditing(null); }
          }, creating ? 'Закрыть форму' : 'Добавить кампанию')
        ),
        (creating || editing) ? h(CampaignForm, {
          initial: editing || undefined, slots: slots, onSave: save,
          onCancel: function () { setCreating(false); setEditing(null); }
        }) : null,
        !campaigns.length ? Empty('Кампаний пока нет. Нажмите «Заполнить демо-рекламой».') :
        h('div', { style: { display: 'grid', gap: 8 } },
          campaigns.map(function (c) {
            return h('div', {
              key: c.id,
              style: { display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', padding: '10px 12px', border: '1px solid var(--outline)', borderRadius: 12 }
            },
              h('div', { style: { flex: '1 1 240px', minWidth: 0 } },
                h('strong', null, str(c.name)),
                h('div', { className: 'ad-admin__muted', style: { fontSize: 12, marginTop: 2 } },
                  str(c.slot_name || c.slot_id) + ' · ' +
                  (c.is_active && c.status === 'active' ? 'включена' : 'выключена') +
                  ' · ' + toInt(c.impression_count, 0) + ' показов / ' + toInt(c.click_count, 0) + ' кликов'
                )
              ),
              h('button', { type: 'button', className: 'btn btn-outline', onClick: function () { toggle(c); } },
                c.is_active ? 'Выключить' : 'Включить'
              ),
              h('button', {
                type: 'button', className: 'btn btn-outline',
                onClick: function () { setEditing(c); setCreating(false); }
              }, 'Изменить'),
              h('button', { type: 'button', className: 'btn btn-outline', onClick: function () { remove(c); } }, 'Удалить')
            );
          })
        )
      ),

      h('details', { className: 'ok-panel', style: { padding: 16 } },
        h('summary', { style: { cursor: 'pointer', fontWeight: 650 } }, 'Рекламные места и уведомления'),
        h('div', { style: { marginTop: 14 } }, h(AdAdminSlots)),
        h('div', { style: { marginTop: 14 } }, h(AdAdminPopups))
      ),
      h('details', { className: 'ok-panel', style: { padding: 16 } },
        h('summary', { style: { cursor: 'pointer', fontWeight: 650 } }, 'Магазины и статистика'),
        h('div', { style: { marginTop: 14 } }, h(AdAdminShops)),
        h('div', { style: { marginTop: 14 } }, h(AdAdminStats))
      )
    );
  }

  // ---------------------------------------------------------------------------
  // Registration
  // ---------------------------------------------------------------------------

  OkiOk.registerModule({
    id: 'ads',
    name: 'Реклама',
    version: '1.0.0',
    slots: {
      'home.hero': AdHeroCarousel,
      'home.afterCategories': AdHorizontalStrip,
      'category_page': function (p) { return h(AdBannerBlock, Object.assign({}, p, { slotId: 'category_page' })); },
      'listing_page': function (p) { return h(AdBannerBlock, Object.assign({}, p, { slotId: 'listing_page' })); },
      'search_results': function (p) { return h(AdBannerBlock, Object.assign({}, p, { slotId: 'search_results' })); },
      'shop.card.badge': ShopPromoBadge,
      'global.popup': AdPopupLayer,
    },
    transforms: {
      'shops.feed': promotedFeedTransform,
    },
    adminPages: [
      { id: 'ad-campaigns', label: 'Реклама', icon: 'Megaphone', component: AdAdminPage }
    ],
    onReady: function () {
      refreshPromoted();
    },
    onRoute: function () {
      // Обновляем промо-магазины при навигации (дёшево, сервер отдаёт кэшируемый список).
      refreshPromoted();
    },
  });
})();
