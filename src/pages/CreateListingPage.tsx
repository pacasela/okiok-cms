import type { LegacyAny, LegacyAnyRecord } from '@/lib/legacyTypes';
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { Breadcrumbs } from '@/components/Breadcrumbs';
import { ImageUpload } from '@/components/ImageUpload';
import { OkModal } from '@/components/ui/OkModal';
import { toast } from '@/components/Toast';
import {
  WizardActions,
  WizardChecklist,
  WizardPreview,
  WizardReviewHead,
  WizardStepHeader,
  WizardStepper,
  WizardSummaryRow,
  WizardTips,
  type WizardStepDef,
} from '@/components/create/CreateWizardUi';
import { useAuth } from '@/lib/auth';
import { navigate, redirectToAuthCurrent } from '@/lib/router';
import { useSEO } from '@/lib/seo';
import {
  fetchListingById, createListing, updateListing, uploadFile,
  fetchMyCompanies, fetchCompanyCategories, setListingCompanyCategory,
  generateListingText, suggestCategory, type CategorySuggestion,
} from '@/lib/api';
import { slugify, cn, getErrorMessage } from '@/lib/utils';
import { useGeography } from '@/lib/useGeography';
import { categoryIcon } from '@/lib/categoryIcons';
import type { Category, SiteSettings, Listing, CompanyCategory } from '@/lib/types';
import { RegionCityPicker } from '@/components/RegionCityPicker';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import {
  fetchCategorySchema,
  fetchDictItemsByIds,
  fetchDraft,
  saveDraft,
  deleteDraft,
  saveListingVideo,
} from '@/features/classification/api';
import { AttributeFields, attributeSummary } from '@/features/classification/AttributeFields';
import { isEmptyValue, isFieldVisible, toApiFilters } from '@/features/classification/serialize';
import {
  buildPreviewSections,
  groupsForStep,
  reorderContentFirst,
  stepsFromSchema,
} from '@/features/classification/scenario';
import type {
  AttributeDefinition,
  AttributeValues,
  CategorySchema,
  DictItem,
  ScenarioStep,
} from '@/features/classification/types';
import { AlertTriangle, Camera, Eye, FileText, LayoutGrid, MapPin, Tag, Video, Wallet, Store, Sparkles } from 'lucide-react';

/**
 * Шаги по умолчанию. Используются только до выбора категории — после этого
 * источником истины становится `schema.steps` (сценарий из API, при его
 * отсутствии — legacy-сценарий с теми же шестью шагами).
 */
const FALLBACK_STEPS: WizardStepDef[] = [
  { id: 'content', label: 'Название и описание', short: 'Описание', hint: 'Расскажите о товаре так, чтобы его было легко найти.', Icon: FileText },
  { id: 'category', label: 'Категория', short: 'Раздел', hint: 'ИИ предложит раздел по тексту, но выбрать можно любой.', Icon: LayoutGrid },
  { id: 'photos', label: 'Фотографии', short: 'Фото', hint: 'Добавьте фотографии и, при желании, видео.', Icon: Camera },
  { id: 'details', label: 'Характеристики и цена', short: 'Цена', hint: 'Заполните параметры категории и укажите стоимость.', Icon: Tag },
  { id: 'contacts', label: 'Город и контакты', short: 'Контакты', hint: 'Покупатели увидят ваш город и способ связи.', Icon: MapPin },
  { id: 'review', label: 'Проверка', short: 'Публикация', hint: 'Проверьте объявление перед отправкой на модерацию.', Icon: Eye },
];

/** Какие ошибки относится к шагу сценария. */
function errorKeysForStep(
  stepId: string,
  kind: string,
  schema: CategorySchema | null,
  stepDef: ScenarioStep | null
): string[] {
  switch (kind) {
    case 'category': return ['category'];
    case 'photos': return ['images', 'video_url'];
    case 'content': return ['title', 'description'];
    case 'price': return ['price'];
    case 'contacts': return ['city', 'phone'];
    case 'details': return ['price', 'filter_'];
    case 'attributes':
    case 'address': {
      const keys = groupsForStep(schema, stepDef).flatMap((g) => g.keys);
      return keys.length ? keys.map((k) => `filter_${k}`) : ['filter_'];
    }
    default: return [];
  }
}

const CURRENCY_SYMBOL: Record<string, string> = { RUB: '₽', USD: '$', EUR: '€' };
const CONDITION_LABEL: Record<string, string> = { new: 'Новое', used: 'Б/у' };
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/i;
const STATE_NUMBER_RE = /^[АВЕКМНОРСТУХABEKMHOPCTYX]\d{3}[АВЕКМНОРСТУХABEKMHOPCTYX]{2}\d{2,3}$/i;
const VIDEO_HOSTS = [
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be',
  'vk.com', 'vk.ru', 'm.vk.com', 'rutube.ru', 'ok.ru', 't.me',
];
const CATEGORY_LEVEL_LABELS = ['Раздел', 'Подраздел', 'Марка / тип', 'Уточнение', 'Дополнительно'];

interface FormSnapshot {
  title: string;
  description: string;
  price: string;
  oldPrice: string;
  currency: string;
  categoryChain: string[];
  city: string;
  district: string;
  images: string[];
  videoUrl: string;
  phone: string;
  hidePhone: boolean;
  condition: string;
  attributeValues: AttributeValues;
  step: number;
  /** Стабильный id шага из сценария — сохраняется между версиями сценария. */
  stepId?: string | null;
  /** Версия сценария, под которой объявление было опубликовано. */
  scenarioVersion?: number | string | null;
  /** Ключ сценария — важен, когда в категории несколько сценариев одной версии. */
  scenarioKey?: string | null;
}

const EMPTY_SNAPSHOT: FormSnapshot = {
  title: '',
  description: '',
  price: '',
  oldPrice: '',
  currency: 'RUB',
  categoryChain: [],
  city: '',
  district: '',
  images: [],
  videoUrl: '',
  phone: '',
  hidePhone: false,
  condition: '',
  attributeValues: {},
  step: 0,
  stepId: null,
  scenarioVersion: null,
  scenarioKey: null,
};

