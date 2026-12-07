import type { LegacyAny, LegacyAnyRecord } from '@/lib/legacyTypes';
import { useEffect } from 'react';

/** Для SSR/тестов оставляем исторический fallback; в браузере — текущий origin. */
const SITE_URL_FALLBACK = 'https://okiok.ru';

function getSiteUrl(): string {
  return typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : SITE_URL_FALLBACK;
}

interface SEOOptions {
  title?: string;
  description?: string;
  image?: string;
  url?: string;
  type?: string;
  structuredData?: LegacyAnyRecord;
  noindex?: boolean;
}

/**
 * SEO-менеджер для hash-роутера. Все созданные теги удаляются при размонтировании,
 * а изменённые — восстанавливаются: иначе title/meta/robots «залипают» от
 * предыдущей страницы (stale title) и noindex утекает на публичные маршруты.
 */
export function useSEO(opts: SEOOptions) {
  const structuredKey = opts.structuredData ? JSON.stringify(opts.structuredData) : '';

  useEffect(() => {
    const createdElements: Element[] = [];
    const previousAttributes: Array<{ el: Element; attr: string; value: string | null }> = [];
    const previousTitle = document.title;

    function remember(el: Element, attr: string) {
      previousAttributes.push({ el, attr, value: el.getAttribute(attr) });
    }

    function setMeta(attr: string, key: string, content: string) {
      const selector = `meta[${attr}="${key}"]`;
      let el = document.querySelector(selector) as HTMLMetaElement | null;
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(attr, key);
        document.head.appendChild(el);
        createdElements.push(el);
      } else {
        remember(el, 'content');
      }
      el.setAttribute('content', content);
    }

    function removeMeta(attr: string, key: string) {
      const el = document.querySelector(`meta[${attr}="${key}"]`);
      if (!el) return;
      if (createdElements.includes(el)) {
        el.remove();
        createdElements.splice(createdElements.indexOf(el), 1);
      } else {
        const stored = previousAttributes.find((entry) => entry.el === el && entry.attr === 'content');
        if (stored?.value != null) el.setAttribute('content', stored.value);
        else el.remove();
      }
    }

    function setLink(rel: string, href: string) {
      let el = document.querySelector(`link[rel="${rel}"]`) as HTMLLinkElement | null;
      if (!el) {
        el = document.createElement('link');
        el.setAttribute('rel', rel);
        document.head.appendChild(el);
        createdElements.push(el);
      } else {
        remember(el, 'href');
      }
      el.setAttribute('href', href);
    }

    if (opts.title) document.title = opts.title;
    if (opts.description) setMeta('name', 'description', opts.description);

    if (opts.noindex) setMeta('name', 'robots', 'noindex, nofollow');
    else removeMeta('name', 'robots');

    // Маршрутизация на History API: canonical строим из pathname + query.
    // Старые hash-ссылки (#/...) поддерживаем как fallback.
    const siteUrl = getSiteUrl();
    const legacyHash = window.location.hash.startsWith('#/') ? window.location.hash.slice(1) : '';
    const currentPath = legacyHash || `${window.location.pathname}${window.location.search}`;
    const url = opts.url ? `${siteUrl}${opts.url}` : `${siteUrl}${currentPath || '/'}`;
    setLink('canonical', url);
    setMeta('property', 'og:url', url);
    setMeta('property', 'og:type', opts.type || 'website');

    if (opts.title) {
      setMeta('property', 'og:title', opts.title);
      setMeta('name', 'twitter:title', opts.title);
    }
    if (opts.description) {
      setMeta('property', 'og:description', opts.description);
      setMeta('name', 'twitter:description', opts.description);
    }
    if (opts.image) {
      const img = opts.image.startsWith('http') ? opts.image : `${siteUrl}${opts.image}`;
      setMeta('property', 'og:image', img);
      setMeta('name', 'twitter:image', img);
    }

    if (structuredKey) {
      const script = document.createElement('script');
      script.type = 'application/ld+json';
      script.textContent = structuredKey;
      document.head.appendChild(script);
      createdElements.push(script);
    }

    return () => {
      createdElements.forEach((el) => el.remove());
      previousAttributes.forEach(({ el, attr, value }) => {
        if (value == null) el.removeAttribute(attr);
        else el.setAttribute(attr, value);
      });
      document.title = previousTitle;
    };
    // structuredKey — сериализованное представление structuredData: мемоизирует
    // эффект, когда объект пересоздаётся при каждом рендере (например, schema
    // объявления).
  }, [opts.title, opts.description, opts.image, opts.url, opts.type, opts.noindex, structuredKey]);
}

export function buildProductSchema(listing: LegacyAny, settings: LegacyAny) {
  const img = listing.images?.[0];
  const siteUrl = getSiteUrl();
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: listing.title,
    description: listing.description?.slice(0, 500),
    image: img ? (img.startsWith('http') ? img : `${siteUrl}${img}`) : undefined,
    url: `${siteUrl}/product/${listing.slug}`,
    offers: {
      '@type': 'Offer',
      price: listing.price,
      priceCurrency: listing.currency || 'RUB',
      availability: listing.status === 'active' || listing.status === 'boosted'
        ? 'https://schema.org/InStock'
        : 'https://schema.org/OutOfStock',
      url: `${siteUrl}/product/${listing.slug}`,
    },
    seller: {
      '@type': 'Organization',
      name: listing.companies?.name || listing.profiles?.name || settings?.site_name,
    },
  };
}

export function buildBreadcrumbSchema(items: { name: string; url: string }[]) {
  const siteUrl = getSiteUrl();
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: `${siteUrl}${item.url}`,
    })),
  };
}

export function buildOrganizationSchema(settings: LegacyAny) {
  const siteUrl = getSiteUrl();
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: settings?.site_name || 'OkiOk',
    url: siteUrl,
    logo: `${siteUrl}/pwa-512x512.png`,
  };
}
