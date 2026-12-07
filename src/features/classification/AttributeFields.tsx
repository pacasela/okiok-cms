/* eslint-disable react-refresh/only-export-components -- rule only affects dev Fast Refresh; splitting exports is a separate refactor */
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { DictionarySelect } from './DictionarySelect';
import { flatValues, isEmptyValue, isFieldVisible, withDependentReset } from './serialize';
import type { AttributeDefinition, AttributeValues, FieldValue } from './types';

interface Props {
  /** Один реестр характеристик: мастер, фильтры и карточка читают его отсюда. */
  defs: AttributeDefinition[];
  values: AttributeValues;
  onChange: (next: AttributeValues) => void;
  /** Ошибки сервера/формы, ключ — key характеристики. */
  errors?: Record<string, string>;
  /** compact — панель фильтров, form — мастер публикации. */
  mode?: 'filters' | 'form';
  className?: string;
}

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/i;
const STATE_NUMBER_RE = /^[АВЕКМНОРСТУХABEKMHOPCTYX]\d{3}[АВЕКМНОРСТУХABEKMHOPCTYX]{2}\d{2,3}$/i;

/**
 * Универсальный рендерер характеристик. Поддерживает все типы полей реестра
 * и зависимые значения. Стили только на токенах темы (ok-cls-*), поэтому
 * компонент одинаково выглядит в светлой и тёмной темах OkiOk.
 */
export function AttributeFields({
  defs,
  values,
  onChange,
  errors = {},
  mode = 'form',
  className = '',
}: Props) {
  const visible = useMemo(
    () => defs.filter((d) => {
      // В фильтрах решает is_filterable из единого реестра, а не show_in_form:
      // поле может быть скрыто в мастере, но оставаться доступным в поиске.
      const allowed = mode === 'filters'
        ? d.is_filterable === true
        : d.show_in_form !== false;
      return allowed
        && !(mode === 'filters' && (d.sensitive_kind || d.type === 'vin' || d.type === 'state_number'))
        && isFieldVisible(d, values);
    }),
    [defs, values, mode]
  );
  // Несколько dependent-полей могут быть выбраны в одном React-батче, пока
  // props.values ещё не обновился. Держим актуальные значения в ref, чтобы
  // каждое следующее изменение читало уже установленное предыдущее значение.
  const valuesRef = useRef(values);
  useEffect(() => { valuesRef.current = values; }, [values]);
  if (!visible.length) return null;

  function set(key: string, value: FieldValue | undefined) {
    const next = withDependentReset(defs, valuesRef.current, key, value);
    valuesRef.current = next;
    onChange(next);
  }

  return (
    <div className={`ok-cls-grid ${mode === 'filters' ? 'is-compact' : ''} ${className}`.trim()}>
      {visible.map((def) => {
        const parentKey = def.depends_on?.[0]?.key;
        const parentValue = parentKey ? values[parentKey] : undefined;
        // Для зависимого справочника («модель» после «марки») передаём ID
        // родителя — сервер отдаст только его детей, не всё дерево моделей.
        const parentId = def.parentId ?? (typeof parentValue === 'string' ? parentValue : null);
        return (
          <Field
            key={def.id}
            def={def}
            value={values[def.key]}
            error={errors[def.key] ?? errors[`filter_${def.key}`]}
            mode={mode}
            parentId={parentId}
            onChange={(v) => set(def.key, v)}
          />
        );
      })}
    </div>
  );
}

interface FieldProps {
  def: AttributeDefinition;
  value: FieldValue | undefined;
  error?: string;
  mode: 'filters' | 'form';
  parentId?: string | null;
  onChange: (value: FieldValue | undefined) => void;
}

