import type { LegacyAny, LegacyAnyRecord } from '@/lib/legacyTypes';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from '@/components/Toast';
import { adminClassification } from '@/features/classification/api';
import { AdminScenarioBuilder } from './AdminScenarioBuilder';

type Row = LegacyAnyRecord;

interface Overview {
  categories: number;
  dicts: number;
  dict_items: number;
  attributes: number;
  category_list: Row[];
  dict_list: Row[];
  item_list: Row[];
  attribute_list: Row[];
}

type Tab = 'overview' | 'categories' | 'dicts' | 'items' | 'attributes' | 'scenarios';

interface AdminLevel {
  key: string;
  label: string;
  dict: string;
  required: boolean;
  dependsText: string;
}

const ATTR_TYPES = [
  'select', 'multiselect', 'number', 'range', 'checkbox', 'switch', 'text',
  'date', 'dictionary', 'color', 'vin', 'state_number', 'address', 'coordinates',
];

const ENTITY_KINDS = ['brand', 'model', 'generation', 'modification', 'body_type', 'color', 'memory', 'custom'];

const EMPTY_DICT = {
  id: '', key: '', name: '', entity_kind: 'custom', sort_order: 0, is_global: true,
};
const EMPTY_ITEM = {
  id: '', dict_id: '', parent_id: '', name: '', code: '', aliases: '', sort_order: 0,
};
const EMPTY_ATTR = {
  id: '', category_id: '', key: '', label: '', type: 'select', dict_id: '',
  options: '', unit: '', placeholder: '', min_value: '', max_value: '', sort_order: 0,
  is_required: false, is_filterable: true, show_in_form: true, show_in_card: true,
  is_sortable: false, depends_on: '[]', sensitive_kind: '', scope: 'category',
  // Сценарные метаданные — те же колонки category_filters, без второго реестра.
  field_group: '', step_id: '', preview_slot: '', card_priority: 0,
  show_in_preview: true, default_value: '',
  visibility_condition: '{}', validation_rules: '{}',
};

function errText(e: LegacyAny, fallback: string): string {
  return e?.data?.error ?? e?.message ?? fallback;
}

function optionsFromText(text: string): Array<{ value: string; label: string }> {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const idx = line.indexOf('=');
      if (idx > 0) return { value: line.slice(0, idx).trim(), label: line.slice(idx + 1).trim() };
      return { value: line, label: line };
    });
}

function optionsToText(options: unknown): string {
  if (!Array.isArray(options)) return '';
  return options
    .map((o) => (o && typeof o === 'object' ? `${(o as LegacyAny).value ?? ''}=${(o as LegacyAny).label ?? ''}` : String(o)))
    .join('\n');
}

