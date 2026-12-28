import {
  Camera, Eye, FileText, LayoutGrid, MapPin, Phone, Tag, Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { WizardStepDef } from '@/components/create/CreateWizardUi';
import { evaluateCondition, flatValues, isEmptyValue } from './serialize';
import type {
  AttributeDefinition, AttributeValues, CategorySchema,
  ScenarioGroup, ScenarioStep,
} from './types';

const STEP_ICONS: Record<string, LucideIcon> = {
  category: LayoutGrid,
  photos: Camera,
  content: FileText,
  details: Tag,
  attributes: Tag,
  address: MapPin,
  price: Wallet,
  contacts: Phone,
  review: Eye,
  custom: FileText,
};

/** Шаги мастера приходят из сценария. Возвращаем совместимый с UI тип. */
export function stepsFromSchema(schema: CategorySchema | null): WizardStepDef[] {
  const steps = schema?.steps?.length
    ? schema.steps
    : ([
        { id: 'content', kind: 'content', title: 'Название и описание', short: 'Описание', hint: 'Расскажите о товаре так, чтобы его было легко найти.' },
        { id: 'category', kind: 'category', title: 'Категория', short: 'Раздел', hint: 'Выберите раздел — от него зависят параметры объявления.' },
        { id: 'photos', kind: 'photos', title: 'Фотографии', short: 'Фото', hint: 'Добавьте фотографии и, при желании, видео.' },
        { id: 'details', kind: 'details', title: 'Характеристики и цена', short: 'Цена', hint: 'Заполните параметры категории и укажите стоимость.' },
        { id: 'contacts', kind: 'contacts', title: 'Город и контакты', short: 'Контакты', hint: 'Покупатели увидят ваш город и способ связи.' },
        { id: 'review', kind: 'review', title: 'Проверка', short: 'Публикация', hint: 'Проверьте объявление перед отправкой на модерацию.' },
      ] as ScenarioStep[]);
  return reorderContentFirst(steps).map((step) => ({
    id: step.id,
    label: step.title,
    short: step.short || step.title,
    hint: step.hint || '',
    Icon: STEP_ICONS[step.kind] ?? FileText,
  }));
}

/**
 * Название и описание идут до выбора категории: категорию (и подкатегории)
 * ИИ рекомендует уже по тексту объявления. Меняем только относительный
 * порядок этих двух шагов, остальные не трогаем.
 */
export function reorderContentFirst<T extends { id: string }>(steps: T[]): T[] {
  const contentIdx = steps.findIndex((s) => s.id === 'content');
  const categoryIdx = steps.findIndex((s) => s.id === 'category');
  if (contentIdx < 0 || categoryIdx < 0 || contentIdx < categoryIdx) return steps;
  const next = [...steps];
  const [content] = next.splice(contentIdx, 1);
  next.splice(categoryIdx, 0, content);
  return next;
}

/** Группы характеристик шага в порядке сценария. */
export function groupsForStep(schema: CategorySchema | null, step: ScenarioStep | null): ScenarioGroup[] {
  if (!schema || !step) return [];
  const groups = schema.groups ?? [];
  const byId = new Map(groups.map((g) => [g.id, g]));
  const fromStep = (step.groups ?? []).map((id) => byId.get(id)).filter(Boolean) as ScenarioGroup[];
  const fromGroups = groups.filter((g) => g.step_id === step.id);
  const merged = new Map<string, ScenarioGroup>();
  for (const g of [...fromGroups, ...fromStep]) merged.set(g.id, g);
  return [...merged.values()].sort((a, b) => a.order - b.order);
}

/** Видимость шага по условию сценария. */
export function isStepVisible(step: ScenarioStep, values: AttributeValues): boolean {
  return evaluateCondition(step.visible_when, values);
}

/** Человекочитаемое значение характеристики для предпросмотра и карточки. */
export function formatFieldValue(
  def: AttributeDefinition,
  value: AttributeValues[string],
  dictLabels: Record<string, string> = {}
): string {
  if (isEmptyValue(value)) return '';
  if (def.type === 'switch' || def.type === 'checkbox') {
    return value === true || value === 'true' ? 'Да' : 'Нет';
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if ('min' in value || 'max' in value) {
      const range = value as { min?: string; max?: string };
      const parts = [range.min && `от ${range.min}`, range.max && `до ${range.max}`].filter(Boolean);
      return parts.length ? parts.join(' ') : '';
    }
    const obj = value as Record<string, unknown>;
    const labels: Record<string, string> = {
      country: 'Страна', region: 'Регион', city: 'Город', district: 'Район',
      street: 'Улица', house: 'Дом', extra: '', lat: 'Широта', lng: 'Долгота',
    };
    const parts = Object.entries(obj)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([key, v]) => {
        const label = labels[key] ?? '';
        return label ? `${label}: ${String(v)}` : String(v);
      });
    return parts.join(', ');
  }
  const parts = flatValues(value);
  const labels = parts.map((part) => {
    if (def.type === 'dictionary' || def.dict) return dictLabels[part] ?? part;
    if (def.type === 'select' || def.type === 'multiselect') {
      return (def.options ?? []).find((o) => String(o.value) === part)?.label ?? part;
    }
    return part;
  });
  return `${labels.join(', ')}${def.unit ? ` ${def.unit}` : ''}`;
}

