import type { LegacyAny, LegacyAnyRecord } from '@/lib/legacyTypes';
import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import { toast } from '@/components/Toast';
import { adminScenarios, fetchCategorySchema } from '@/features/classification/api';

type Row = LegacyAnyRecord;

type ScenarioConfig = {
  scenario_id: string;
  category_id: string;
  version: number;
  title: string;
  description: string;
  inherit_parent: boolean;
  steps: Row[];
  groups: Row[];
  field_rules: Record<string, Row>;
  validation_rules: Row[];
  photo_rules: Row[];
  preview_sections: Row[];
  card_fields: string[];
};

type MetaForm = {
  scenario_key: string;
  title: string;
  description: string;
  inherit_parent: boolean;
  is_default: boolean;
  extends_scenario_id: string;
};

type PhotoForm = {
  id: string;
  rule_key: string;
  title: string;
  description: string;
  tip: string;
  is_required: boolean;
  is_primary: boolean;
  min_count: string;
  max_count: string;
  sort_order: string;
};

type BuilderTab = 'steps' | 'groups' | 'fields' | 'photos' | 'preview' | 'card';

const STEP_KINDS = [
  'category', 'photos', 'content', 'details', 'attributes',
  'address', 'price', 'contacts', 'review', 'custom',
];

const EMPTY_META: MetaForm = {
  scenario_key: '', title: '', description: '', inherit_parent: true,
  is_default: false, extends_scenario_id: '',
};

const EMPTY_PHOTO: PhotoForm = {
  id: '', rule_key: '', title: '', description: '', tip: '',
  is_required: false, is_primary: false, min_count: '0', max_count: '1', sort_order: '0',
};

const BUILDER_TABS: Array<{ key: BuilderTab; label: string }> = [
  { key: 'steps', label: 'Шаги' },
  { key: 'groups', label: 'Группы полей' },
  { key: 'fields', label: 'Правила полей' },
  { key: 'photos', label: 'Фото-правила' },
  { key: 'preview', label: 'Предпросмотр' },
  { key: 'card', label: 'Карточка' },
];

function errText(e: LegacyAny, fallback: string): string {
  return e?.data?.error ?? e?.message ?? fallback;
}

function jsonToText(value: unknown): string {
  if (value === undefined || value === null) return '{}';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return '{}';
  }
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text || '{}');
  } catch {
    return undefined;
  }
}

function keyList(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String).filter(Boolean) : [];
}

function listToText(value: unknown): string {
  return keyList(value).join(', ');
}