function jsonFromText<T>(text: string, fallback: T): T {
  try {
    const parsed = JSON.parse(text || 'null');
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function jsonToText(value: unknown): string {
  if (value == null) return '[]';
  try {
    return JSON.stringify(value);
  } catch {
    return '[]';
  }
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** JSON-поле формы: пустое значение → fallback, некорректное — явная ошибка. */
function parsedField(text: string, label: string, kind: 'object' | 'array'): LegacyAny {
  const raw = String(text ?? '').trim();
  if (!raw) return kind === 'array' ? [] : {};
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error(`Поле «${label}» должно быть корректным JSON`);
  }
  if (kind === 'array' && !Array.isArray(value)) {
    throw new Error(`Поле «${label}» должно быть массивом JSON`);
  }
  if (kind === 'object' && (!value || typeof value !== 'object' || Array.isArray(value))) {
    throw new Error(`Поле «${label}» должно быть объектом JSON`);
  }
  return value;
}

/** default_value может быть как JSON (число, объект), так и простой строкой. */
function defaultValueFromText(text: string): unknown {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function defaultValueToText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

/**
 * Административный конструктор единой классификации.
 * Все изменения идут через /api/classification/admin/*; удаление заменено
 * архивированием, поэтому старые объявления не теряют подписи характеристик.
 */
export function AdminClassification() {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('overview');
  const [levels, setLevels] = useState<Record<string, AdminLevel[]>>({});
  const [dictForm, setDictForm] = useState({ ...EMPTY_DICT });
  const [itemForm, setItemForm] = useState({ ...EMPTY_ITEM });
  const [attrForm, setAttrForm] = useState({ ...EMPTY_ATTR });
  const [itemDictFilter, setItemDictFilter] = useState('');
  const [attrCategoryFilter, setAttrCategoryFilter] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const overview = await adminClassification.overview() as Overview;
      setData(overview);
      const nextLevels: Record<string, AdminLevel[]> = {};
      for (const cat of overview.category_list ?? []) {
        nextLevels[cat.id] = (Array.isArray(cat.levels) ? cat.levels : []).map((level: Row) => ({
          key: String(level.key ?? ''),
          label: String(level.label ?? ''),
          dict: String(level.dict ?? ''),
          required: !!level.required,
          dependsText: jsonToText(level.depends_on ?? []),
        }));
      }
      setLevels(nextLevels);
    } catch (e: LegacyAny) {
      toast.error(errText(e, 'Не удалось загрузить классификацию'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const categoryList = useMemo(() => data?.category_list ?? [], [data]);
  const dictList = useMemo(() => data?.dict_list ?? [], [data]);
  const itemList = useMemo(() => data?.item_list ?? [], [data]);
  const attrList = data?.attribute_list ?? [];

  const dictById = useMemo(() => new Map(dictList.map((d: Row) => [String(d.id), d])), [dictList]);
  const categoryById = useMemo(
    () => new Map(categoryList.map((c: Row) => [String(c.id), c])),
    [categoryList],
  );
  const itemById = useMemo(() => new Map(itemList.map((i: Row) => [String(i.id), i])), [itemList]);

  const visibleItems = itemDictFilter
    ? itemList.filter((i: Row) => String(i.dict_id) === itemDictFilter)
    : itemList;
  const visibleAttrs = attrCategoryFilter
    ? attrList.filter((a: Row) => String(a.category_id) === attrCategoryFilter)
    : attrList;

  function setLevel(categoryId: string, index: number, patch: Partial<AdminLevel>) {
    setLevels((prev) => ({
      ...prev,
      [categoryId]: (prev[categoryId] ?? []).map((row, i) => (i === index ? { ...row, ...patch } : row)),
    }));
  }

  async function saveLevels(category: Row) {
    const rows = levels[category.id] ?? [];
    if (rows.some((r) => !r.key.trim() || !r.label.trim())) {
      toast.error('У каждого уровня нужны ключ и название');
      return;
    }
    try {
      await adminClassification.saveLevels(category.id, rows.map((r) => ({
        key: r.key.trim(),
        label: r.label.trim(),
        dict: r.dict || null,
        required: r.required,
        depends_on: jsonFromText(r.dependsText, []),
      })));
      toast.success('Уровни категории сохранены');
      await load();
    } catch (e: LegacyAny) {
      toast.error(errText(e, 'Не удалось сохранить уровни'));
    }
  }

  async function saveDict() {
    if (!dictForm.key.trim() || !dictForm.name.trim()) {
      toast.error('Ключ и название справочника обязательны');
      return;
    }
    const payload = {
      key: dictForm.key.trim(),
      name: dictForm.name.trim(),
      entity_kind: dictForm.entity_kind,
      sort_order: num(dictForm.sort_order),
      is_global: !!dictForm.is_global,
    };
    try {
      if (dictForm.id) await adminClassification.updateDict(dictForm.id, payload);
      else await adminClassification.createDict(payload);
      toast.success('Справочник сохранён');
      setDictForm({ ...EMPTY_DICT });
      await load();
    } catch (e: LegacyAny) {
      toast.error(errText(e, 'Не удалось сохранить справочник'));
    }
  }

  async function archiveDict(row: Row) {
    if (!window.confirm(`Архивировать справочник «${row.name}»?`)) return;
    try {
      await adminClassification.archiveDict(row.id);
      toast.success('Справочник архивирован');
      await load();
    } catch (e: LegacyAny) {
      toast.error(errText(e, 'Не удалось архивировать справочник'));
    }
  }

  async function saveItem() {
    if (!itemForm.dict_id || !itemForm.name.trim()) {
      toast.error('Выберите справочник и укажите название');
      return;
    }
    const payload = {
      name: itemForm.name.trim(),
      parent_id: itemForm.parent_id || null,
      code: itemForm.code.trim() || null,
      aliases: itemForm.aliases.split(',').map((v) => v.trim()).filter(Boolean),
      sort_order: num(itemForm.sort_order),
    };
    try {
      if (itemForm.id) await adminClassification.updateItem(itemForm.id, payload);
      else await adminClassification.createItem(itemForm.dict_id, payload);
      toast.success('Значение справочника сохранено');
      setItemDictFilter(itemForm.dict_id);
      setItemForm({ ...EMPTY_ITEM, dict_id: itemForm.dict_id });
      await load();
    } catch (e: LegacyAny) {
      toast.error(errText(e, 'Не удалось сохранить значение'));
    }
  }

  async function archiveItem(row: Row) {
    if (!window.confirm(`Архивировать значение «${row.name}»?`)) return;
    try {
      await adminClassification.archiveItem(row.id);
      toast.success('Значение архивировано');
      await load();
    } catch (e: LegacyAny) {
      toast.error(errText(e, 'Не удалось архивировать значение'));
    }
  }

  async function saveAttribute() {
    if (!attrForm.category_id || !attrForm.key.trim() || !attrForm.label.trim()) {
      toast.error('Укажите категорию, ключ и название поля');
      return;
    }
    if (attrForm.type === 'dictionary' && !attrForm.dict_id) {
      toast.error('Для справочника выберите dict_id');
      return;
    }
    let payload: LegacyAnyRecord;
    try {
      payload = {
        category_id: attrForm.category_id,
        key: attrForm.key.trim(),
        label: attrForm.label.trim(),
        type: attrForm.type,
        dict_id: attrForm.dict_id || null,
        options: optionsFromText(attrForm.options),
        unit: attrForm.unit.trim() || null,
        placeholder: attrForm.placeholder.trim() || null,
        min_value: attrForm.min_value === '' ? null : num(attrForm.min_value),
        max_value: attrForm.max_value === '' ? null : num(attrForm.max_value),
        sort_order: num(attrForm.sort_order),
        is_required: !!attrForm.is_required,
        is_filterable: !!attrForm.is_filterable,
        show_in_form: !!attrForm.show_in_form,
        show_in_card: !!attrForm.show_in_card,
        is_sortable: !!attrForm.is_sortable,
        depends_on: parsedField(attrForm.depends_on, 'Зависимости', 'array'),
        sensitive_kind: attrForm.sensitive_kind || null,
        scope: attrForm.scope,
        field_group: attrForm.field_group.trim() || null,
        step_id: attrForm.step_id.trim() || null,
        preview_slot: attrForm.preview_slot.trim() || null,
        card_priority: num(attrForm.card_priority),
        show_in_preview: !!attrForm.show_in_preview,
        default_value: defaultValueFromText(attrForm.default_value),
        visibility_condition: parsedField(attrForm.visibility_condition, 'Условие видимости', 'object'),
        validation_rules: parsedField(attrForm.validation_rules, 'Правила проверки', 'object'),
      };
    } catch (e: LegacyAny) {
      toast.error(e?.message ?? 'Неверный JSON в сценарных полях');
      return;
    }
    try {
      if (attrForm.id) await adminClassification.updateAttribute(attrForm.id, payload);
      else await adminClassification.createAttribute(payload);
      toast.success('Характеристика сохранена');
      setAttrForm({ ...EMPTY_ATTR, category_id: attrForm.category_id });
      setAttrCategoryFilter(attrForm.category_id);
      await load();
    } catch (e: LegacyAny) {
      toast.error(errText(e, 'Не удалось сохранить характеристику'));
    }
  }

  async function archiveAttribute(row: Row) {
    if (!window.confirm(`Архивировать поле «${row.label}»?`)) return;
    try {
      await adminClassification.archiveAttribute(row.id);
      toast.success('Поле архивировано');
      await load();
    } catch (e: LegacyAny) {
      toast.error(errText(e, 'Не удалось архивировать поле'));
    }
  }

  if (loading && !data) {
    return <div className="ok-cls-admin-card">Загрузка классификации…</div>;
  }

  const tabs: Array<{ key: Tab; label: string }> = [
    { key: 'overview', label: 'Обзор' },
    { key: 'categories', label: 'Уровни категорий' },
    { key: 'dicts', label: 'Справочники' },
    { key: 'items', label: 'Значения' },
    { key: 'attributes', label: 'Характеристики' },
    { key: 'scenarios', label: 'Сценарии публикации' },
  ];

  return (
    <div className="ok-cls-admin-wrap">
      <div className="ok-cls-admin-head">
        <div>
          <h2>Конструктор классификации</h2>
          <p style={{ color: 'var(--muted)', fontSize: 12, marginTop: 4 }}>
            Один реестр полей и сценариев для публикации, каталога, фильтров и карточек.
          </p>
        </div>
        <button type="button" className="btn btn-tonal" onClick={() => void load()}>
          Обновить
        </button>
      </div>

      <div className="ok-cls-admin-tabs">
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`ok-cls-admin-tab ${tab === item.key ? 'is-active' : ''}`}
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="ok-cls-admin-grid">
          <StatCard label="Категории" value={data?.categories} />
          <StatCard label="Справочники" value={data?.dicts} />
          <StatCard label="Значения справочников" value={data?.dict_items} />
          <StatCard label="Характеристики" value={data?.attributes} />
        </div>
      )}

      {tab === 'categories' && (
        <div className="ok-cls-admin-list">
          {categoryList.length === 0 && <div className="ok-cls-admin-empty">Категории не найдены</div>}
          {categoryList.map((cat: Row) => {
            const rows = levels[cat.id] ?? [];
            return (
              <div className="ok-cls-admin-card" key={cat.id}>
                <div className="ok-cls-admin-head">
                  <div>
                    <h3>
                      {cat.name}{' '}
                      {cat.is_archived && <span className="ok-cls-admin-badge">архив</span>}
                    </h3>
                    <div style={{ color: 'var(--muted)', fontSize: 11 }}>
                      {cat.slug} · глубина {num(cat.depth)} · {cat.path || 'путь не построен'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="ok-cls-admin-tab"
                    onClick={() => void saveLevels(cat)}
                  >
                    Сохранить уровни
                  </button>
                </div>
                <div className="ok-cls-admin-list" style={{ marginTop: 12 }}>
                  {rows.map((level, index) => (
                    <div className="ok-cls-admin-level" key={`${cat.id}-${index}`}>
                      <label>
                        Ключ
                        <input
                          value={level.key}
                          onChange={(e) => setLevel(cat.id, index, { key: e.target.value })}
                          placeholder="brand"
                        />
                      </label>
                      <label>
                        Название
                        <input
                          value={level.label}
                          onChange={(e) => setLevel(cat.id, index, { label: e.target.value })}
                          placeholder="Марка"
                        />
                      </label>
                      <label>
                        Справочник
                        <select
                          value={level.dict}
                          onChange={(e) => setLevel(cat.id, index, { dict: e.target.value })}
                        >
                          <option value="">Без справочника</option>
                          {dictList.map((d: Row) => (
                            <option key={d.id} value={d.key}>{d.name}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span>
                          <input
                            type="checkbox"
                            checked={level.required}
                            onChange={(e) => setLevel(cat.id, index, { required: e.target.checked })}
                          /> Обязательно
                        </span>
                      </label>
                      <label>
                        Зависит от
                        <input
                          value={level.dependsText}
                          onChange={(e) => setLevel(cat.id, index, { dependsText: e.target.value })}
                          placeholder='[{"key":"brand"}]'
                        />
                      </label>
                      <button
                        type="button"
                        className="ok-cls-admin-tab"
                        onClick={() => setLevels((prev) => ({
                          ...prev,
                          [cat.id]: (prev[cat.id] ?? []).filter((_, i) => i !== index),
                        }))}
                        aria-label="Удалить уровень из черновика"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="ok-cls-admin-tab"
                    style={{ alignSelf: 'flex-start' }}
                    onClick={() => setLevels((prev) => ({
                      ...prev,
                      [cat.id]: [...(prev[cat.id] ?? []), {
                        key: '', label: '', dict: '', required: false, dependsText: '[]',
                      }],
                    }))}
                  >
                    + Добавить уровень
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'dicts' && (
        <>
          <div className="ok-cls-admin-card">
            <h3>{dictForm.id ? 'Редактировать справочник' : 'Новый справочник'}</h3>
            <div className="ok-cls-admin-form" style={{ marginTop: 12 }}>
              <label>Ключ (стабильный)
                <input
                  value={dictForm.key}
                  disabled={!!dictForm.id}
                  onChange={(e) => setDictForm({ ...dictForm, key: e.target.value })}
                  placeholder="car_brand"
                />
              </label>
              <label>Название
                <input
                  value={dictForm.name}
                  onChange={(e) => setDictForm({ ...dictForm, name: e.target.value })}
                  placeholder="Марки автомобилей"
                />
              </label>
              <label>Тип сущности
                <select
                  value={dictForm.entity_kind}
                  onChange={(e) => setDictForm({ ...dictForm, entity_kind: e.target.value })}
                >
                  {ENTITY_KINDS.map((kind) => <option key={kind} value={kind}>{kind}</option>)}
                </select>
              </label>
              <label>Порядок
                <input
                  type="number"
                  value={dictForm.sort_order}
                  onChange={(e) => setDictForm({ ...dictForm, sort_order: num(e.target.value) })}
                />
              </label>
              <div className="ok-cls-admin-checks">
                <label>
                  <input
                    type="checkbox"
                    checked={dictForm.is_global}
                    onChange={(e) => setDictForm({ ...dictForm, is_global: e.target.checked })}
                  /> Общий для категорий
                </label>
              </div>
              <div className="ok-cls-admin-actions">
                <button type="button" className="btn btn-primary" onClick={() => void saveDict()}>
                  Сохранить
                </button>
                <button
                  type="button"
                  className="btn btn-tonal"
                  onClick={() => setDictForm({ ...EMPTY_DICT })}
                >
                  Очистить
                </button>
              </div>
            </div>
          </div>
          <div className="ok-cls-admin-list">
            {dictList.map((d: Row) => (
              <div className="ok-cls-admin-row" key={d.id}>
                <div className="ok-cls-admin-row-main">
                  <strong>{d.name} {d.is_archived && <span className="ok-cls-admin-badge">архив</span>}</strong>
                  <small>{d.key} · {d.entity_kind} · порядок {num(d.sort_order)}</small>
                </div>
                <button
                  type="button"
                  className="ok-cls-admin-tab"
                  onClick={() => setDictForm({
                    id: d.id, key: d.key, name: d.name, entity_kind: d.entity_kind,
                    sort_order: num(d.sort_order), is_global: !!d.is_global,
                  })}
                >
                  Изменить
                </button>
                {!d.is_archived && (
                  <button type="button" className="ok-cls-admin-tab" onClick={() => void archiveDict(d)}>
                    Архивировать
                  </button>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      {tab === 'items' && (
        <>
          <div className="ok-cls-admin-card">
            <h3>{itemForm.id ? 'Редактировать значение' : 'Новое значение справочника'}</h3>
            <div className="ok-cls-admin-form" style={{ marginTop: 12 }}>
              <label>Справочник
                <select
                  value={itemForm.dict_id}
                  onChange={(e) => setItemForm({ ...EMPTY_ITEM, dict_id: e.target.value })}
                >
                  <option value="">Выберите справочник</option>
                  {dictList.map((d: Row) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
              </label>
              <label>Родитель
                <select
                  value={itemForm.parent_id}
                  onChange={(e) => setItemForm({ ...itemForm, parent_id: e.target.value })}
                >
                  <option value="">Корневое значение</option>
                  {itemList
                    .filter((i: Row) => String(i.dict_id) === itemForm.dict_id && String(i.id) !== itemForm.id)
                    .map((i: Row) => (
                      <option key={i.id} value={i.id}>
                        {dictById.get(String(i.dict_id))?.name ?? ''}: {i.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>Название
                <input
                  value={itemForm.name}
                  onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })}
                  placeholder="LADA"
                />
              </label>
              <label>Код
                <input
                  value={itemForm.code}
                  onChange={(e) => setItemForm({ ...itemForm, code: e.target.value })}
                  placeholder="lada"
                />
              </label>
              <label>Алиасы (через запятую)
                <input
                  value={itemForm.aliases}
                  onChange={(e) => setItemForm({ ...itemForm, aliases: e.target.value })}
                  placeholder="Лада, LADA"
                />
              </label>
              <label>Порядок
                <input
                  type="number"
                  value={itemForm.sort_order}
                  onChange={(e) => setItemForm({ ...itemForm, sort_order: num(e.target.value) })}
                />
              </label>
              <div className="ok-cls-admin-actions">
                <button type="button" className="btn btn-primary" onClick={() => void saveItem()}>
                  Сохранить
                </button>
                <button
                  type="button"
                  className="btn btn-tonal"
                  onClick={() => setItemForm({ ...EMPTY_ITEM, dict_id: itemDictFilter })}
                >
                  Очистить
                </button>
              </div>
            </div>
          </div>

          <div className="ok-cls-admin-card">
            <div className="ok-cls-admin-head">
              <h3>Значения</h3>
              <select
                value={itemDictFilter}
                onChange={(e) => setItemDictFilter(e.target.value)}
                style={{
                  minWidth: 220, padding: '8px 10px', border: '1px solid var(--outline)',
                  borderRadius: 10, background: 'var(--low)', color: 'var(--text)',
                }}
              >
                <option value="">Все справочники</option>
                {dictList.map((d: Row) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </div>
            <div className="ok-cls-admin-list" style={{ marginTop: 12 }}>
              {visibleItems.length === 0 && <div className="ok-cls-admin-empty">Значений нет</div>}
              {visibleItems.map((i: Row) => (
                <div className="ok-cls-admin-row" key={i.id}>
                  <div className="ok-cls-admin-row-main">
                    <strong>{i.name} {i.is_archived && <span className="ok-cls-admin-badge">архив</span>}</strong>
                    <small>
                      {dictById.get(String(i.dict_id))?.name ?? i.dict_id}
                      {i.parent_id ? ` → ${itemById.get(String(i.parent_id))?.name ?? i.parent_id}` : ''}
                      {i.code ? ` · ${i.code}` : ''}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="ok-cls-admin-tab"
                    onClick={() => setItemForm({
                      id: i.id,
                      dict_id: String(i.dict_id),
                      parent_id: i.parent_id ?? '',
                      name: i.name,
                      code: i.code ?? '',
                      aliases: Array.isArray(i.aliases) ? i.aliases.join(', ') : '',
                      sort_order: num(i.sort_order),
                    })}
                  >
                    Изменить
                  </button>
                  {!i.is_archived && (
                    <button type="button" className="ok-cls-admin-tab" onClick={() => void archiveItem(i)}>
                      Архивировать
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {tab === 'attributes' && (
        <>
          <div className="ok-cls-admin-card">
            <h3>{attrForm.id ? 'Редактировать характеристику' : 'Новая характеристика'}</h3>
            <div className="ok-cls-admin-form" style={{ marginTop: 12 }}>
              <label>Категория
                <select
                  value={attrForm.category_id}
                  onChange={(e) => setAttrForm({ ...attrForm, category_id: e.target.value })}
                >
                  <option value="">Выберите категорию</option>
                  {categoryList.map((c: Row) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </label>
              <label>Ключ (стабильный)
                <input
                  value={attrForm.key}
                  disabled={!!attrForm.id}
                  onChange={(e) => setAttrForm({ ...attrForm, key: e.target.value })}
                  placeholder="brand"
                />
              </label>
              <label>Название
                <input
                  value={attrForm.label}
                  onChange={(e) => setAttrForm({ ...attrForm, label: e.target.value })}
                  placeholder="Марка"
                />
              </label>
              <label>Тип поля
                <select
                  value={attrForm.type}
                  onChange={(e) => setAttrForm({ ...attrForm, type: e.target.value })}
                >
                  {ATTR_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                </select>
              </label>
              <label>Справочник (для dictionary)
                <select
                  value={attrForm.dict_id}
                  onChange={(e) => setAttrForm({ ...attrForm, dict_id: e.target.value })}
                >
                  <option value="">Без справочника</option>
                  {dictList.map((d: Row) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
              </label>
              <label>Единица измерения
                <input
                  value={attrForm.unit}
                  onChange={(e) => setAttrForm({ ...attrForm, unit: e.target.value })}
                  placeholder="км, л.с."
                />
              </label>
              <label>Подсказка
                <input
                  value={attrForm.placeholder}
                  onChange={(e) => setAttrForm({ ...attrForm, placeholder: e.target.value })}
                />
              </label>
              <label>Мин. значение
                <input
                  type="number"
                  value={attrForm.min_value}
                  onChange={(e) => setAttrForm({ ...attrForm, min_value: e.target.value })}
                />
              </label>
              <label>Макс. значение
                <input
                  type="number"
                  value={attrForm.max_value}
                  onChange={(e) => setAttrForm({ ...attrForm, max_value: e.target.value })}
                />
              </label>
              <label>Порядок
                <input
                  type="number"
                  value={attrForm.sort_order}
                  onChange={(e) => setAttrForm({ ...attrForm, sort_order: num(e.target.value) })}
                />
              </label>
              <label>Группа полей (ID)
                <input
                  value={attrForm.field_group}
                  onChange={(e) => setAttrForm({ ...attrForm, field_group: e.target.value })}
                  placeholder="params"
                />
              </label>
              <label>Шаг публикации (ID)
                <input
                  value={attrForm.step_id}
                  onChange={(e) => setAttrForm({ ...attrForm, step_id: e.target.value })}
                  placeholder="details"
                />
              </label>
              <label>Слот предпросмотра
                <input
                  value={attrForm.preview_slot}
                  onChange={(e) => setAttrForm({ ...attrForm, preview_slot: e.target.value })}
                  placeholder="main"
                />
              </label>
              <label>Приоритет в карточке
                <input
                  type="number"
                  value={attrForm.card_priority}
                  onChange={(e) => setAttrForm({ ...attrForm, card_priority: num(e.target.value) })}
                />
              </label>
              <label>Значение по умолчанию (JSON или текст)
                <input
                  value={attrForm.default_value}
                  onChange={(e) => setAttrForm({ ...attrForm, default_value: e.target.value })}
                  placeholder={'true, 5, "Новый" или {"min":"1"}'}
                />
              </label>
              <label>Защищённое поле
                <select
                  value={attrForm.sensitive_kind}
                  onChange={(e) => setAttrForm({ ...attrForm, sensitive_kind: e.target.value })}
                >
                  <option value="">Нет</option>
                  <option value="vin">VIN</option>
                  <option value="state_number">Госномер</option>
                </select>
              </label>
              <label>Область действия
                <select
                  value={attrForm.scope}
                  onChange={(e) => setAttrForm({ ...attrForm, scope: e.target.value })}
                >
                  <option value="category">Только категория</option>
                  <option value="subtree">Категория и подкатегории</option>
                </select>
              </label>
              <label className="is-wide">Варианты (значение=подпись, по строке)
                <textarea
                  value={attrForm.options}
                  onChange={(e) => setAttrForm({ ...attrForm, options: e.target.value })}
                  placeholder={'new=Новый\nused=Б/у'}
                />
              </label>
              <label className="is-wide">Зависимости (JSON)
                <textarea
                  value={attrForm.depends_on}
                  onChange={(e) => setAttrForm({ ...attrForm, depends_on: e.target.value })}
                  placeholder='[{"key":"brand"}]'
                />
              </label>
              <label className="is-wide">Условие видимости (JSON)
                <textarea
                  value={attrForm.visibility_condition}
                  onChange={(e) => setAttrForm({ ...attrForm, visibility_condition: e.target.value })}
                  placeholder='{"key":"condition","op":"eq","value":"new"}'
                />
              </label>
              <label className="is-wide">Правила проверки (JSON)
                <textarea
                  value={attrForm.validation_rules}
                  onChange={(e) => setAttrForm({ ...attrForm, validation_rules: e.target.value })}
                  placeholder='{"minLength":2}'
                />
              </label>
              <div className="ok-cls-admin-checks">
                {([
                  ['is_required', 'Обязательно'],
                  ['is_filterable', 'Фильтруемое'],
                  ['show_in_form', 'В форме'],
                  ['show_in_card', 'В карточке'],
                  ['show_in_preview', 'В предпросмотре'],
                  ['is_sortable', 'Сортируемое'],
                ] as const).map(([key, label]) => (
                  <label key={key}>
                    <input
                      type="checkbox"
                      checked={!!attrForm[key]}
                      onChange={(e) => setAttrForm({ ...attrForm, [key]: e.target.checked })}
                    /> {label}
                  </label>
                ))}
              </div>
              <div className="ok-cls-admin-actions">
                <button type="button" className="btn btn-primary" onClick={() => void saveAttribute()}>
                  Сохранить
                </button>
                <button
                  type="button"
                  className="btn btn-tonal"
                  onClick={() => setAttrForm({ ...EMPTY_ATTR, category_id: attrCategoryFilter })}
                >
                  Очистить
                </button>
              </div>
            </div>
          </div>

          <div className="ok-cls-admin-card">
            <div className="ok-cls-admin-head">
              <h3>Поля реестра</h3>
              <select
                value={attrCategoryFilter}
                onChange={(e) => setAttrCategoryFilter(e.target.value)}
                style={{
                  minWidth: 220, padding: '8px 10px', border: '1px solid var(--outline)',
                  borderRadius: 10, background: 'var(--low)', color: 'var(--text)',
                }}
              >
                <option value="">Все категории</option>
                {categoryList.map((c: Row) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="ok-cls-admin-list" style={{ marginTop: 12 }}>
              {visibleAttrs.length === 0 && <div className="ok-cls-admin-empty">Полей нет</div>}
              {visibleAttrs.map((a: Row) => (
                <div className="ok-cls-admin-row" key={a.id}>
                  <div className="ok-cls-admin-row-main">
                    <strong>
                      {a.label} <span className="ok-cls-admin-badge">{a.type}</span>
                      {a.is_archived && <span className="ok-cls-admin-badge">архив</span>}
                      {a.sensitive_kind && <span className="ok-cls-admin-badge">{a.sensitive_kind}</span>}
                    </strong>
                    <small>
                      {categoryById.get(String(a.category_id))?.name ?? a.category_id} · {a.key}
                      {a.dict_key ? ` · dict: ${a.dict_key}` : ''} · порядок {num(a.sort_order)}
                      {a.step_id ? ` · шаг: ${a.step_id}` : ''}
                      {a.field_group ? ` · группа: ${a.field_group}` : ''}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="ok-cls-admin-tab"
                    onClick={() => setAttrForm({
                      id: a.id,
                      category_id: String(a.category_id),
                      key: a.key,
                      label: a.label,
                      type: a.type,
                      dict_id: a.dict_id ?? '',
                      options: optionsToText(a.options),
                      unit: a.unit ?? '',
                      placeholder: a.placeholder ?? '',
                      min_value: a.min_value == null ? '' : String(a.min_value),
                      max_value: a.max_value == null ? '' : String(a.max_value),
                      sort_order: num(a.sort_order),
                      is_required: !!a.is_required,
                      is_filterable: !!a.is_filterable,
                      show_in_form: !!a.show_in_form,
                      show_in_card: !!a.show_in_card,
                      is_sortable: !!a.is_sortable,
                      depends_on: jsonToText(a.depends_on ?? []),
                      sensitive_kind: a.sensitive_kind ?? '',
                      scope: a.scope ?? 'category',
                      field_group: a.field_group ?? '',
                      step_id: a.step_id ?? '',
                      preview_slot: a.preview_slot ?? '',
                      card_priority: num(a.card_priority),
                      show_in_preview: a.show_in_preview !== false,
                      default_value: defaultValueToText(a.default_value),
                      visibility_condition: a.visibility_condition
                        ? JSON.stringify(a.visibility_condition) : '{}',
                      validation_rules: a.validation_rules
                        ? JSON.stringify(a.validation_rules) : '{}',
                    })}
                  >
                    Изменить
                  </button>
                  {!a.is_archived && (
                    <button type="button" className="ok-cls-admin-tab" onClick={() => void archiveAttribute(a)}>
                      Архивировать
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {tab === 'scenarios' && (
        <AdminScenarioBuilder categories={categoryList} attributes={attrList} />
      )}
    </div>
  );
}

function StatCard({ label, value }: { label: string; value?: number }) {
  return (
    <div className="ok-cls-admin-card">
      <div style={{ color: 'var(--muted)', fontSize: 12 }}>{label}</div>
      <div className="ok-cls-admin-stat">{value ?? 0}</div>
    </div>
  );
}