function scrollToFirstError() {
  window.setTimeout(() => {
    document.querySelector('.ok-field-error, .ok-cls-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, 90);
}

function categoryChainFor(categories: Category[], leafId?: string | null): string[] {
  if (!leafId) return [];
  const byId = new Map(categories.map((c) => [c.id, c]));
  const chain: Category[] = [];
  let current = byId.get(leafId);
  while (current) {
    chain.unshift(current);
    current = current.parent_id ? byId.get(current.parent_id) : undefined;
  }
  // Legacy-категории скрыты из навигации, но объявления в них редактируются.
  return chain.length ? chain.map((c) => c.id) : [leafId];
}

/**
 * Значение по умолчанию характеристики. Приоритет у field_rules сценария:
 * admin-конструктор может переопределить default_value реестра для шага.
 */
function defaultValueFor(
  def: AttributeDefinition | undefined,
  raw: unknown
): AttributeValues[string] | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (def?.type === 'switch' || def?.type === 'checkbox') {
    return raw === true || String(raw).toLowerCase() === 'true';
  }
  if (typeof raw === 'object') return raw as AttributeValues[string];
  if (def?.type === 'range') {
    const n = Number(raw);
    return Number.isFinite(n) ? { min: String(n) } : undefined;
  }
  if (def?.type === 'number') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : undefined;
  }
  return String(raw);
}

function snapshotFromListing(listing: Listing, categories: Category[]): FormSnapshot {
  const values: AttributeValues = {};
  for (const fv of listing.filters ?? []) {
    if (fv.value === undefined || fv.value === null) continue;
    const raw = fv.value as unknown;
    if (fv.type === 'checkbox' || fv.type === 'switch') values[fv.key] = raw === true || String(raw) === 'true';
    else if (fv.type === 'range') values[fv.key] = { min: String(fv.value) };
    else if ((fv.type === 'address' || fv.type === 'coordinates') && typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        values[fv.key] = parsed && typeof parsed === 'object' ? parsed as AttributeValues[string] : String(raw);
      } catch {
        values[fv.key] = String(raw);
      }
    } else values[fv.key] = String(fv.value);
  }
  return {
    title: listing.title ?? '',
    description: listing.description ?? '',
    price: listing.price == null ? '' : String(listing.price),
    oldPrice: listing.old_price == null ? '' : String(listing.old_price),
    currency: listing.currency ?? 'RUB',
    categoryChain: categoryChainFor(categories, listing.category_id),
    city: listing.city ?? '',
    district: listing.district ?? '',
    images: Array.isArray(listing.images) ? [...listing.images] : [],
    videoUrl: listing.video_url ?? '',
    phone: listing.phone ?? '',
    hidePhone: !!listing.hide_phone,
    condition: listing.condition ?? '',
    attributeValues: values,
    // Точка входа при редактировании — шаг проверки (если сценарий отличается,
    // id будет сопоставлен с индексом после загрузки сценария).
    step: FALLBACK_STEPS.length - 1,
    stepId: 'review',
    scenarioVersion: listing.scenario_version ?? null,
    scenarioKey: listing.scenario_key ?? null,
  };
}

function snapshotFromDraft(payload: LegacyAnyRecord, fallback: FormSnapshot): FormSnapshot {
  const chain = Array.isArray(payload.categoryChain) && payload.categoryChain.length
    ? payload.categoryChain.map(String)
    : Array.isArray(payload.categoryIds)
      ? payload.categoryIds.map(String)
      : fallback.categoryChain;
  const step = Number.isInteger(payload.step) && payload.step >= 0 && payload.step < FALLBACK_STEPS.length
    ? payload.step
    : fallback.step;
  const stepId = typeof payload.step_id === 'string' && payload.step_id
    ? payload.step_id
    : (fallback.stepId ?? null);
  return {
    title: typeof payload.title === 'string' ? payload.title : fallback.title,
    description: typeof payload.description === 'string' ? payload.description : fallback.description,
    price: payload.price == null ? fallback.price : String(payload.price),
    oldPrice: payload.oldPrice == null && payload.old_price == null
      ? fallback.oldPrice
      : String(payload.oldPrice ?? payload.old_price),
    currency: typeof payload.currency === 'string' ? payload.currency : fallback.currency,
    categoryChain: chain,
    city: typeof payload.city === 'string' ? payload.city : fallback.city,
    district: typeof payload.district === 'string' ? payload.district : fallback.district,
    images: Array.isArray(payload.images) ? payload.images.map(String) : fallback.images,
    videoUrl: typeof payload.videoUrl === 'string' ? payload.videoUrl : fallback.videoUrl,
    phone: typeof payload.phone === 'string' ? payload.phone : fallback.phone,
    hidePhone: typeof payload.hidePhone === 'boolean' ? payload.hidePhone : fallback.hidePhone,
    condition: typeof payload.condition === 'string' ? payload.condition : fallback.condition,
    attributeValues: payload.attributeValues && typeof payload.attributeValues === 'object'
      ? payload.attributeValues as AttributeValues
      : (payload.filterValues && typeof payload.filterValues === 'object'
          ? payload.filterValues as AttributeValues
          : fallback.attributeValues),
    step,
    stepId,
    scenarioVersion: payload.scenario_version ?? fallback.scenarioVersion ?? null,
    scenarioKey: (typeof payload.scenario_key === 'string' && payload.scenario_key)
      ? payload.scenario_key
      : (fallback.scenarioKey ?? null),
  };
}