function textToList(value: string): string[] {
  return String(value || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

function JsonArea({ label, value, onCommit }: { label: string; value: unknown; onCommit: (value: unknown) => void }) {
  const committed = useMemo(() => jsonToText(value), [value]);
  const [text, setText] = useState(committed);
  useEffect(() => { setText(committed); }, [committed]);

  function commit() {
    const parsed = tryParseJson(text);
    if (parsed === undefined) {
      toast.error(`Некорректный JSON в поле «${label}»`);
      setText(committed);
      return;
    }
    onCommit(parsed);
  }

  return (
    <label className="ok-field ok-scn-json">
      {label}
      <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} />
    </label>
  );
}

/** Визуальный редактор сценариев публикации внутри конструктора классификации. */
export function AdminScenarioBuilder({ categories, attributes }: { categories: Row[]; attributes: Row[] }) {
  const [categoryId, setCategoryId] = useState('');
  const [scenarios, setScenarios] = useState<Row[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<Row | null>(null);
  const [config, setConfig] = useState<ScenarioConfig | null>(null);
  const [meta, setMeta] = useState<MetaForm>({ ...EMPTY_META });
  const [photos, setPhotos] = useState<Row[]>([]);
  const [photoForm, setPhotoForm] = useState<PhotoForm>({ ...EMPTY_PHOTO });
  const [newScenarioKey, setNewScenarioKey] = useState('');
  const [newFieldKey, setNewFieldKey] = useState('');
  const [newCardKey, setNewCardKey] = useState('');
  const [builderTab, setBuilderTab] = useState<BuilderTab>('steps');
  const [drag, setDrag] = useState<{ section: string; index: number } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!categoryId && categories.length) setCategoryId(String(categories[0].id));
  }, [categories, categoryId]);

  const attributeOptions = useMemo(() => {
    const relevant = attributes.filter((a) =>
      !categoryId || String(a.category_id) === categoryId || a.scope === 'subtree'
    );
    return relevant.length ? relevant : attributes;
  }, [attributes, categoryId]);

  const attributeByKey = useMemo(
    () => new Map(attributeOptions.map((a) => [String(a.key), a])),
    [attributeOptions],
  );

  const groupOptions = useMemo(() => config?.groups ?? [], [config]);

  const photoOptions = useMemo(
    () => photos.map((p) => String(p.rule_key ?? p.id)).filter(Boolean),
    [photos],
  );

  const fieldRuleRows = useMemo(
    () => (config ? Object.values(config.field_rules) : []),
    [config],
  );

  async function openScenario(id: string, keepTab = false) {
    setSelectedId(id);
    setSaving(true);
    try {
      const response = await adminScenarios.detail(id) as LegacyAny;
      const row = response?.scenario ?? null;
      if (!row) throw new Error('Сценарий не найден');
      setDetail(row);
      setConfig(response.config as ScenarioConfig);
      setPhotos(Array.isArray(response.photo_rules) ? response.photo_rules : []);
      setMeta({
        scenario_key: String(row.scenario_key ?? ''),
        title: String(row.title ?? ''),
        description: String(row.description ?? ''),
        inherit_parent: row.inherit_parent !== false,
        is_default: !!row.is_default,
        extends_scenario_id: row.extends_scenario_id ? String(row.extends_scenario_id) : '',
      });
      if (!keepTab) setBuilderTab('steps');
    } catch (e: LegacyAny) {
      toast.error(errText(e, 'Не удалось открыть сценарий'));
      setDetail(null);
      setConfig(null);
      setPhotos([]);
    } finally {
      setSaving(false);
    }
  }

  const loadScenarios = useCallback(async (catId: string, preferredId?: string) => {
    if (!catId) return;
    setSaving(true);
    try {
      const response = await adminScenarios.list(catId);
      const list = Array.isArray(response?.scenarios) ? response.scenarios : [];
      setScenarios(list);
      const target = preferredId
        ? list.find((s) => String(s.id) === preferredId)
        : list[0];
      if (target) await openScenario(String(target.id));
      else {
        setSelectedId('');
        setDetail(null);
        setConfig(null);
        setPhotos([]);
        setMeta({ ...EMPTY_META });
      }
    } catch (e: LegacyAny) {
      toast.error(errText(e, 'Не удалось загрузить сценарии'));
    } finally {
      setSaving(false);
    }
  }, []);

  useEffect(() => {
    void loadScenarios(categoryId);
  }, [categoryId, loadScenarios]);

  function patchConfig(updater: (current: ScenarioConfig) => ScenarioConfig) {
    setConfig((prev) => (prev ? updater(prev) : prev));
  }

  function patchRow(section: 'steps' | 'groups' | 'preview_sections', index: number, patch: Row) {
    patchConfig((current) => ({
      ...current,
      [section]: current[section].map((row, i) => (i === index ? { ...row, ...patch } : row)),
    }));
  }

  function reorderConfig(section: 'steps' | 'groups' | 'preview_sections', from: number, to: number) {
    patchConfig((current) => {
      const moved = moveItem(current[section], from, to);
      return {
        ...current,
        [section]: moved.map((row, i) => ({ ...row, order: (i + 1) * 10 })),
      };
    });
  }

  function reorderCard(from: number, to: number) {
    patchConfig((current) => ({ ...current, card_fields: moveItem(current.card_fields, from, to) }));
  }

  async function reorderPhotos(from: number, to: number) {
    const moved: Row[] = moveItem<Row>(photos, from, to).map((row, i): Row => ({
      ...row,
      sort_order: (i + 1) * 10,
    }));
    setPhotos(moved);
    try {
      for (const row of moved) {
        await adminScenarios.updatePhotoRule(String(row.id), { sort_order: Number(row.sort_order) || 0 });
      }
      await openScenario(String(detail?.id ?? selectedId), true);
    } catch (e: LegacyAny) {
      toast.error(errText(e, 'Не удалось сохранить порядок фото-правил'));
    }
  }

  function handleDrop(section: string, index: number) {
    if (!drag || drag.section !== section) return;
    if (section === 'steps' || section === 'groups' || section === 'preview_sections') {
      reorderConfig(section, drag.index, index);
    } else if (section === 'card') {
      reorderCard(drag.index, index);
    } else if (section === 'photos') {
      void reorderPhotos(drag.index, index);
    }
    setDrag(null);
  }

  function dragProps(section: string, index: number) {
    return {
      draggable: true,
      onDragStart: () => setDrag({ section, index }),
      onDragOver: (e: DragEvent) => e.preventDefault(),
      onDrop: (e: DragEvent) => { e.preventDefault(); handleDrop(section, index); },
      onDragEnd: () => setDrag(null),
    };
  }

  async function seedConfigFromSchema(catId: string): Promise<ScenarioConfig> {
    const schema = await fetchCategorySchema(catId, false) as LegacyAny;
    return {
      scenario_id: '',
      category_id: catId,
      version: 1,
      title: '',
      description: '',
      inherit_parent: true,
      steps: (schema.steps ?? []).map((step: Row, i: number) => ({
        ...step,
        order: Number(step.order) || (i + 1) * 10,
        groups: keyList(step.groups),
        photo_rule_keys: keyList(step.photo_rule_keys),
        validation: step.validation ?? {},
        visible_when: step.visible_when ?? {},
        enabled: step.enabled !== false,
      })),
      groups: (schema.groups ?? []).map((group: Row, i: number) => ({
        ...group,
        order: Number(group.order) || (i + 1) * 10,
        keys: keyList(group.keys),
        visible_when: group.visible_when ?? {},
        enabled: group.enabled !== false,
      })),
      field_rules: schema.field_rules ?? {},
      validation_rules: Array.isArray(schema.validation_rules) ? schema.validation_rules : [],
      photo_rules: Array.isArray(schema.photo_rules) ? schema.photo_rules : [],
      preview_sections: (schema.preview_sections ?? []).map((section: Row, i: number) => ({
        ...section,
        order: Number(section.order) || (i + 1) * 10,
        keys: keyList(section.keys),
      })),
      card_fields: keyList(schema.card_fields),
    };
  }

  async function createScenario() {
    const key = newScenarioKey.trim();
    if (!categoryId || !key) {
      toast.error('Выберите категорию и укажите ключ сценария');
      return;
    }
    setSaving(true);
    try {
      const config = await seedConfigFromSchema(categoryId);
      // Метаполя формы относятся к открытому сценарию. Новый черновик не должен
      // наследовать его название/описание — только ключ и базовую конфигурацию.
      const response = await adminScenarios.create({
        category_id: categoryId,
        scenario_key: key,
        title: key,
        description: '',
        inherit_parent: true,
        is_default: false,
        config,
      }) as LegacyAny;
      toast.success('Черновик сценария создан');
      setNewScenarioKey('');
      await loadScenarios(categoryId, String(response?.scenario?.id ?? ''));
    } catch (e: LegacyAny) {
      toast.error(errText(e, 'Не удалось создать сценарий'));
    } finally {
      setSaving(false);
    }
  }

  async function saveScenario() {
    if (!detail || !config) return;
    setSaving(true);
    try {
      await adminScenarios.update(String(detail.id), {
        title: meta.title,
        description: meta.description,
        inherit_parent: meta.inherit_parent,
        is_default: meta.is_default,
        extends_scenario_id: meta.extends_scenario_id || null,
        config,
      });
      toast.success('Сценарий сохранён');
      await loadScenarios(String(detail.category_id), String(detail.id));
    } catch (e: LegacyAny) {
      toast.error(errText(e, 'Не удалось сохранить сценарий'));
    } finally {
      setSaving(false);
    }
  }

  async function publishScenario() {
    if (!detail) return;
    if (!window.confirm('Опубликовать сценарий и сделать его основным для категории?')) return;
    setSaving(true);
    try {
      await adminScenarios.publish(String(detail.id));
      toast.success('Сценарий опубликован');
      await loadScenarios(String(detail.category_id), String(detail.id));
    } catch (e: LegacyAny) {
      toast.error(errText(e, 'Не удалось опубликовать сценарий'));
    } finally {
      setSaving(false);
    }
  }

  async function archiveScenario() {
    if (!detail) return;
    if (!window.confirm('Архивировать сценарий? Старые объявления сохранят свою версию.')) return;
    setSaving(true);
    try {
      await adminScenarios.archive(String(detail.id));
      toast.success('Сценарий архивирован');
      await loadScenarios(String(detail.category_id));
    } catch (e: LegacyAny) {
      toast.error(errText(e, 'Не удалось архивировать сценарий'));
    } finally {
      setSaving(false);
    }
  }

  function photoFromRow(row: Row): PhotoForm {
    return {
      id: String(row.id ?? ''),
      rule_key: String(row.rule_key ?? ''),
      title: String(row.title ?? ''),
      description: String(row.description ?? ''),
      tip: String(row.tip ?? ''),
      is_required: !!row.is_required,
      is_primary: !!row.is_primary,
      min_count: String(row.min_count ?? 0),
      max_count: String(row.max_count ?? 1),
      sort_order: String(row.sort_order ?? 0),
    };
  }

  async function savePhotoRule() {
    if (!detail) return;
    if (!photoForm.rule_key.trim() || !photoForm.title.trim()) {
      toast.error('Укажите ключ и название фото-правила');
      return;
    }
    const payload = {
      rule_key: photoForm.rule_key.trim(),
      title: photoForm.title.trim(),
      description: photoForm.description,
      tip: photoForm.tip,
      is_required: photoForm.is_required,
      is_primary: photoForm.is_primary,
      min_count: Number(photoForm.min_count) || 0,
      max_count: Number(photoForm.max_count) || 1,
      sort_order: Number(photoForm.sort_order) || 0,
    };
    setSaving(true);
    try {
      if (photoForm.id) await adminScenarios.updatePhotoRule(photoForm.id, payload);
      else await adminScenarios.upsertPhotoRule(String(detail.id), payload);
      toast.success('Правило фото сохранено');
      setPhotoForm({ ...EMPTY_PHOTO });
      await openScenario(String(detail.id), true);
    } catch (e: LegacyAny) {
      toast.error(errText(e, 'Не удалось сохранить правило фото'));
    } finally {
      setSaving(false);
    }
  }

  async function archivePhotoRule(row: Row) {
    if (!detail || !window.confirm(`Удалить правило «${row.title}»?`)) return;
    setSaving(true);
    try {
      await adminScenarios.deletePhotoRule(String(row.id));
      toast.success('Правило фото удалено');
      await openScenario(String(detail.id), true);
    } catch (e: LegacyAny) {
      toast.error(errText(e, 'Не удалось удалить правило фото'));
    } finally {
      setSaving(false);
    }
  }

  function addFieldRule() {
    const key = newFieldKey.trim();
    if (!key || !config) return;
    if (config.field_rules[key]) {
      toast.error('Правило для этого поля уже есть');
      return;
    }
    const attr = attributeByKey.get(key) as Row | undefined;
    patchConfig((current) => ({
      ...current,
      field_rules: {
        ...current.field_rules,
        [key]: {
          key,
          label: String(attr?.label ?? key),
          required: false,
          default: null,
          unit: '',
          visible_when: {},
          validate: {},
          step_id: current.steps[0]?.id ?? '',
          group_id: current.groups[0]?.id ?? '',
        },
      },
    }));
    setNewFieldKey('');
  }

  function patchFieldRule(key: string, patch: Row) {
    patchConfig((current) => ({
      ...current,
      field_rules: {
        ...current.field_rules,
        [key]: { ...(current.field_rules[key] ?? { key }), ...patch },
      },
    }));
  }

  function removeFieldRule(key: string) {
    patchConfig((current) => {
      const next = { ...current.field_rules };
      delete next[key];
      return { ...current, field_rules: next };
    });
  }

  function addCardField() {
    const key = newCardKey.trim();
    if (!key || !config || config.card_fields.includes(key)) return;
    patchConfig((current) => ({ ...current, card_fields: [...current.card_fields, key] }));
    setNewCardKey('');
  }

  const canEdit = !!detail && !!config;

  return (
    <div className="ok-scn-layout">
      <aside className="ok-scn-sidebar">
        <div className="ok-scn-sidebar-head">
          <label className="ok-field">
            Категория
            <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Выберите категорию</option>
              {categories.map((cat) => (
                <option key={String(cat.id)} value={String(cat.id)}>{String(cat.name)}</option>
              ))}
            </select>
          </label>
          <button type="button" className="btn btn-tonal" disabled={saving} onClick={() => void loadScenarios(categoryId)}>
            Обновить
          </button>
        </div>

        <div className="ok-scn-create">
          <label className="ok-field">
            Ключ нового сценария
            <input
              value={newScenarioKey}
              onChange={(e) => setNewScenarioKey(e.target.value)}
              placeholder="sale, rent, exchange…"
            />
          </label>
          <button type="button" className="btn btn-primary" disabled={saving || !categoryId} onClick={() => void createScenario()}>
            Создать черновик
          </button>
        </div>

        <div className="ok-scn-list">
          {scenarios.length === 0 && <div className="ok-scn-empty">У категории нет сценариев</div>}
          {scenarios.map((row) => {
            const status = String(row.status ?? 'draft');
            return (
              <button
                type="button"
                key={String(row.id)}
                className={`ok-scn-list-item ${selectedId === String(row.id) ? 'is-active' : ''}`}
                onClick={() => void openScenario(String(row.id))}
              >
                <span className="ok-scn-list-title">{String(row.title || row.scenario_key)}</span>
                <span className="ok-scn-list-meta">
                  <span className={`ok-scn-status is-${status}`}>{status}</span>
                  <span>v{String(row.version ?? 1)}</span>
                  {row.is_default && <span>основной</span>}
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      <section className="ok-scn-editor">
        {!canEdit && (
          <div className="ok-scn-empty ok-scn-empty-large">
            Выберите сценарий слева или создайте новый черновик.
          </div>
        )}

        {canEdit && (
          <>
            <div className="ok-scn-editor-head">
              <div>
                <p className="ok-eyebrow">Сценарий публикации</p>
                <h3>{meta.title || meta.scenario_key}</h3>
                <p className="ok-muted">
                  {meta.scenario_key} · версия {String(detail.version ?? 1)} · {String(detail.status ?? 'draft')}
                </p>
              </div>
              <div className="ok-scn-editor-actions">
                <button type="button" className="btn btn-tonal" disabled={saving} onClick={() => void saveScenario()}>
                  Сохранить
                </button>
                <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void publishScenario()}>
                  Опубликовать
                </button>
                <button type="button" className="btn btn-outline" disabled={saving} onClick={() => void archiveScenario()}>
                  В архив
                </button>
              </div>
            </div>

            <div className="ok-scn-meta">
              <label className="ok-field">
                Название
                <input value={meta.title} onChange={(e) => setMeta({ ...meta, title: e.target.value })} />
              </label>
              <label className="ok-field">
                Описание
                <input value={meta.description} onChange={(e) => setMeta({ ...meta, description: e.target.value })} />
              </label>
              <label className="ok-field ok-scn-check">
                <input
                  type="checkbox"
                  checked={meta.inherit_parent}
                  onChange={(e) => setMeta({ ...meta, inherit_parent: e.target.checked })}
                />
                Наследовать сценарий родительской категории
              </label>
              <label className="ok-field ok-scn-check">
                <input
                  type="checkbox"
                  checked={meta.is_default}
                  onChange={(e) => setMeta({ ...meta, is_default: e.target.checked })}
                />
                Основной сценарий категории
              </label>
              <label className="ok-field">
                Явно продолжить сценарий
                <select
                  value={meta.extends_scenario_id}
                  onChange={(e) => setMeta({ ...meta, extends_scenario_id: e.target.value })}
                >
                  <option value="">Не задан</option>
                  {scenarios
                    .filter((s) => String(s.id) !== String(detail.id))
                    .map((s) => (
                      <option key={String(s.id)} value={String(s.id)}>
                        {String(s.title || s.scenario_key)} · v{String(s.version ?? 1)}
                      </option>
                    ))}
                </select>
              </label>
            </div>

            <div className="ok-scn-tabs">
              {BUILDER_TABS.map((item) => (
                <button
                  type="button"
                  key={item.key}
                  className={`ok-cls-admin-tab ${builderTab === item.key ? 'is-active' : ''}`}
                  onClick={() => setBuilderTab(item.key)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {builderTab === 'steps' && (
              <div className="ok-scn-section">
                <div className="ok-scn-section-head">
                  <div>
                    <h4>Шаги публикации</h4>
                    <p className="ok-muted">Перетаскивайте карточку за маркер или используйте стрелки.</p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-tonal"
                    onClick={() => patchConfig((current) => ({
                      ...current,
                      steps: [
                        ...current.steps,
                        {
                          id: `step_${Date.now()}`,
                          kind: 'custom',
                          title: 'Новый шаг',
                          short: 'Шаг',
                          hint: '',
                          order: (current.steps.length + 1) * 10,
                          groups: [],
                          photo_rule_keys: [],
                          validation: {},
                          visible_when: {},
                          enabled: true,
                        },
                      ],
                    }))}
                  >
                    Добавить шаг
                  </button>
                </div>
                {config.steps.length === 0 && <div className="ok-scn-empty">Шагов пока нет</div>}
                {config.steps.map((step, index) => (
                  <div className="ok-scn-row" key={String(step.id)} {...dragProps('steps', index)}>
                    <span className="ok-scn-drag" title="Перетащить">⋮⋮</span>
                    <div className="ok-scn-row-body">
                      <div className="ok-scn-row-grid">
                        <label className="ok-field">ID<input value={String(step.id ?? '')} onChange={(e) => patchRow('steps', index, { id: e.target.value })} /></label>
                        <label className="ok-field">Тип
                          <select value={String(step.kind ?? 'custom')} onChange={(e) => patchRow('steps', index, { kind: e.target.value })}>
                            {STEP_KINDS.map((kind) => <option key={kind} value={kind}>{kind}</option>)}
                          </select>
                        </label>
                        <label className="ok-field">Название<input value={String(step.title ?? '')} onChange={(e) => patchRow('steps', index, { title: e.target.value, short: step.short || e.target.value })} /></label>
                        <label className="ok-field">Коротко<input value={String(step.short ?? '')} onChange={(e) => patchRow('steps', index, { short: e.target.value })} /></label>
                        <label className="ok-field ok-scn-wide">Подсказка<input value={String(step.hint ?? '')} onChange={(e) => patchRow('steps', index, { hint: e.target.value })} /></label>
                        <label className="ok-field">Группы (ID через запятую)<input value={listToText(step.groups)} onChange={(e) => patchRow('steps', index, { groups: textToList(e.target.value) })} /></label>
                        <label className="ok-field">Правила фото (ключи)<input value={listToText(step.photo_rule_keys)} onChange={(e) => patchRow('steps', index, { photo_rule_keys: textToList(e.target.value) })} /></label>
                      </div>
                      <JsonArea label="Условие видимости" value={step.visible_when ?? {}} onCommit={(value) => patchRow('steps', index, { visible_when: value })} />
                    </div>
                    <div className="ok-scn-row-actions">
                      <button type="button" className="btn btn-icon" disabled={index === 0} onClick={() => reorderConfig('steps', index, index - 1)}>↑</button>
                      <button type="button" className="btn btn-icon" disabled={index === config.steps.length - 1} onClick={() => reorderConfig('steps', index, index + 1)}>↓</button>
                      <button type="button" className="btn btn-icon is-danger" onClick={() => patchConfig((c) => ({ ...c, steps: c.steps.filter((_, i) => i !== index) }))}>×</button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {builderTab === 'groups' && (
              <div className="ok-scn-section">
                <div className="ok-scn-section-head">
                  <div>
                    <h4>Группы характеристик</h4>
                    <p className="ok-muted">Группы объединяют поля внутри шага.</p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-tonal"
                    onClick={() => patchConfig((current) => ({
                      ...current,
                      groups: [...current.groups, {
                        id: `group_${Date.now()}`,
                        label: 'Новая группа',
                        description: '',
                        step_id: current.steps[0]?.id ?? '',
                        keys: [],
                        order: (current.groups.length + 1) * 10,
                        visible_when: {},
                        enabled: true,
                      }],
                    }))}
                  >
                    Добавить группу
                  </button>
                </div>
                {config.groups.length === 0 && <div className="ok-scn-empty">Групп пока нет</div>}
                {config.groups.map((group, index) => (
                  <div className="ok-scn-row" key={String(group.id)} {...dragProps('groups', index)}>
                    <span className="ok-scn-drag" title="Перетащить">⋮⋮</span>
                    <div className="ok-scn-row-body">
                      <div className="ok-scn-row-grid">
                        <label className="ok-field">ID<input value={String(group.id ?? '')} onChange={(e) => patchRow('groups', index, { id: e.target.value })} /></label>
                        <label className="ok-field">Название<input value={String(group.label ?? '')} onChange={(e) => patchRow('groups', index, { label: e.target.value })} /></label>
                        <label className="ok-field">Шаг
                          <select value={String(group.step_id ?? '')} onChange={(e) => patchRow('groups', index, { step_id: e.target.value })}>
                            <option value="">Без шага</option>
                            {config.steps.map((s) => <option key={String(s.id)} value={String(s.id)}>{String(s.title)}</option>)}
                          </select>
                        </label>
                        <label className="ok-field ok-scn-wide">Описание<input value={String(group.description ?? '')} onChange={(e) => patchRow('groups', index, { description: e.target.value })} /></label>
                        <label className="ok-field ok-scn-wide">Ключи полей (через запятую)<input value={listToText(group.keys)} onChange={(e) => patchRow('groups', index, { keys: textToList(e.target.value) })} /></label>
                      </div>
                      <JsonArea label="Условие видимости" value={group.visible_when ?? {}} onCommit={(value) => patchRow('groups', index, { visible_when: value })} />
                    </div>
                    <div className="ok-scn-row-actions">
                      <button type="button" className="btn btn-icon" disabled={index === 0} onClick={() => reorderConfig('groups', index, index - 1)}>↑</button>
                      <button type="button" className="btn btn-icon" disabled={index === config.groups.length - 1} onClick={() => reorderConfig('groups', index, index + 1)}>↓</button>
                      <button type="button" className="btn btn-icon is-danger" onClick={() => patchConfig((c) => ({ ...c, groups: c.groups.filter((_, i) => i !== index) }))}>×</button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {builderTab === 'fields' && (
              <div className="ok-scn-section">
                <div className="ok-scn-section-head">
                  <div>
                    <h4>Правила характеристик</h4>
                    <p className="ok-muted">Обязательность, единицы, значения и условия из сценария.</p>
                  </div>
                  <div className="ok-scn-inline-add">
                    <select value={newFieldKey} onChange={(e) => setNewFieldKey(e.target.value)}>
                      <option value="">Выберите поле</option>
                      {attributeOptions.map((a) => (
                        <option key={String(a.key)} value={String(a.key)}>{String(a.label || a.key)}</option>
                      ))}
                    </select>
                    <button type="button" className="btn btn-tonal" onClick={addFieldRule}>Добавить</button>
                  </div>
                </div>
                {fieldRuleRows.length === 0 && <div className="ok-scn-empty">Правил пока нет</div>}
                {fieldRuleRows.map((rule) => {
                  const key = String(rule.key);
                  return (
                    <div className="ok-scn-row" key={key}>
                      <div className="ok-scn-row-body">
                        <div className="ok-scn-row-grid">
                          <label className="ok-field">Поле
                            <input value={key} readOnly />
                          </label>
                          <label className="ok-field">Подпись<input value={String(rule.label ?? '')} onChange={(e) => patchFieldRule(key, { label: e.target.value })} /></label>
                          <label className="ok-field">Единица<input value={String(rule.unit ?? '')} onChange={(e) => patchFieldRule(key, { unit: e.target.value })} /></label>
                          <label className="ok-field">Шаг
                            <select value={String(rule.step_id ?? '')} onChange={(e) => patchFieldRule(key, { step_id: e.target.value })}>
                              <option value="">Без шага</option>
                              {config.steps.map((s) => <option key={String(s.id)} value={String(s.id)}>{String(s.title)}</option>)}
                            </select>
                          </label>
                          <label className="ok-field">Группа
                            <select value={String(rule.group_id ?? '')} onChange={(e) => patchFieldRule(key, { group_id: e.target.value })}>
                              <option value="">Без группы</option>
                              {groupOptions.map((g) => <option key={String(g.id)} value={String(g.id)}>{String(g.label || g.id)}</option>)}
                            </select>
                          </label>
                          <label className="ok-field">Значение по умолчанию<input value={String(rule.default ?? '')} onChange={(e) => patchFieldRule(key, { default: e.target.value || null })} /></label>
                          <label className="ok-field ok-scn-check">
                            <input type="checkbox" checked={!!rule.required} onChange={(e) => patchFieldRule(key, { required: e.target.checked })} />
                            Обязательное
                          </label>
                        </div>
                        <JsonArea label="Условие видимости" value={rule.visible_when ?? {}} onCommit={(value) => patchFieldRule(key, { visible_when: value })} />
                        <JsonArea label="Валидация" value={rule.validate ?? {}} onCommit={(value) => patchFieldRule(key, { validate: value })} />
                      </div>
                      <div className="ok-scn-row-actions">
                        <button type="button" className="btn btn-icon is-danger" onClick={() => removeFieldRule(key)}>×</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {builderTab === 'photos' && (
              <div className="ok-scn-section">
                <div className="ok-scn-section-head">
                  <div>
                    <h4>Рекомендации по фотографиям</h4>
                    <p className="ok-muted">Ключи правил можно привязать к шагам на вкладке «Шаги».</p>
                  </div>
                </div>
                <div className="ok-scn-photo-form">
                  <label className="ok-field">Ключ<input value={photoForm.rule_key} onChange={(e) => setPhotoForm({ ...photoForm, rule_key: e.target.value })} /></label>
                  <label className="ok-field">Название<input value={photoForm.title} onChange={(e) => setPhotoForm({ ...photoForm, title: e.target.value })} /></label>
                  <label className="ok-field">Описание<input value={photoForm.description} onChange={(e) => setPhotoForm({ ...photoForm, description: e.target.value })} /></label>
                  <label className="ok-field">Подсказка<input value={photoForm.tip} onChange={(e) => setPhotoForm({ ...photoForm, tip: e.target.value })} /></label>
                  <label className="ok-field">Мин.<input value={photoForm.min_count} onChange={(e) => setPhotoForm({ ...photoForm, min_count: e.target.value })} /></label>
                  <label className="ok-field">Макс.<input value={photoForm.max_count} onChange={(e) => setPhotoForm({ ...photoForm, max_count: e.target.value })} /></label>
                  <label className="ok-field">Порядок<input value={photoForm.sort_order} onChange={(e) => setPhotoForm({ ...photoForm, sort_order: e.target.value })} /></label>
                  <label className="ok-field ok-scn-check"><input type="checkbox" checked={photoForm.is_required} onChange={(e) => setPhotoForm({ ...photoForm, is_required: e.target.checked })} />Обязательное</label>
                  <label className="ok-field ok-scn-check"><input type="checkbox" checked={photoForm.is_primary} onChange={(e) => setPhotoForm({ ...photoForm, is_primary: e.target.checked })} />Главное фото</label>
                  <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void savePhotoRule()}>
                    {photoForm.id ? 'Обновить' : 'Добавить'}
                  </button>
                  {photoForm.id && (
                    <button type="button" className="btn btn-outline" onClick={() => setPhotoForm({ ...EMPTY_PHOTO })}>Отмена</button>
                  )}
                </div>
                {photos.length === 0 && <div className="ok-scn-empty">Правил пока нет</div>}
                {photos.map((photo, index) => (
                  <div className="ok-scn-row" key={String(photo.id)} {...dragProps('photos', index)}>
                    <span className="ok-scn-drag" title="Перетащить">⋮⋮</span>
                    <div className="ok-scn-row-body">
                      <strong>{String(photo.title)}</strong>
                      <p className="ok-muted">
                        {String(photo.rule_key)} · {String(photo.min_count)}–{String(photo.max_count)}
                        {photo.is_primary ? ' · главное' : ''}
                        {photo.is_required ? ' · обязательное' : ''}
                      </p>
                      {photo.tip && <p className="ok-muted">{String(photo.tip)}</p>}
                    </div>
                    <div className="ok-scn-row-actions">
                      <button type="button" className="btn btn-icon" disabled={index === 0} onClick={() => void reorderPhotos(index, index - 1)}>↑</button>
                      <button type="button" className="btn btn-icon" disabled={index === photos.length - 1} onClick={() => void reorderPhotos(index, index + 1)}>↓</button>
                      <button type="button" className="btn btn-tonal" onClick={() => setPhotoForm(photoFromRow(photo))}>Изменить</button>
                      <button type="button" className="btn btn-icon is-danger" onClick={() => void archivePhotoRule(photo)}>×</button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {builderTab === 'preview' && (
              <div className="ok-scn-section">
                <div className="ok-scn-section-head">
                  <div>
                    <h4>Секции structured preview</h4>
                    <p className="ok-muted">Поля секций показывают реальные введённые значения.</p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-tonal"
                    onClick={() => patchConfig((current) => ({
                      ...current,
                      preview_sections: [...current.preview_sections, {
                        id: `section_${Date.now()}`,
                        title: 'Новая секция',
                        step_id: current.steps[0]?.id ?? '',
                        keys: [],
                        order: (current.preview_sections.length + 1) * 10,
                      }],
                    }))}
                  >
                    Добавить секцию
                  </button>
                </div>
                {config.preview_sections.length === 0 && <div className="ok-scn-empty">Секций пока нет</div>}
                {config.preview_sections.map((section, index) => (
                  <div className="ok-scn-row" key={String(section.id)} {...dragProps('preview_sections', index)}>
                    <span className="ok-scn-drag" title="Перетащить">⋮⋮</span>
                    <div className="ok-scn-row-body">
                      <div className="ok-scn-row-grid">
                        <label className="ok-field">ID<input value={String(section.id ?? '')} onChange={(e) => patchRow('preview_sections', index, { id: e.target.value })} /></label>
                        <label className="ok-field">Название<input value={String(section.title ?? '')} onChange={(e) => patchRow('preview_sections', index, { title: e.target.value })} /></label>
                        <label className="ok-field">Шаг
                          <select value={String(section.step_id ?? '')} onChange={(e) => patchRow('preview_sections', index, { step_id: e.target.value })}>
                            <option value="">Без шага</option>
                            {config.steps.map((s) => <option key={String(s.id)} value={String(s.id)}>{String(s.title)}</option>)}
                          </select>
                        </label>
                        <label className="ok-field ok-scn-wide">Ключи полей (через запятую)<input value={listToText(section.keys)} onChange={(e) => patchRow('preview_sections', index, { keys: textToList(e.target.value) })} /></label>
                      </div>
                    </div>
                    <div className="ok-scn-row-actions">
                      <button type="button" className="btn btn-icon" disabled={index === 0} onClick={() => reorderConfig('preview_sections', index, index - 1)}>↑</button>
                      <button type="button" className="btn btn-icon" disabled={index === config.preview_sections.length - 1} onClick={() => reorderConfig('preview_sections', index, index + 1)}>↓</button>
                      <button type="button" className="btn btn-icon is-danger" onClick={() => patchConfig((c) => ({ ...c, preview_sections: c.preview_sections.filter((_, i) => i !== index) }))}>×</button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {builderTab === 'card' && (
              <div className="ok-scn-section">
                <div className="ok-scn-section-head">
                  <div>
                    <h4>Характеристики в карточке</h4>
                    <p className="ok-muted">Рекомендуется оставить 2–3 самых важных поля.</p>
                  </div>
                  <div className="ok-scn-inline-add">
                    <select value={newCardKey} onChange={(e) => setNewCardKey(e.target.value)}>
                      <option value="">Выберите поле</option>
                      {attributeOptions.map((a) => (
                        <option key={String(a.key)} value={String(a.key)}>{String(a.label || a.key)}</option>
                      ))}
                    </select>
                    <button type="button" className="btn btn-tonal" onClick={addCardField}>Добавить</button>
                  </div>
                </div>
                {config.card_fields.length === 0 && <div className="ok-scn-empty">Полей пока нет</div>}
                {config.card_fields.map((key, index) => (
                  <div className="ok-scn-row" key={key} {...dragProps('card', index)}>
                    <span className="ok-scn-drag" title="Перетащить">⋮⋮</span>
                    <div className="ok-scn-row-body">
                      <strong>{String(attributeByKey.get(key)?.label ?? key)}</strong>
                      <p className="ok-muted">{key}</p>
                    </div>
                    <div className="ok-scn-row-actions">
                      <button type="button" className="btn btn-icon" disabled={index === 0} onClick={() => reorderCard(index, index - 1)}>↑</button>
                      <button type="button" className="btn btn-icon" disabled={index === config.card_fields.length - 1} onClick={() => reorderCard(index, index + 1)}>↓</button>
                      <button type="button" className="btn btn-icon is-danger" onClick={() => patchConfig((c) => ({ ...c, card_fields: c.card_fields.filter((_, i) => i !== index) }))}>×</button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {photoOptions.length > 0 && builderTab !== 'photos' && (
              <p className="ok-scn-hint">
                Доступные ключи фото-правил: {photoOptions.join(', ')}
              </p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
