/**
 * Дизайн-система витрины: брейкпоинты, сетки, размеры, бейджи.
 *
 * Сетки карточек объявлений (как на Avito/OLX):
 *  - Mobile (<640px):  2 колонки, гуттер 8px
 *  - Tablet (640-1024): 3-4 колонки, гуттер 12px
 *  - Desktop (>1024px): 4-6 колонок, гуттер 16px
 */

/** Tailwind-брейкпоинты проекта (sm=640px, md=768px, lg=1024px, xl=1280px). */
export const BREAKPOINTS = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
} as const;

/** Количество колонок карточек объявлений по диапазонам ширины экрана. */
export const GRID_COLS = {
  mobile: 2,
  tablet: 3,
  desktop: 4,
  desktopXl: 6,
} as const;

/**
 * CSS-классы сеток объявлений.
 * Мобильный приоритет: 2 колонки сразу, без «1 колонки на узких телефонах» —
 * карточки должны идти по 2 в ряд для удобства большого списка.
 */
export const GRID_CLASSES = {
  /** Карточки объявлений: 2 на мобильных → 3 (таблет) → 4 (десктоп) → 5 (xl). */
  listings: 'grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-3 lg:grid-cols-4 lg:gap-4 xl:grid-cols-5 xl:gap-4',
  /** Компактные карточки (похожие, мини-карточки): 2 → 3 → 4. */
  compact: 'grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4 lg:gap-4',
  /** Категории: 3 колонки на мобильных → 6 на десктопе. */
  categories: 'grid grid-cols-3 gap-2 sm:gap-3 md:grid-cols-6',
  /** Аукционы: 1-2 на мобильных → 3-4 на десктопе. */
  auctions: 'grid grid-cols-1 gap-3 min-[390px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 lg:gap-4',
  /** Платные услуги: 2 на мобильных → 4 на десктопе. */
  services: 'grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4 lg:gap-4',
  /** Детали: похожие объявления — 2 на мобильных → 4 на десктопе. */
  similar: 'grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4 lg:gap-4',
} as const;

/** Соотношения сторон изображений карточек. */
export const IMAGE_RATIOS = {
  /** Фото объявления в карточке: 4:3 — как на Avito/OLX. */
  card: 'aspect-[4/3]',
  /** Фото в деталке: почти на всю ширину. */
  detail: 'aspect-[4/3] sm:aspect-[16/10]',
  /** Иконки категорий. */
  category: 'aspect-square',
} as const;

/** Минимальная высота тач-целей (рекомендация 48px для пальцев). */
export const TOUCH_TARGET = {
  min: 48,
  /** CSS-класс базовой кнопки фильтра/действия. */
  className: 'min-h-12',
} as const;

/** Максимальное количество строк заголовка в карточке. */
export const TEXT_LIMITS = {
  titleLines: 2,
  descriptionLines: 3,
} as const;

/**
 * Типы бейджей объявления и их стили.
 * Доступные бейджи (палитра зафиксирована как на Avito):
 *  - СРОЧНО — красный
 *  - НОВОЕ — зелёный
 *  - ТОРГ — синий
 *  - VIP — градиент бренда
 *  - АУКЦИОН — фиолетовый
 */
export type BadgeKind = 'urgent' | 'new' | 'trade' | 'vip' | 'auction' | 'highlighted';

export interface BadgeStyle {
  kind: BadgeKind;
  label: string;
  className: string;
}

export const BADGE_STYLES: Record<BadgeKind, BadgeStyle> = {
  urgent: {
    kind: 'urgent',
    label: 'СРОЧНО',
    className: 'bg-red-500/95 text-white',
  },
  new: {
    kind: 'new',
    label: 'НОВОЕ',
    className: 'bg-emerald-500/95 text-white',
  },
  trade: {
    kind: 'trade',
    label: 'ТОРГ',
    className: 'bg-blue-500/95 text-white',
  },
  vip: {
    kind: 'vip',
    label: 'VIP',
    className: 'bg-gradient-to-r from-gold-500 to-coral-400 text-white',
  },
  auction: {
    kind: 'auction',
    label: 'АУКЦИОН',
    className: 'bg-fuchsia-600/95 text-white',
  },
  highlighted: {
    kind: 'highlighted',
    label: 'ВЫДЕЛЕНО',
    className: 'bg-amber-500/95 text-ink-950',
  },
};

/** Сколько дней объявление считается «новым» (для бейджа НОВОЕ). */
export const NEW_LISTING_DAYS = 3;

/**
 * Разделы платных услуг на главной.
 * Код услуги должен совпадать с slug в таблице promotions, если такая есть;
 * иначе используется запасная карточка с этими параметрами.
 */
export interface PaidServiceCard {
  code: string;
  name: string;
  description: string;
  priceText: string;
  icon: string;
  /** Tailwind-градиент иконки. */
  gradient: string;
}

export const PAID_SERVICE_CARDS: PaidServiceCard[] = [
  {
    code: 'boost',
    name: 'Поднять объявление',
    description: 'Объявление окажется в начале списка в своей категории',
    priceText: 'от 99 ₽',
    icon: 'ArrowUp',
    gradient: 'from-blue-500 to-blue-700',
  },
  {
    code: 'vip',
    name: 'VIP-объявление',
    description: 'Специальное выделение в выдаче и на главной странице',
    priceText: 'от 299 ₽',
    icon: 'Star',
    gradient: 'from-emerald-500 to-emerald-700',
  },
  {
    code: 'color',
    name: 'Выделить цветом',
    description: 'Цветной фон карточки — привлекает больше внимания',
    priceText: 'от 149 ₽',
    icon: 'Palette',
    gradient: 'from-amber-500 to-amber-700',
  },
  {
    code: 'auto_renew',
    name: 'Автопродление',
    description: 'Объявление автоматически продлевается до продажи',
    priceText: 'от 199 ₽/мес',
    icon: 'Repeat',
    gradient: 'from-violet-500 to-fuchsia-600',
  },
];

/** Скелетоны: сколько карточек показывать при загрузке каждой секции. */
export const SKELETON_COUNTS = {
  listings: 8,
  categories: 6,
  auctions: 4,
  services: 4,
} as const;