function Field({ def, value, error, mode, parentId, onChange }: FieldProps) {
  const label = (
    <span className="ok-cls-label">
      {def.label}
      {def.is_required && <b className="ok-cls-required" aria-hidden="true">*</b>}
      {def.unit && <small className="ok-cls-unit">{def.unit}</small>}
    </span>
  );
  const wrap = (children: ReactNode, wide = false, showHint = true) => (
    <div className={`ok-cls-field ${wide ? 'is-wide' : ''} ${error ? 'has-error' : ''}`}>
      {label}
      {children}
      {error && <span className="ok-cls-error" role="alert">{error}</span>}
      {showHint && def.placeholder && !error && <span className="ok-cls-hint">{def.placeholder}</span>}
    </div>
  );

  // --- Справочник: ленивая загрузка только выбранного уровня ---
  if (def.type === 'dictionary' && def.dict) {
    return wrap(
      <DictionarySelect
        dictKey={def.dict}
        value={typeof value === 'string' ? value : ''}
        parentId={parentId ?? null}
        placeholder={def.placeholder || 'Выберите значение'}
        hasError={!!error}
        label={undefined}
        onChange={(id) => onChange(id || undefined)}
      />,
      false,
      false // placeholder уже показан внутри комбобокса — одной строкой
    );
  }

  // --- Чекбокс ---
  if (def.type === 'checkbox') {
    return (
      <label className={`ok-cls-check ${error ? 'has-error' : ''}`}>
        <input
          type="checkbox"
          checked={value === true || value === 'true'}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>{def.label}</span>
        {error && <span className="ok-cls-error" role="alert">{error}</span>}
      </label>
    );
  }

  // --- Переключатель ---
  if (def.type === 'switch') {
    const checked = value === true || value === 'true';
    return (
      <label className={`ok-cls-check ok-cls-switch ${error ? 'has-error' : ''}`}>
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>{def.label}</span>
        {error && <span className="ok-cls-error" role="alert">{error}</span>}
      </label>
    );
  }

  // --- Адрес: структурированный объект ---
  if (def.type === 'address') {
    const cur = value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : {};
    const parts: Array<{ key: string; label: string; placeholder: string }> = [
      { key: 'country', label: 'Страна', placeholder: 'Россия' },
      { key: 'region', label: 'Регион', placeholder: 'Московская область' },
      { key: 'city', label: 'Город', placeholder: 'Москва' },
      { key: 'district', label: 'Район', placeholder: 'Центральный' },
      { key: 'street', label: 'Улица', placeholder: 'Название улицы' },
      { key: 'house', label: 'Дом', placeholder: '12, корп. 1' },
      { key: 'extra', label: 'Дополнительно', placeholder: 'Квартира, ориентир' },
    ];
    return wrap(
      <div className="ok-cls-address">
        {parts.map((part) => (
          <label className="ok-cls-address-part" key={part.key}>
            <span>{part.label}</span>
            <input
              type="text"
              value={typeof cur[part.key] === 'string' ? String(cur[part.key]) : ''}
              placeholder={part.placeholder}
              onChange={(e) => onChange({ ...cur, [part.key]: e.target.value })}
            />
          </label>
        ))}
      </div>,
      true
    );
  }

  // --- Координаты ---
  if (def.type === 'coordinates') {
    const cur = value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : {};
    return wrap(
      <div className="ok-cls-range">
        <input
          type="number"
          step="any"
          inputMode="decimal"
          value={cur.lat === undefined || cur.lat === null ? '' : String(cur.lat)}
          placeholder="Широта"
          aria-label={`${def.label}: широта`}
          onChange={(e) => onChange({ ...cur, lat: e.target.value })}
        />
        <span className="ok-cls-range-sep">/</span>
        <input
          type="number"
          step="any"
          inputMode="decimal"
          value={cur.lng === undefined || cur.lng === null ? '' : String(cur.lng)}
          placeholder="Долгота"
          aria-label={`${def.label}: долгота`}
          onChange={(e) => onChange({ ...cur, lng: e.target.value })}
        />
      </div>,
      true
    );
  }

  // --- Диапазон ---
  if (def.type === 'range') {
    const cur = value && typeof value === 'object' && !Array.isArray(value)
      ? value as { min?: string; max?: string }
      : {};
    return wrap(
      <div className="ok-cls-range">
        <input
          type="number"
          inputMode="decimal"
          value={cur.min ?? ''}
          min={def.min_value ?? undefined}
          max={def.max_value ?? undefined}
          onChange={(e) => onChange({ ...cur, min: e.target.value })}
          placeholder={def.min_value != null ? String(def.min_value) : 'от'}
          aria-label={`${def.label} от`}
        />
        <span className="ok-cls-range-sep">—</span>
        <input
          type="number"
          inputMode="decimal"
          value={cur.max ?? ''}
          min={def.min_value ?? undefined}
          max={def.max_value ?? undefined}
          onChange={(e) => onChange({ ...cur, max: e.target.value })}
          placeholder={def.max_value != null ? String(def.max_value) : 'до'}
          aria-label={`${def.label} до`}
        />
      </div>,
      mode === 'filters'
    );
  }

  // --- Множественный выбор ---
  if (def.type === 'multiselect') {
    const selected = Array.isArray(value) ? value.map(String) : [];
    return wrap(
      <div className="ok-cls-chips">
        {(def.options ?? []).map((o) => {
          const active = selected.includes(String(o.value));
          return (
            <button
              type="button"
              key={o.value}
              className={`ok-cls-chip ${active ? 'is-active' : ''}`}
              aria-pressed={active}
              onClick={() =>
                onChange(active ? selected.filter((v) => v !== String(o.value)) : [...selected, String(o.value)])
              }
            >
              {o.label}
            </button>
          );
        })}
      </div>,
      true
    );
  }

  // --- Одиночный выбор ---
  if (def.type === 'select') {
    const options = def.options ?? [];
    if (mode === 'filters' && options.length <= 8) {
      const current = typeof value === 'string' ? value : '';
      return wrap(
        <div className="ok-cls-chips">
          {options.map((o) => (
            <button
              type="button"
              key={o.value}
              className={`ok-cls-chip ${current === String(o.value) ? 'is-active' : ''}`}
              aria-pressed={current === String(o.value)}
              onClick={() => onChange(current === String(o.value) ? undefined : String(o.value))}
            >
              {o.label}
            </button>
          ))}
        </div>,
        true
      );
    }
    return wrap(
      <select
        value={typeof value === 'string' ? value : ''}
        className={error ? 'has-error' : ''}
        onChange={(e) => onChange(e.target.value || undefined)}
      >
        <option value="">{mode === 'filters' ? 'Любое' : 'Выберите значение'}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    );
  }

  // --- Защищённые поля: VIN / госномер ---
  if (def.sensitive_kind || def.type === 'vin' || def.type === 'state_number') {
    const kind = def.sensitive_kind ?? (def.type === 'vin' ? 'vin' : 'state_number');
    const raw = typeof value === 'string' ? value : '';
    const invalid = raw.length > 0 && !(kind === 'vin' ? VIN_RE : STATE_NUMBER_RE).test(raw.replace(/[\s-]/g, '').toUpperCase());
    return wrap(
      <input
        type="text"
        value={raw}
        maxLength={kind === 'vin' ? 17 : 12}
        className={error || invalid ? 'has-error' : ''}
        onChange={(e) => onChange(e.target.value.toUpperCase())}
        placeholder={kind === 'vin' ? '17 символов, латиница и цифры' : 'А123ВС77'}
        aria-invalid={invalid || !!error}
        autoComplete="off"
      />
    );
  }

  // --- Число / дата / цвет / текст ---
  const inputType = def.type === 'number' ? 'number' : def.type === 'date' ? 'date' : def.type === 'color' ? 'color' : 'text';
  return wrap(
    <input
      type={inputType}
      inputMode={def.type === 'number' ? 'decimal' : 'text'}
      value={typeof value === 'string' || typeof value === 'number' ? String(value) : ''}
      min={def.type === 'number' ? def.min_value ?? undefined : undefined}
      max={def.type === 'number' ? def.max_value ?? undefined : undefined}
      className={error ? 'has-error' : ''}
      onChange={(e) => onChange(e.target.value || undefined)}
      placeholder={def.placeholder ?? ''}
    />
  );
}

/**
 * Подпись выбранных значений для предпросмотра и чипов каталога.
 * Для справочников подставляем человекочитаемые названия по стабильному ID.
 */
export function attributeSummary(
  defs: AttributeDefinition[],
  values: AttributeValues,
  dictLabels: Record<string, string> = {}
): string {
  return defs
    .filter((d) => isFieldVisible(d, values) && !isEmptyValue(values[d.key]))
    .map((d) => {
      const v = values[d.key];
      const parts = flatValues(v);
      const labels = parts.map((part) => {
        if (d.type === 'dictionary' || d.dict) return dictLabels[part] ?? part;
        if (d.type === 'select' || d.type === 'multiselect') {
          return (d.options ?? []).find((o) => String(o.value) === part)?.label ?? part;
        }
        return part;
      });
      const unit = d.unit ? ` ${d.unit}` : '';
      return `${d.label}: ${labels.join(', ')}${unit}`;
    })
    .join(' · ');
}
