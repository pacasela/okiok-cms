export function slugify(text: string): string {
  const ru: Record<string, string> = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e',
    ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
    н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u',
    ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch',
    ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  };
  return text
    .toLowerCase()
    .split('')
    .map((c) => ru[c] ?? c)
    .join('')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 80);
}

/** Безопасное чтение сообщения из unknown-ошибки (catch-переменные в TS — unknown). */
export function getErrorMessage(err: unknown, fallback = 'Ошибка'): string {
  if (err instanceof Error) return err.message || fallback;
  if (err && typeof err === 'object' && 'message' in err) {
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string' && message) return message;
  }
  return fallback;
}

export function formatPrice(price: number | string | null | undefined, currency: string = 'RUB'): string {
  const symbols: Record<string, string> = { RUB: '₽', USD: '$', EUR: '€' };
  // API может вернуть цену строкой/null/NaN — Intl.NumberFormat в таком
  // случае выдаёт "NaN", который уходил прямо в карточки и админку.
  const numeric = typeof price === 'number' ? price : Number(price);
  const safe = Number.isFinite(numeric) ? numeric : 0;
  const formatted = new Intl.NumberFormat('ru-RU').format(safe);
  return `${formatted} ${symbols[currency] ?? currency}`;
}

/** Компактные счётчики для ленты: 1200 → 1,2 тыс., 3400000 → 3,4 млн. */
export function formatCount(n: number | undefined | null): string {
  const value = Number(n ?? 0);
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value < 1000) return String(value);
  if (value < 1_000_000) {
    const k = value / 1000;
    return `${k < 10 ? k.toFixed(1).replace('.', ',') : Math.round(k)} тыс.`;
  }
  const m = value / 1_000_000;
  return `${m < 10 ? m.toFixed(1).replace('.', ',') : Math.round(m)} млн`;
}

export function formatDate(date: string): string {
  const d = new Date(date);
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (minutes < 1) return 'только что';
  if (minutes < 60) return `${minutes} мин назад`;
  if (hours < 24) return `${hours} ч назад`;
  if (days < 7) return `${days} дн назад`;
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}

/** Абсолютная дата для сроков окончания: formatDate — относительный формат для прошлого. */
export function formatExpiryDate(date: string | null | undefined): string {
  if (!date) return 'бессрочно';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function formatDateTime(date: string): string {
  return new Date(date).toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function timeAgo(date: string): string {
  return formatDate(date);
}

/**
 * Компактное время для пузыря чата: сегодня — «14:05», вчера — «вчера 14:05»,
 * раньше — «22.12 14:05». Полная дата в каждом сообщении засоряет переписку.
 */
export function formatChatTime(date: string): string {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return time;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return `вчера ${time}`;
  const day = d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
  return `${day} ${time}`;
}

export function getStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    pending: 'На модерации',
    active: 'Активно',
    boosted: 'Поднято',
    blocked: 'Заблокировано',
    completed: 'Завершено',
    draft: 'Черновик',
    rejected: 'Отклонено',
  };
  return labels[status] ?? status;
}

export function getStatusColor(status: string): string {
  const colors: Record<string, string> = {
    pending: 'bg-amber-100 text-amber-700',
    active: 'bg-emerald-100 text-emerald-700',
    boosted: 'bg-blue-100 text-blue-700',
    blocked: 'bg-red-100 text-red-700',
    completed: 'bg-gray-100 text-gray-600',
    draft: 'bg-gray-100 text-gray-500',
    rejected: 'bg-red-100 text-red-700',
  };
  return colors[status] ?? 'bg-gray-100 text-gray-600';
}

export function getConditionLabel(condition: string): string {
  const labels: Record<string, string> = {
    new: 'Новое',
    used: 'Б/у',
    '': '',
  };
  return labels[condition] ?? condition;
}

export const RUSSIAN_CITIES = [
  'Москва', 'Санкт-Петербург', 'Казань', 'Новосибирск', 'Екатеринбург',
  'Нижний Новгород', 'Самара', 'Ростов-на-Дону', 'Уфа', 'Краснодар',
  'Пермь', 'Воронеж', 'Челябинск', 'Саратов', 'Волгоград', 'Омск',
];

export function cn(...classes: (string | false | undefined | null)[]): string {
  return classes.filter(Boolean).join(' ');
}