export interface PreviewSectionRow {
  key: string;
  label: string;
  value: string;
}

export interface PreviewSectionView {
  id: string;
  title: string;
  rows: PreviewSectionRow[];
}

/** Структурированный предпросмотр: реальные значения из сценария. */
export function buildPreviewSections(
  schema: CategorySchema | null,
  values: AttributeValues,
  dictLabels: Record<string, string> = {}
): PreviewSectionView[] {
  if (!schema) return [];
  const defs = schema.attributes ?? [];
  const sections = schema.preview_sections ?? [];
  const built = sections.map((section) => {
    const explicitKeys = section.keys ?? [];
    const explicit = new Set(explicitKeys);
    // Явно заданные ключи секции + поля, помеченные show_in_preview с
    // привязкой к preview_slot. Раньше метаданные полей игнорировались:
    // предпросмотр показывал только то, что попало в keys конструктора.
    const slotDefs = explicitKeys.length
      ? defs.filter((d) => d.show_in_preview === true
          && d.preview_slot === section.id && !explicit.has(d.key))
      : defs.filter((d) => d.show_in_preview === true
          && (!d.preview_slot || d.preview_slot === section.id));
    const candidates = [...explicitKeys.map((key) => defs.find((d) => d.key === key)), ...slotDefs];
    const seen = new Set<string>();
    const rows = candidates
      .filter((def): def is AttributeDefinition => !!def && def.show_in_preview !== false)
      .filter((def) => {
        if (seen.has(def.key)) return false;
        seen.add(def.key);
        return true;
      })
      .map((def) => {
        const formatted = formatFieldValue(def, values[def.key], dictLabels);
        return formatted ? { key: def.key, label: def.label, value: formatted } : null;
      })
      .filter(Boolean) as PreviewSectionRow[];
    return { id: section.id, title: section.title, rows, order: section.order };
  }).filter((s) => s.rows.length > 0);
  return built.sort((a, b) => a.order - b.order).map(({ id, title, rows }) => ({ id, title, rows }));
}

/** 2–3 ключевые характеристики карточки, выбранные сценарием. */
export function cardAttributes(schema: CategorySchema | null): AttributeDefinition[] {
  const defs = schema?.attributes ?? [];
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const configured = schema?.card_fields?.length
    ? schema.card_fields.map((key) => byKey.get(key)).filter(Boolean) as AttributeDefinition[]
    : defs.filter((d) => d.show_in_card === true);
  // card_priority уточняет порядок внутри настроенного списка карточки.
  // Порядок самого card_fields остаётся основным при равном приоритете.
  return [...configured]
    .sort((a, b) => (a.card_priority ?? 999) - (b.card_priority ?? 999))
    .slice(0, 3);
}
