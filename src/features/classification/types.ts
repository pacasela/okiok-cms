export type AttributeType =
  | 'select' | 'multiselect' | 'number' | 'range' | 'checkbox' | 'text'
  | 'date' | 'dictionary' | 'color' | 'vin' | 'state_number'
  | 'switch' | 'address' | 'coordinates';

export interface AttributeOption { value: string; label: string }

export interface AttributeDefinition {
  id: string;
  category_id: string;
  key: string;
  label: string;
  type: AttributeType;
  options: AttributeOption[];
  unit: string | null;
  placeholder: string | null;
  min_value: number | null;
  max_value: number | null;
  is_required: boolean;
  is_filterable: boolean;
  show_in_form: boolean;
  show_in_card: boolean;
  is_sortable: boolean;
  depends_on: Array<{ key: string; value?: string }>;
  is_archived: boolean;
  sensitive_kind: 'vin' | 'state_number' | null;
  scope: 'category' | 'subtree';
  is_system: boolean;
  dict_id: string | null;
  dict?: string | null;
  dict_key?: string | null;
  dict_name?: string | null;
  sort_order: number;
  /** ID выбранного значения родительского справочника (подставляется клиентским слоем). */
  parentId?: string | null;
  /** Метаданные сценария публикации (заполняются из field_rules / category_filters). */
  field_group?: string | null;
  step_id?: string | null;
  preview_slot?: string | null;
  card_priority?: number;
  show_in_preview?: boolean;
  default_value?: unknown;
  validation_rules?: Record<string, unknown>;
  visibility_condition?: ScenarioCondition;
}

/** Условие отображения шага/группы/поля. */
export interface ScenarioCondition {
  key?: string;
  op?: 'eq' | 'neq' | 'in' | 'gt' | 'gte' | 'lt' | 'lte';
  value?: unknown;
  all?: ScenarioCondition[];
  any?: ScenarioCondition[];
  not?: ScenarioCondition;
}

export type ScenarioStepKind =
  | 'category' | 'photos' | 'content' | 'details' | 'attributes'
  | 'address' | 'price' | 'contacts' | 'review' | 'custom';

export interface ScenarioStep {
  id: string;
  kind: ScenarioStepKind;
  title: string;
  short: string;
  hint: string;
  order: number;
  groups: string[];
  photo_rule_keys: string[];
  validation: Record<string, unknown>;
  visible_when: ScenarioCondition;
  enabled: boolean;
}

export interface ScenarioGroup {
  id: string;
  label: string;
  description: string;
  step_id: string;
  keys: string[];
  order: number;
  visible_when: ScenarioCondition;
  enabled: boolean;
}

export interface ScenarioPhotoRule {
  id: string;
  title: string;
  description: string;
  tip: string;
  is_required: boolean;
  is_primary: boolean;
  min_count: number;
  max_count: number;
  order: number;
}

export interface ScenarioPreviewSection {
  id: string;
  title: string;
  step_id: string;
  keys: string[];
  order: number;
}

export interface ScenarioFieldRule {
  key: string;
  label: string;
  required: boolean;
  default: unknown;
  unit: string;
  visible_when: ScenarioCondition;
  validate: Record<string, unknown>;
  step_id: string;
  group_id: string;
}

export interface PublicationScenario {
  scenario_id: string;
  category_id: string;
  version: number;
  title: string;
  description: string;
  source: 'database' | 'legacy';
  resolved_from: string;
  inherit_parent: boolean;
}

export interface ClassificationLevel {
  key: string;
  label: string;
  dict?: string | null;
  dict_id?: string | null;
  required?: boolean;
  depends_on?: Array<{ key: string; value?: string }>;
}

export interface CategorySchema {
  category: { id: string; name: string; slug: string; path: string | null; depth: number };
  levels: ClassificationLevel[];
  attributes: AttributeDefinition[];
  dicts: Array<{ id: string; key: string; name: string; entity_kind: string }>;
  scenario?: PublicationScenario;
  steps?: ScenarioStep[];
  groups?: ScenarioGroup[];
  field_rules?: Record<string, ScenarioFieldRule>;
  validation_rules?: Array<Record<string, unknown>>;
  photo_rules?: ScenarioPhotoRule[];
  preview_sections?: ScenarioPreviewSection[];
  card_fields?: string[];
  scenario_version?: number;
}

export interface DictItem {
  id: string;
  dict_id: string;
  parent_id: string | null;
  name: string;
  slug: string;
  code: string | null;
  aliases?: string[];
  meta?: Record<string, unknown>;
  sort_order: number;
  dict_name?: string | null;
}

export interface CatalogDict {
  id: string;
  key: string;
  name: string;
  entity_kind: string;
  is_global: boolean;
  is_archived?: boolean;
  sort_order?: number;
}

/** Структурированный адрес (тип поля `address`). */
export interface AddressValue {
  country?: string;
  region?: string;
  city?: string;
  district?: string;
  street?: string;
  house?: string;
  extra?: string;
}

/** Географические координаты (тип поля `coordinates`). */
export interface CoordinatesValue {
  lat?: number | string;
  lng?: number | string;
}

/** Каноничное значение характеристики в мастере. */
export type FieldValue =
  | string | number | boolean | string[]
  | { min?: string; max?: string }
  | AddressValue | CoordinatesValue
  | null;
export type AttributeValues = Record<string, FieldValue>;