function isValidVideoUrl(raw: string): boolean {
  const value = raw.trim();
  if (!value) return true;
  if (/^\/uploads\/[A-Za-z0-9._-]+\.(mp4|webm|mov|m4v)$/i.test(value)) return true;
  try {
    const origin = typeof window !== 'undefined' ? window.location.origin : undefined;
    const url = new URL(value, origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
    // uploadFile() может вернуть абсолютный URL нашего же origin — это то же
    // загруженное видео, разрешаем его наравне с относительным /uploads/...
    if (
      origin &&
      url.origin === origin &&
      /^\/uploads\/[A-Za-z0-9._/-]+\.(mp4|webm|mov|m4v)$/i.test(url.pathname)
    ) {
      return true;
    }
    return VIDEO_HOSTS.includes(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

interface CreateListingPageProps {
  settings: SiteSettings | null;
  categories: Category[];
  editId?: string;
}

/** Query-параметры текущего URL (History API) с поддержкой старых hash-ссылок. */
function readQueryParam(name: string): string | null {
  if (typeof window === 'undefined') return null;
  const legacy = window.location.hash.startsWith('#/') ? window.location.hash.slice(1) : '';
  const raw = legacy || `${window.location.pathname}${window.location.search}`;
  return new URLSearchParams(raw.split('?')[1] ?? '').get(name);
}

export function CreateListingPage({ settings, categories, editId }: CreateListingPageProps) {
  const { user, accountMode, myCompanyId, loading: authLoading } = useAuth();
  const [hydrated, setHydrated] = useState(false);
  const [saving, setSaving] = useState(false);
  const [videoUploading, setVideoUploading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [step, setStep] = useState(0);
  const [maxReached, setMaxReached] = useState(() => (editId ? FALLBACK_STEPS.length - 1 : 0));
  const [pendingStepId, setPendingStepId] = useState<string | null>(null);
  const [scenarioVersion, setScenarioVersion] = useState<number | string | null>(null);
  const [scenarioKey, setScenarioKey] = useState<string | null>(null);

  /**
   * Переход из витрины/кабинета с ?company_id=…: товар автоматически
   * привязывается к магазину. Обычный флоу физлица не затрагивается.
   */
  const queryCompanyId = editId ? null : readQueryParam('company_id');
  const [shopContext, setShopContext] = useState<{ id: string; name: string } | null>(null);
  const [shopChecked, setShopChecked] = useState(!queryCompanyId);
  const [categoryAssignment, setCategoryAssignment] = useState<{
    listingId: string;
    slug: string;
    categories: CompanyCategory[];
    selected: string;
  } | null>(null);

  useEffect(() => {
    if (!queryCompanyId) { setShopChecked(true); return; }
    if (!user || authLoading) {
      // Неавторизованный пользователь проходит обычный флоу: на submit
      // его всё равно отправят на вход с возвратом на эту страницу.
      if (!authLoading) { setShopContext(null); setShopChecked(true); }
      return;
    }
    let cancelled = false;
    fetchMyCompanies()
      .then((list) => {
        if (cancelled) return;
        const found = list.find((c) => c.id === queryCompanyId);
        setShopContext(found ? { id: found.id, name: found.name } : null);
      })
      .catch(() => { if (!cancelled) setShopContext(null); })
      .finally(() => { if (!cancelled) setShopChecked(true); });
    return () => { cancelled = true; };
  }, [queryCompanyId, user, authLoading]);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [oldPrice, setOldPrice] = useState('');
  const [aiTextBusy, setAiTextBusy] = useState(false);
  const [aiCategory, setAiCategory] = useState<CategorySuggestion | null>(null);
  const [currency, setCurrency] = useState('RUB');
  const [categoryChain, setCategoryChain] = useState<string[]>([]);
  const [city, setCity] = useState('');
  const [district, setDistrict] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [videoUrl, setVideoUrl] = useState('');
  const [phone, setPhone] = useState('');
  const [hidePhone, setHidePhone] = useState(false);
  const [condition, setCondition] = useState('');
  const [listingLimitData, setListingLimitData] = useState<LegacyAny>(null);
  const [schema, setSchema] = useState<CategorySchema | null>(null);
  const [attributeValues, setAttributeValues] = useState<AttributeValues>({});
  const [savedAttributeValues, setSavedAttributeValues] = useState<AttributeValues | null>(null);
  const [dictLabels, setDictLabels] = useState<Record<string, string>>({});
  const filtersUserChanged = useRef(false);
  // Отдельный флаг: смена категории не должна запрещать дефолты новой публикации,
  // но введённые пользователем значения должны сохраняться при reload схемы.
  const attributeValuesDirty = useRef(false);
  // Актуальные значения нужны при перезагрузке схемы (смена версии сценария),
  // чтобы не вычистить уже введённые пользователем характеристики.
  const valuesRef = useRef<AttributeValues>({});
  useEffect(() => { valuesRef.current = attributeValues; }, [attributeValues]);

  const { cities: geoCities, loading: geoLoading } = useGeography();

  const selectedCategoryId = categoryChain.length ? categoryChain[categoryChain.length - 1] : '';

  // Шаги приходят из сценария. До загрузки схемы используется резервный набор,
  // чтобы экран категории был доступен сразу.
  const steps = useMemo(() => stepsFromSchema(schema), [schema]);
  // Тот же порядок, что и у steps: иначе pick() и renderStepFields()
  // сопоставили бы шаг с чужим сценарием.
  const scenarioSteps: ScenarioStep[] = useMemo(
    () => reorderContentFirst(schema?.steps ?? []),
    [schema]
  );

  function pick(source: Record<string, string>, index: number): Record<string, string> {
    const stepDef = steps[index];
    if (!stepDef) return {};
    const scenarioStep = scenarioSteps[index] ?? null;
    const kind = scenarioStep?.kind ?? stepDef.id;
    const keys = errorKeysForStep(stepDef.id, kind, schema, scenarioStep);
    return Object.fromEntries(
      Object.entries(source).filter(([key]) =>
        keys.some((wanted) => (wanted.endsWith('_') ? key.startsWith(wanted) : key === wanted)),
      ),
    );
  }

  // Единый реестр характеристик: уровни категории + остальные поля category_filters.
  const attributeDefs = useMemo(() => {
    if (!schema) return [] as AttributeDefinition[];
    const levelKeys = new Set(schema.levels.map((l) => l.key));
    const fromLevels: AttributeDefinition[] = schema.levels.map((level, index) => {
      const base = schema.attributes.find((a) => a.key === level.key);
      if (base) {
        return {
          ...base,
          label: level.label || base.label,
          is_required: level.required ?? base.is_required,
          depends_on: level.depends_on?.length ? level.depends_on : base.depends_on,
          // Уровень задаёт справочник: legacy-атрибут может не иметь dict/dict_id,
          // иначе поле отрендерится текстом вместо выбора из справочника.
          dict: level.dict ?? base.dict ?? null,
          dict_id: level.dict_id ?? base.dict_id ?? null,
          type: level.dict ? 'dictionary' : base.type,
          sort_order: index * 10,
        };
      }
      return {
        id: `level:${level.key}`,
        category_id: schema.category.id,
        key: level.key,
        label: level.label,
        type: 'dictionary',
        options: [],
        unit: null,
        placeholder: null,
        min_value: null,
        max_value: null,
        is_required: !!level.required,
        is_filterable: true,
        show_in_form: true,
        show_in_card: true,
        is_sortable: false,
        depends_on: level.depends_on ?? [],
        is_archived: false,
        sensitive_kind: null,
        scope: 'category',
        is_system: false,
        dict_id: level.dict_id ?? null,
        dict: level.dict ?? null,
        sort_order: index * 10,
      };
    });
    const defs = [...fromLevels, ...schema.attributes.filter((a) => !levelKeys.has(a.key))];
    return defs.sort((a, b) => a.sort_order - b.sort_order);
  }, [schema]);

  useSEO({ title: editId ? 'Редактировать объявление' : 'Подать объявление', noindex: true });

  // --- Загрузка объявления и черновика ---------------------------------
  useEffect(() => {
    if (authLoading || hydrated) return;
    let cancelled = false;
    (async () => {
      let base: FormSnapshot = { ...EMPTY_SNAPSHOT };
      if (editId) {
        if (!user) {
          redirectToAuthCurrent();
          return;
        }
        try {
          const listing = await fetchListingById(editId);
          if (cancelled) return;
          if (!listing) throw new Error('Объявление не найдено');
          base = snapshotFromListing(listing, categories);
          for (const fv of listing.filters ?? []) {
            if (fv.dict_item_id && fv.value_label) {
              setDictLabels((prev) => ({ ...prev, [fv.dict_item_id!]: fv.value_label }));
            }
          }
        } catch {
          if (!cancelled) {
            toast.error('Не удалось загрузить объявление');
            navigate('/dashboard/listings');
            return;
          }
        }
      }
      if (user) {
        try {
          const draft = await fetchDraft(editId ?? null);
          if (!cancelled && draft?.payload && typeof draft.payload === 'object') {
            base = snapshotFromDraft(draft.payload as LegacyAnyRecord, base);
          }
        } catch {
          // Черновик необязателен: продолжаем с данными объявления/пустой формой.
        }
      }
      if (cancelled) return;
      applySnapshot(base);
      setSavedAttributeValues(base.attributeValues);
      setStep(base.step);
      setMaxReached(editId ? FALLBACK_STEPS.length - 1 : Math.max(base.step, 0));
      setPendingStepId(base.stepId ?? null);
      setScenarioVersion(base.scenarioVersion ?? null);
      setScenarioKey(base.scenarioKey ?? null);
      setHydrated(true);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user, editId, categories]);

  function applySnapshot(s: FormSnapshot) {
    setTitle(s.title);
    setDescription(s.description);
    setPrice(s.price);
    setOldPrice(s.oldPrice);
    setCurrency(s.currency);
    setCategoryChain(s.categoryChain);
    setCity(s.city);
    setDistrict(s.district);
    setImages(s.images);
    setVideoUrl(s.videoUrl);
    setPhone(s.phone);
    setHidePhone(s.hidePhone);
    setCondition(s.condition);
    setAttributeValues(s.attributeValues);
  }

  // Подставляем город из шапки, только если он есть в базе.
  useEffect(() => {
    if (geoLoading || !hydrated) return;
    setCity((prev) => {
      if (prev) return prev;
      let stored: string | null = null;
      try { stored = localStorage.getItem('selected_city'); } catch { /* недоступно */ }
      return stored && geoCities.some((c) => c.name === stored) ? stored : '';
    });
  }, [geoLoading, geoCities, hydrated]);

  useEffect(() => {
    if (!editId && user && !phone) setPhone(user.phone ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, editId]);

  // Схема категории — единственный источник полей мастера.
  useEffect(() => {
    if (!selectedCategoryId) {
      setSchema(null);
      setAttributeValues({});
      return;
    }
    let cancelled = false;
    fetchCategorySchema(selectedCategoryId, !!editId, scenarioVersion, scenarioKey)
      .then((next) => {
        if (cancelled) return;
        setSchema(next);
        const hasSavedValues = !!savedAttributeValues;
        const restored = savedAttributeValues && !filtersUserChanged.current
          ? savedAttributeValues
          : (filtersUserChanged.current ? valuesRef.current : {});
        const valid: AttributeValues = {};
        // Черновики, редактирование и уже введённые вручную значения не получают
        // дефолты: они заменяли бы сохранённые/очищенные пользователем поля.
        const applyDefaults = !editId && !hasSavedValues && !attributeValuesDirty.current;
        for (const def of next.attributes) {
          if (restored[def.key] !== undefined) {
            valid[def.key] = restored[def.key];
            continue;
          }
          if (!applyDefaults) continue;
          const rule = next.field_rules?.[def.key];
          const raw = rule && Object.prototype.hasOwnProperty.call(rule, 'default')
            ? rule.default : def.default_value;
          const value = defaultValueFor(def, raw);
          if (value !== undefined) valid[def.key] = value;
        }
        // field_rules могут задавать default и для полей, которых нет в реестре
        // (кастомные шаги сценария) — подставляем их тоже.
        for (const [key, rule] of Object.entries(next.field_rules ?? {})) {
          if (!applyDefaults || valid[key] !== undefined || restored[key] !== undefined) continue;
          const value = defaultValueFor(next.attributes.find((d) => d.key === key), rule?.default);
          if (value !== undefined) valid[key] = value;
        }
        for (const level of next.levels) {
          if (restored[level.key] !== undefined) valid[level.key] = restored[level.key];
        }
        setAttributeValues(valid);
        setSavedAttributeValues(null);
      })
      .catch(() => {
        if (!cancelled) {
          setSchema(null);
          setAttributeValues({});
        }
      });
    return () => { cancelled = true; };
  }, [selectedCategoryId, savedAttributeValues, editId, scenarioVersion, scenarioKey]);

  // Сценарий мог изменить количество и состав шагов. Восстанавливаем позицию
  // по стабильному id шага, а при отсутствии такого id — ограничиваем индекс.
  useEffect(() => {
    if (!schema || !steps.length) return;
    if (pendingStepId) {
      const found = steps.findIndex((s) => s.id === pendingStepId);
      if (found >= 0) {
        setStep(found);
        setMaxReached((m) => Math.max(m, found));
      }
      setPendingStepId(null);
      return;
    }
    setStep((prev) => Math.min(prev, steps.length - 1));
    setMaxReached((prev) => Math.min(prev, steps.length - 1));
  }, [schema, steps, pendingStepId]);

  // Подписи справочников одним запросом на все выбранные ID.
  const dictValueIds = useMemo(() => {
    const ids: string[] = [];
    for (const def of attributeDefs) {
      if (def.type !== 'dictionary' && !def.dict) continue;
      const raw = attributeValues[def.key];
      if (Array.isArray(raw)) ids.push(...raw.map(String));
      else if (typeof raw === 'string' && raw) ids.push(raw);
    }
    return [...new Set(ids)].filter((id) => !dictLabels[id]).slice(0, 100);
  }, [attributeDefs, attributeValues, dictLabels]);

  useEffect(() => {
    if (!dictValueIds.length) return;
    let cancelled = false;
    fetchDictItemsByIds(dictValueIds)
      .then((items: DictItem[]) => {
        if (cancelled) return;
        setDictLabels((prev) => {
          const next = { ...prev };
          for (const item of items) next[item.id] = item.name;
          return next;
        });
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [dictValueIds]);

  // --- Автосохранение черновика -----------------------------------------
  const autosavePayload = useMemo(() => ({
    title, description, price, oldPrice, currency, categoryChain, city, district, images,
    videoUrl, phone, hidePhone, condition, attributeValues, step,
    step_id: steps[step]?.id ?? 'category',
    scenario_version: scenarioVersion,
    scenario_key: scenarioKey,
  }), [title, description, price, oldPrice, currency, categoryChain, city, district, images,
      videoUrl, phone, hidePhone, condition, attributeValues, step, steps, scenarioVersion, scenarioKey]);
  const firstAutosave = useRef(true);

  useEffect(() => {
    if (!hydrated || !user || saving) return;
    if (firstAutosave.current) {
      firstAutosave.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void saveDraft(autosavePayload, steps[step]?.id ?? 'category', editId ?? null,
        shopContext?.id ?? (accountMode === 'company' ? myCompanyId : null)).catch(() => {});
    }, 800);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autosavePayload, hydrated, user, saving, editId]);

  const topCategories = categories.filter((c) => !c.parent_id && c.is_active && !c.is_archived);
  const childrenOf = (parentId: string) => categories.filter(
    (c) => c.parent_id === parentId && c.is_active && !c.is_archived,
  );

  // --- ИИ-подсказка категории по названию/описанию ----------------------
  // Срабатывает только на шаге категории и пока пользователь ничего не выбрал.
  // Индекс шага берём из steps напрямую: currentKind считается ниже, после
  // ранних return, а хуки там вызывать нельзя.
  const aiStepKind = scenarioSteps[step]?.kind ?? steps[step]?.id ?? '';
  useEffect(() => {
    if (aiStepKind !== 'category' || categoryChain.length > 0) {
      setAiCategory(null);
      return;
    }
    const text = `${title} ${description}`.trim();
    if (text.length < 8) {
      setAiCategory(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      suggestCategory({ title, description })
        .then((list) => {
          if (!cancelled) setAiCategory(list[0] ?? null);
        })
        .catch(() => {});
    }, 700);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [aiStepKind, title, description, categoryChain.length]);
  const categoryChainNames = useMemo(() => {
    const byId = new Map(categories.map((c) => [c.id, c]));
    return categoryChain.map((id) => byId.get(id)?.name ?? (id === selectedCategoryId ? schema?.category.name ?? id : id));
  }, [categoryChain, categories, schema, selectedCategoryId]);
  const categoryPath = categoryChainNames.join(' / ');

  function selectCategory(index: number, id: string) {
    filtersUserChanged.current = true;
    attributeValuesDirty.current = false;
    valuesRef.current = {};
    setCategoryChain((prev) => [...prev.slice(0, index), id]);
    setAttributeValues({});
    setDictLabels({});
    setSchema(null);
  }

  /** Применить рекомендацию ИИ: выставляем всю цепочку категории сразу. */
  function applyAiCategory() {
    if (!aiCategory) return;
    filtersUserChanged.current = true;
    attributeValuesDirty.current = false;
    valuesRef.current = {};
    setCategoryChain(aiCategory.path.map((p) => p.id));
    setAttributeValues({});
    setDictLabels({});
    setSchema(null);
    setAiCategory(null);
    toast.success('Категория выбрана по рекомендации ИИ');
  }

  /** Сгенерировать название и описание объявления через ИИ. */
  async function generateWithAi() {
    if (!title.trim() && !description.trim()) {
      toast.error('Сначала напишите хотя бы название или пару слов описания');
      return;
    }
    setAiTextBusy(true);
    try {
      const result = await generateListingText({
        title,
        description,
        categoryName: categoryPath || undefined,
      });
      if (result.title) setTitle(result.title.slice(0, 100));
      if (result.description) setDescription(result.description);
      setErrors((prev) => {
        const next = { ...prev };
        delete next.title;
        delete next.description;
        return next;
      });
      toast.success('Черновик текста готов — проверьте и отредактируйте');
    } catch (e) {
      toast.error(getErrorMessage(e, 'ИИ не ответил, попробуйте позже'));
    }
    setAiTextBusy(false);
  }

  function collectErrors(): Record<string, string> {
    const errs: Record<string, string> = {};
    if (title.trim().length < 5) errs.title = 'Заголовок должен быть не менее 5 символов';
    if (title.trim().length > 100) errs.title = 'Заголовок слишком длинный (макс 100 символов)';
    if (description.trim().length < 10) errs.description = 'Описание должно быть не менее 10 символов';
    if (!price || Number(price) < 0) errs.price = 'Укажите цену';
    if (oldPrice && Number(oldPrice) > 0 && Number(oldPrice) <= Number(price)) {
      errs.oldPrice = 'Старая цена должна быть больше текущей';
    }
    if (!selectedCategoryId) errs.category = 'Выберите категорию';
    if (!city) errs.city = 'Выберите город';
    else if (!geoLoading && geoCities.length > 0 && !geoCities.some((c) => c.name === city)) {
      errs.city = 'Выберите город из списка';
    }
    if (images.length === 0) errs.images = 'Добавьте хотя бы одно фото';
    if (!isValidVideoUrl(videoUrl)) {
      errs.video_url = 'Разрешены YouTube, VK, Rutube, OK, Telegram или загруженное видео';
    }
    if (phone.trim() && !/^[+\d][\d\s()-]{6,}$/.test(phone.trim())) {
      errs.phone = 'Проверьте номер телефона';
    }
    for (const def of attributeDefs) {
      if (!isFieldVisible(def, attributeValues)) continue;
      const value = attributeValues[def.key];
      if (def.is_required && isEmptyValue(value)) {
        errs[`filter_${def.key}`] = `Заполните «${def.label}»`;
        continue;
      }
      if (isEmptyValue(value)) continue;
      if (def.sensitive_kind === 'vin' || def.type === 'vin') {
        const raw = String(value).replace(/[\s-]/g, '').toUpperCase();
        if (!VIN_RE.test(raw)) errs[`filter_${def.key}`] = 'VIN: 17 символов, латиница и цифры';
      } else if (def.sensitive_kind === 'state_number' || def.type === 'state_number') {
        const raw = String(value).replace(/[\s-]/g, '').toUpperCase();
        if (!STATE_NUMBER_RE.test(raw)) errs[`filter_${def.key}`] = 'Проверьте формат государственного номера';
      }

      // Дополнительные правила валидации из сценария.
      const rules = def.validation_rules ?? {};
      if (!errs[`filter_${def.key}`]) {
        const num = Number(Array.isArray(value) ? value[0] : value);
        const min = rules.min != null ? Number(rules.min) : null;
        const max = rules.max != null ? Number(rules.max) : null;
        if (min != null && Number.isFinite(num) && num < min) {
          errs[`filter_${def.key}`] = String(rules.message ?? `Минимальное значение: ${min}`);
        } else if (max != null && Number.isFinite(num) && num > max) {
          errs[`filter_${def.key}`] = String(rules.message ?? `Максимальное значение: ${max}`);
        } else if (typeof rules.pattern === 'string' && typeof value === 'string') {
          try {
            if (!new RegExp(rules.pattern).test(value)) {
              errs[`filter_${def.key}`] = String(rules.message ?? 'Неверный формат значения');
            }
          } catch { /* некорректный regex из админки игнорируем */ }
        }
      }
    }
    return errs;
  }

  const allErrors = collectErrors();
  const stepDone = steps.map((_, i) => Object.keys(pick(allErrors, i)).length === 0);

  function focusFirstInvalid(errs: Record<string, string>) {
    const index = steps.findIndex((_, i) => i < steps.length - 1 && Object.keys(pick(errs, i)).length > 0);
    if (index >= 0) {
      setStep(index);
      setMaxReached((m) => Math.max(m, index));
    }
    scrollToFirstError();
  }

  function validateAll(): boolean {
    const errs = collectErrors();
    setErrors(errs);
    return Object.keys(errs).length === 0;
  }

  function goToStep(index: number) {
    if (index < 0 || index >= steps.length || index > maxReached) return;
    setStep(index);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function goNext() {
    const local = pick(collectErrors(), step);
    if (Object.keys(local).length) {
      setErrors((prev) => ({ ...prev, ...local }));
      toast.error('Заполните обязательные поля этого шага');
      scrollToFirstError();
      return;
    }
    setErrors((prev) => {
      const next = { ...prev };
      Object.keys(local).forEach((key) => delete next[key]);
      return next;
    });
    const nextStep = Math.min(step + 1, steps.length - 1);
    setStep(nextStep);
    setMaxReached((m) => Math.max(m, nextStep));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleSubmit(publishStatus: 'pending' | 'draft', prevalidated = false) {
    if (!user) {
      redirectToAuthCurrent();
      return;
    }
    if (!prevalidated && !validateAll()) {
      toast.error('Проверьте правильность заполнения');
      focusFirstInvalid(collectErrors());
      return;
    }
    if (queryCompanyId && !shopChecked) {
      toast.info('Проверяем магазин, попробуйте ещё раз');
      return;
    }

    setSaving(true);
    const uniqueSlug = `${slugify(title) || 'obyavlenie'}-${Date.now().toString(36)}`;
    const payload: LegacyAnyRecord = {
      title: title.trim(),
      description: description.trim(),
      price: Number(price),
      old_price: oldPrice ? Number(oldPrice) : null,
      currency,
      category_id: selectedCategoryId,
      city,
      district: district.trim() || null,
      images,
      video_url: videoUrl.trim() || '',
      status: publishStatus,
      phone: phone.trim(),
      hide_phone: hidePhone,
      condition,
      type: 'regular',
      scenario_key: schema?.scenario?.scenario_id ?? null,
      scenario_version: schema?.scenario?.version ?? null,
      ...(editId ? {} : {
        company_id: shopContext?.id ?? (accountMode === 'company' ? myCompanyId : null),
      }),
      // Один реестр полей: те же ключи, что используют фильтры и карточка.
      filters: toApiFilters(attributeValues, attributeDefs),
    };

    try {
      const result = editId
        ? await updateListing(editId, payload)
        : await createListing({ ...payload, slug: uniqueSlug });
      if (videoUrl.trim()) {
        try {
          await saveListingVideo(result.id, videoUrl.trim());
        } catch {
          toast.info('Объявление сохранено, но видео не привязалось — проверьте ссылку');
        }
      }
      await deleteDraft(editId ?? null).catch(() => {});
      toast.success(publishStatus === 'draft'
        ? 'Сохранено в черновики'
        : editId ? 'Объявление обновлено' : 'Объявление отправлено на модерацию');

      // Товар магазина: предлагаем сразу разложить его по внутренним
      // категориям витрины. Новый API может отсутствовать — тогда просто
      // уходим на карточку товара.
      const shopCategories = !editId && shopContext
        ? await fetchCompanyCategories(shopContext.id).catch(() => [])
        : [];
      if (shopCategories.length > 0) {
        setCategoryAssignment({
          listingId: result.id,
          slug: result.slug,
          categories: shopCategories,
          selected: shopCategories[0]?.id ?? '',
        });
        return;
      }
      navigate(`/product/${result.slug}`);
    } catch (e: LegacyAny) {
      const fieldErrors = e?.data?.errors;
      if (Array.isArray(fieldErrors) && fieldErrors.length) {
        const mapped = Object.fromEntries(
          fieldErrors.map((item: { key: string; message: string }) => [`filter_${item.key}`, item.message]),
        );
        setErrors((prev) => ({ ...prev, ...mapped }));
        toast.error(fieldErrors[0]?.message ?? 'Проверьте характеристики объявления');
        const target = steps.findIndex((s, i) => {
          const kind = scenarioSteps[i]?.kind ?? s.id;
          return ['details', 'attributes', 'address'].includes(kind);
        });
        const errorStep = target >= 0 ? target : 0;
        setStep(errorStep);
        setMaxReached((m) => Math.max(m, errorStep));
        scrollToFirstError();
      } else if (e?.status === 402 || e?.data?.need_payment) {
        setListingLimitData(e.data);
      } else {
        toast.error(e?.message ?? 'Не удалось сохранить объявление');
      }
    } finally {
      setSaving(false);
    }
  }

  async function finishCategoryAssignment(assign: boolean) {
    if (!categoryAssignment) return;
    if (assign && categoryAssignment.selected) {
      try {
        await setListingCompanyCategory(categoryAssignment.listingId, categoryAssignment.selected);
        toast.success('Категория магазина назначена');
      } catch (err) {
        toast.error(getErrorMessage(err, 'Не удалось назначить категорию'));
      }
    }
    const slug = categoryAssignment.slug;
    setCategoryAssignment(null);
    navigate(`/product/${slug}`);
  }

  function handlePublish() {
    const errs = collectErrors();
    if (Object.keys(errs).length) {
      setErrors(errs);
      toast.error('Проверьте правильность заполнения');
      focusFirstInvalid(errs);
      return;
    }
    void handleSubmit('pending', true);
  }

  async function handleVideoFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setVideoUploading(true);
    try {
      const url = await uploadFile(file);
      setVideoUrl(url);
      setErrors((prev) => { const next = { ...prev }; delete next.video_url; return next; });
      toast.success('Видео загружено');
    } catch {
      toast.error('Не удалось загрузить видео');
    } finally {
      event.target.value = '';
      setVideoUploading(false);
    }
  }

  const priceNumber = Number(price);
  const priceLabel = price && Number.isFinite(priceNumber)
    ? `${new Intl.NumberFormat('ru-RU').format(priceNumber)} ${CURRENCY_SYMBOL[currency] ?? ''}`.trim()
    : '';

  // В предпросмотре не показываем защищённые поля даже продавцу.
  const previewDefs = attributeDefs.filter((d) => !d.sensitive_kind && d.show_in_preview !== false);
  const filterSummary = attributeSummary(previewDefs, attributeValues, dictLabels);
  const hasSensitive = attributeDefs.some((d) => d.sensitive_kind && !isEmptyValue(attributeValues[d.key]));
  const previewSections = buildPreviewSections(schema, attributeValues, dictLabels);

  /** Рендер характеристик шага: по группам сценария либо общий список (legacy). */
  function renderStepFields(stepDef: ScenarioStep | null, allFields: boolean) {
    const groups = groupsForStep(schema, stepDef);
    const fieldsProps = {
      values: attributeValues,
      onChange: (next: AttributeValues) => {
        attributeValuesDirty.current = true;
        setAttributeValues(next);
      },
      errors,
    };
    if (!groups.length) {
      const defs = allFields ? attributeDefs : [];
      if (!defs.length) return null;
      return (
        <div className="ok-wiz-filters">
          {allFields && <h3 className="ok-detail-heading">Параметры</h3>}
          <AttributeFields defs={defs} {...fieldsProps} />
        </div>
      );
    }
    return (
      <div className="ok-wiz-filters">
        {groups.map((group) => {
          const defs = attributeDefs.filter((d) => group.keys.includes(d.key));
          if (!defs.length) return null;
          return (
            <div className="ok-wiz-group" key={group.id}>
              {group.label && <h3 className="ok-detail-heading">{group.label}</h3>}
              {group.description && <p className="ok-muted ok-wiz-group-hint">{group.description}</p>}
              <AttributeFields defs={defs} {...fieldsProps} />
            </div>
          );
        })}
      </div>
    );
  }

  const priceBlock = (
    <>
      <div className="ok-form-row">
        <label className="ok-field" style={{ marginBottom: 0 }}>
          <span>Стоимость <span style={{ color: 'var(--error)' }}>*</span></span>
          <input
            type="number"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="0"
            min={0}
          />
        </label>
        <label className="ok-field" style={{ marginBottom: 0 }}>
          Валюта
          <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
            <option value="RUB">₽ Рубль</option>
            <option value="USD">$ Доллар</option>
            <option value="EUR">€ Евро</option>
          </select>
        </label>
      </div>
      {errors.price && <p className="ok-field-error">{errors.price}</p>}

      <label className="ok-field">
        Старая цена <span className="ok-muted">(необязательно)</span>
        <input
          type="number"
          value={oldPrice}
          onChange={(e) => setOldPrice(e.target.value)}
          placeholder="Например, 15990"
          min={0}
        />
      </label>
      <p className="ok-muted" style={{ fontSize: 12, marginTop: -8 }}>
        Покажем её зачёркнутой рядом с новой ценой, если она больше текущей.
      </p>
      {errors.oldPrice && <p className="ok-field-error">{errors.oldPrice}</p>}

      <div className="ok-wiz-condition">
        <p className="ok-wiz-subtitle">Состояние</p>
        <SegmentedControl
          ariaLabel="Состояние товара"
          value={condition}
          onChange={setCondition}
          columns={3}
          options={[
            { value: '', label: 'Не указано' },
            { value: 'new', label: 'Новое' },
            { value: 'used', label: 'Б/у' },
          ]}
        />
      </div>
    </>
  );

  const loading = !!editId || !hydrated;
  if (loading) {
    return (
      <AppLayout settings={settings} categories={categories} onSearch={() => {}}>
        <div style={{ maxWidth: 860, margin: '0 auto', padding: '24px 0' }}>
          <div className="skeleton" style={{ height: 32, width: 240, borderRadius: 8 }} />
          <div className="skeleton" style={{ height: 220, marginTop: 18, borderRadius: 20 }} />
        </div>
      </AppLayout>
    );
  }

  const currentStep = steps[step] ?? steps[0];
  const currentScenarioStep = scenarioSteps[step] ?? null;
  const currentKind = currentScenarioStep?.kind ?? currentStep.id;
  const stepIndexByKind = (kind: string) => {
    const fromScenario = scenarioSteps.findIndex((s) => s.kind === kind);
    return fromScenario >= 0 ? fromScenario : steps.findIndex((s) => s.id === kind);
  };

  return (
    <>
      <AppLayout settings={settings} categories={categories} onSearch={() => {}}>
        <div className="ok-create">
          <Breadcrumbs items={[{ label: editId ? 'Редактирование' : 'Новое объявление' }]} />

          <div className="ok-page-head ok-wiz-page-head" style={{ marginTop: 6 }}>
            <div>
              <p className="ok-eyebrow">{editId ? 'Редактирование' : 'Новая публикация'}</p>
              <h1>{editId ? 'Редактировать объявление' : 'Подать объявление'}</h1>
              <p>Заполните информацию — после проверки объявление появится в поиске.</p>
              <button
                type="button"
                onClick={() => navigate('/rules')}
                style={{
                  marginTop: 4,
                  padding: 0,
                  border: 0,
                  background: 'none',
                  cursor: 'pointer',
                  fontSize: 12.5,
                  color: 'var(--muted)',
                  textDecoration: 'underline',
                  textUnderlineOffset: 2,
                }}
              >
                Ознакомиться с правилами подачи объявления
              </button>
            </div>
          </div>

          {shopContext && (
            <div className="ok-shop-context">
              <span className="ok-shop-context-icon"><Store size={18} /></span>
              <div className="ok-shop-context-text">
                <strong>Товар будет в магазине «{shopContext.name}»</strong>
                <span>После публикации он появится на витрине вашего магазина.</span>
              </div>
              <button type="button" className="ok-text-btn" onClick={() => navigate('/create')}>
                Подать как физлицо
              </button>
            </div>
          )}

          <WizardStepper
            steps={steps}
            current={step}
            maxReached={maxReached}
            done={stepDone}
            onSelect={goToStep}
          />

          <div className="ok-wiz-layout">
            <div className="ok-wiz-main">
              <section className="ok-panel ok-wiz-card">
                <WizardStepHeader
                  index={step}
                  total={steps.length}
                  Icon={currentStep.Icon}
                  title={currentStep.label}
                  hint={currentStep.hint}
                />

                <div className="ok-wiz-step-body">
                  {/* Категория — произвольная глубина, без жёстких 3 уровней */}
                  {currentKind === 'category' && (
                    <>
                      {aiCategory && categoryChain.length === 0 && (
                        <div className="ok-wiz-ai-hint">
                          <Sparkles size={18} className="ok-wiz-ai-hint-icon" />
                          <div className="ok-wiz-ai-hint-text">
                            <strong>
                              ИИ рекомендует: {aiCategory.path.map((p) => p.name).join(' → ')}
                            </strong>
                            {aiCategory.reason && <small>{aiCategory.reason}</small>}
                          </div>
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ height: 34, padding: '0 14px', fontSize: 12 }}
                            onClick={applyAiCategory}
                          >
                            Выбрать
                          </button>
                        </div>
                      )}
                      <div className="ok-wiz-cat-grid">
                        {topCategories.map((c) => {
                          const Icon = categoryIcon(c.icon);
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => selectCategory(0, c.id)}
                              className={cn('ok-wiz-cat-card', categoryChain[0] === c.id && 'is-selected')}
                            >
                              <span className="ok-wiz-cat-icon"><Icon size={20} /></span>
                              <strong>{c.name}</strong>
                            </button>
                          );
                        })}
                      </div>
                      {errors.category && <p className="ok-field-error">{errors.category}</p>}

                      {categoryChain.map((id, index) => {
                        const options = childrenOf(id);
                        if (!options.length) return null;
                        return (
                          <label className="ok-field" key={`${id}-${index}`} style={{ marginBottom: 0, marginTop: 14 }}>
                            {CATEGORY_LEVEL_LABELS[index + 1] ?? `Уровень ${index + 2}`}
                            <select
                              value={categoryChain[index + 1] ?? ''}
                              onChange={(e) => selectCategory(index + 1, e.target.value)}
                            >
                              <option value="">Без уточнения</option>
                              {options.map((c) => (
                                <option key={c.id} value={c.id}>{c.name}</option>
                              ))}
                            </select>
                          </label>
                        );
                      })}
                      {categoryPath && (
                        <div className="ok-wiz-selected-path">
                          <span>Выбрано:</span> {categoryPath}
                        </div>
                      )}
                    </>
                  )}

                  {/* Фото и видео + категорийные рекомендации сценария */}
                  {currentKind === 'photos' && (
                    <>
                      <p className="ok-wiz-lead">До 10 фотографий. Первое фото будет главным.</p>
                      {(schema?.photo_rules?.length ?? 0) > 0 && (
                        <div className="ok-wiz-photo-rules">
                          <p className="ok-wiz-subtitle">Рекомендуемые снимки</p>
                          <ul>
                            {schema!.photo_rules!.map((rule) => (
                              <li key={rule.id}>
                                <span className={cn('ok-wiz-photo-rule-mark', rule.is_required && 'is-required')}>
                                  {rule.is_required ? '!' : rule.is_primary ? '★' : '•'}
                                </span>
                                <span>
                                  <strong>{rule.title}</strong>
                                  {rule.description && <small>{rule.description}</small>}
                                  {rule.tip && <small className="ok-muted">{rule.tip}</small>}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      <ImageUpload images={images} onChange={setImages} maxImages={10} />
                      {errors.images && <p className="ok-field-error">{errors.images}</p>}
                      <div className="ok-wiz-divider" />
                      <label className="ok-field" style={{ marginBottom: 0 }}>
                        Ссылка на видео (необязательно)
                        <input
                          type="url"
                          value={videoUrl}
                          onChange={(e) => setVideoUrl(e.target.value)}
                          placeholder="https://www.youtube.com/watch?v=… или /uploads/video.mp4"
                        />
                      </label>
                      {errors.video_url && <p className="ok-field-error">{errors.video_url}</p>}
                      <label className="ok-field ok-cls-file-field" style={{ marginBottom: 0 }}>
                        <span><Video size={15} /> Загрузить видео файлом</span>
                        <input
                          type="file"
                          accept="video/mp4,video/webm,video/quicktime,video/*"
                          disabled={videoUploading}
                          onChange={(e) => void handleVideoFile(e)}
                        />
                        <small className="ok-muted">
                          {videoUploading ? 'Загрузка…' : 'MP4, WebM или MOV до 500 МБ. Файл сохранится в медиа объявления.'}
                        </small>
                      </label>
                    </>
                  )}

                  {/* Заголовок и описание */}
                  {currentKind === 'content' && (
                    <>
                      <label className="ok-field">
                        <span>Название объявления <span style={{ color: 'var(--error)' }}>*</span></span>
                        <input
                          type="text"
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          placeholder="Например: iPhone 15 Pro 256GB"
                          maxLength={100}
                        />
                      </label>
                      <div className="ok-counter-row">
                        {errors.title ? <span className="ok-field-error">{errors.title}</span> : <span />}
                        <span className="ok-muted">{title.length}/100</span>
                      </div>

                      <label className="ok-field" style={{ marginBottom: 0 }}>
                        <span>Описание <span style={{ color: 'var(--error)' }}>*</span></span>
                        <textarea
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          placeholder="Подробно опишите товар или услугу: состояние, характеристики, причины продажи…"
                          rows={7}
                        />
                      </label>
                      {errors.description && <p className="ok-field-error">{errors.description}</p>}
                      <button
                        type="button"
                        className="btn btn-tonal"
                        onClick={() => void generateWithAi()}
                        disabled={aiTextBusy}
                        style={{ marginTop: 14 }}
                      >
                        <Sparkles size={16} />
                        {aiTextBusy ? 'ИИ пишет…' : 'Сгенерировать текст с ИИ'}
                      </button>
                      <p className="ok-muted" style={{ fontSize: 12, marginTop: 6 }}>
                        ИИ улучшит название и описание по вашим словам. Проверьте результат перед публикацией.
                      </p>
                    </>
                  )}

                  {/* Legacy-шаг: единый реестр характеристик + цена */}
                  {currentKind === 'details' && (
                    <>
                      {renderStepFields(currentScenarioStep, true)}
                      <div className="ok-wiz-divider" />
                      {priceBlock}
                    </>
                  )}

                  {/* Сценарные шаги характеристик и адреса */}
                  {(currentKind === 'attributes' || currentKind === 'address') && (
                    <>
                      {renderStepFields(currentScenarioStep, false)}
                    </>
                  )}

                  {/* Отдельный шаг цены */}
                  {currentKind === 'price' && <>{priceBlock}</>}

                  {/* Город и контакты */}
                  {currentKind === 'contacts' && (
                    <>
                      <div className="ok-form-row">
                        <div className="ok-field" style={{ marginBottom: 0 }}>
                          <span>Город <span style={{ color: 'var(--error)' }}>*</span></span>
                          <RegionCityPicker value={city} onChange={(c) => setCity(c)} placeholder="Выберите город" />
                        </div>
                        <label className="ok-field" style={{ marginBottom: 0 }}>
                          Район (необязательно)
                          <input
                            type="text"
                            value={district}
                            onChange={(e) => setDistrict(e.target.value)}
                            placeholder="Например: Центральный"
                          />
                        </label>
                      </div>
                      {errors.city && <p className="ok-field-error">{errors.city}</p>}

                      <div className="ok-wiz-divider" />
                      <label className="ok-field">
                        Телефон
                        <input
                          type="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="+7 900 000-00-00"
                        />
                      </label>
                      {errors.phone && <p className="ok-field-error">{errors.phone}</p>}
                      <label className="ok-check-field">
                        <input
                          type="checkbox"
                          checked={hidePhone}
                          onChange={(e) => setHidePhone(e.target.checked)}
                        />
                        <span>Скрыть телефон (показывать только в чате)</span>
                      </label>
                    </>
                  )}

                  {/* Проверка: структурированный предпросмотр по секциям сценария */}
                  {currentKind === 'review' && (
                    <div className="ok-wiz-review">
                      <WizardReviewHead />
                      <div className="ok-wiz-review-photos">
                        {images.slice(0, 5).map((src, i) => (
                          <img key={`${src}-${i}`} src={src} alt={`Фото ${i + 1}`} />
                        ))}
                      </div>
                      <WizardSummaryRow label="Категория" value={categoryPath} onEdit={() => goToStep(stepIndexByKind('category'))} />
                      <WizardSummaryRow label="Название" value={title} onEdit={() => goToStep(stepIndexByKind('content'))} />
                      <WizardSummaryRow label="Описание" value={description} onEdit={() => goToStep(stepIndexByKind('content'))} />
                      <WizardSummaryRow
                        label="Фотографии"
                        value={images.length ? `${images.length} шт.` : ''}
                        onEdit={() => goToStep(stepIndexByKind('photos'))}
                      />
                      {videoUrl && <WizardSummaryRow label="Видео" value={videoUrl} onEdit={() => goToStep(stepIndexByKind('photos'))} />}
                      <WizardSummaryRow
                        label="Цена"
                        value={priceLabel}
                        onEdit={() => {
                          const idx = stepIndexByKind('price');
                          goToStep(idx >= 0 ? idx : stepIndexByKind('details'));
                        }}
                      />

                      {previewSections.length > 0 ? (
                        <div className="ok-wiz-preview-sections">
                          {previewSections.map((section) => (
                            <section className="ok-wiz-preview-section" key={section.id}>
                              <h3>{section.title}</h3>
                              {section.rows.map((row) => (
                                <WizardSummaryRow
                                  key={row.key}
                                  label={row.label}
                                  value={row.value}
                                  onEdit={() => {
                                    const def = attributeDefs.find((d) => d.key === row.key);
                                    const idx = def?.step_id
                                      ? steps.findIndex((s) => s.id === def.step_id)
                                      : -1;
                                    goToStep(idx >= 0 ? idx : stepIndexByKind('attributes') >= 0 ? stepIndexByKind('attributes') : stepIndexByKind('details'));
                                  }}
                                />
                              ))}
                            </section>
                          ))}
                        </div>
                      ) : (
                        filterSummary && <WizardSummaryRow label="Характеристики" value={filterSummary} onEdit={() => goToStep(stepIndexByKind('details'))} />
                      )}

                      {hasSensitive && (
                        <WizardSummaryRow label="Защищённые поля" value="VIN / госномер заполнены и будут скрыты от покупателей" onEdit={() => goToStep(stepIndexByKind('details'))} />
                      )}
                      <WizardSummaryRow
                        label="Город и район"
                        value={[city, district].filter(Boolean).join(', ')}
                        onEdit={() => goToStep(stepIndexByKind('contacts'))}
                      />
                      <WizardSummaryRow
                        label="Контакты"
                        value={phone ? `${phone}${hidePhone ? ' · скрыт в объявлении' : ''}` : ''}
                        onEdit={() => goToStep(stepIndexByKind('contacts'))}
                      />
                      <div className="ok-safety">
                        <div className="ok-safety-head">
                          <AlertTriangle size={17} />
                          <strong>Правила публикации</strong>
                        </div>
                        <p className="ok-muted" style={{ fontSize: 12.5, lineHeight: 1.6 }}>
                          После отправки объявление проходит модерацию и появится на сайте после одобрения администратором.{' '}
                          {settings?.rules ?? 'Соблюдайте правила площадки. Запрещён спам, обман и незаконные товары.'}
                        </p>
                        <button
                          type="button"
                          onClick={() => navigate('/rules')}
                          style={{
                            marginTop: 6,
                            padding: 0,
                            border: 0,
                            background: 'none',
                            cursor: 'pointer',
                            fontSize: 12,
                            color: 'var(--primary)',
                          }}
                        >
                          Подробные правила и запрещённые товары →
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <WizardActions
                  index={step}
                  total={steps.length}
                  saving={saving}
                  onBack={() => goToStep(step - 1)}
                  onNext={goNext}
                  onPublish={handlePublish}
                  onDraft={() => void handleSubmit('draft')}
                />
              </section>
            </div>

            <aside className="ok-wiz-aside">
              <WizardPreview
                data={{
                  images,
                  title,
                  description,
                  priceLabel,
                  city,
                  categoryPath,
                  conditionLabel: CONDITION_LABEL[condition] ?? '',
                  summary: filterSummary,
                  videoUrl,
                }}
              />
              <WizardChecklist
                steps={steps}
                current={step}
                done={stepDone}
                onSelect={goToStep}
              />
              <WizardTips />
            </aside>
          </div>
        </div>
      </AppLayout>

      {/* Listing limits modal */}
      <OkModal open={!!listingLimitData} onClose={() => setListingLimitData(null)} title="Лимит объявлений">
        <div className="ok-error" style={{ marginBottom: 16 }}>
          <AlertTriangle size={17} />
          <span>{listingLimitData?.error ?? 'Достигнут лимит объявлений по вашему тарифу.'}</span>
        </div>
        {listingLimitData?.price != null && (
          <p className="ok-muted" style={{ fontSize: 13.5, marginBottom: 8 }}>
            Стоимость дополнительного объявления:{' '}
            <b style={{ color: 'var(--primary)' }}>{listingLimitData.price} ₽</b>
          </p>
        )}
        {listingLimitData?.free_remaining === 0 && (
          <p className="ok-muted" style={{ fontSize: 13.5, marginBottom: 8 }}>
            Бесплатных объявлений в этом месяце: <b style={{ color: 'var(--error)' }}>0</b>
          </p>
        )}
        <div className="ok-form-actions">
          <button type="button" onClick={() => setListingLimitData(null)} className="btn btn-tonal">Закрыть</button>
          <button
            type="button"
            onClick={() => { setListingLimitData(null); navigate('/wallet'); }}
            className="btn btn-primary"
          >
            <Wallet size={16} /> Пополнить баланс
          </button>
        </div>
      </OkModal>

      {/* Категория магазина сразу после создания товара */}
      <OkModal
        open={!!categoryAssignment}
        onClose={() => void finishCategoryAssignment(false)}
        title="Категория в магазине"
      >
        <p className="ok-modal-copy">
          Товар создан. Выберите внутреннюю категорию магазина — она появится на витрине
          в соответствующем разделе. Этот шаг можно пропустить.
        </p>
        {categoryAssignment && (
          <label className="ok-field" style={{ marginBottom: 16 }}>
            Категория магазина
            <select value={categoryAssignment.selected}
              onChange={(e) => setCategoryAssignment((prev) =>
                prev ? { ...prev, selected: e.target.value } : prev)}>
              {categoryAssignment.categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
        )}
        <div className="ok-form-actions">
          <button type="button" className="btn btn-tonal"
            onClick={() => void finishCategoryAssignment(false)}>
            Пропустить
          </button>
          <button type="button" className="btn btn-primary"
            onClick={() => void finishCategoryAssignment(true)}>
            Назначить и открыть товар
          </button>
        </div>
      </OkModal>
    </>
  );
}
