import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { fetchDictItem, fetchDictItems } from './api';
import type { DictItem } from './types';

interface Props {
  dictKey: string;
  value: string;
  onChange: (id: string, item?: DictItem) => void;
  parentId?: string | null;
  placeholder?: string;
  disabled?: boolean;
  hasError?: boolean;
  searchable?: boolean;
  label?: string;
}

/**
 * Комбобокс справочника: одно поле ввода с выпадающими подсказками.
 *
 * Значение хранится как стабильный ID справочника; пользователь видит
 * человекочитаемое название. По мере ввода выполняется серверный поиск
 * (trigram-индекс в БД), поэтому работают марки/модели и их алиасы.
 * Загружается только запрошенный уровень: корни или дети выбранного родителя.
 */
export function DictionarySelect({
  dictKey, value, onChange, parentId = null,
  placeholder = 'Выберите значение', disabled = false, hasError = false,
  searchable = true, label,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = `ok-cls-combo-${dictKey.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [items, setItems] = useState<DictItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [selectedName, setSelectedName] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  // Подпись выбранного значения восстанавливаем по стабильному ID — даже если
  // элемент не попал в текущую страницу справочника.
  useEffect(() => {
    let cancelled = false;
    if (!value) {
      setSelectedName('');
      setQuery('');
      return;
    }
    fetchDictItem(value).then((item) => {
      if (!cancelled && item) setSelectedName(item.name);
    });
    return () => { cancelled = true; };
  }, [value]);

  // Ленивая загрузка одного уровня + поиск по строке ввода.
  useEffect(() => {
    if (!dictKey || disabled) {
      setItems([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      fetchDictItems(dictKey, {
        parent: parentId,
        search: query.trim(),
        limit: 100,
      })
        .then((r) => {
          if (cancelled) return;
          setItems(r.items);
          setActiveIndex(0);
        })
        .catch(() => { if (!cancelled) setItems([]); })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, query.trim() ? 200 : 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [dictKey, parentId, query, open, disabled]);

  // Клик вне компонента закрывает подсказки.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  function choose(item: DictItem) {
    onChange(item.id, item);
    setSelectedName(item.name);
    setQuery(item.name);
    setOpen(false);
    setActiveIndex(0);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (disabled || !searchable) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActiveIndex((i) => Math.min(i + 1, Math.max(items.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && open && items[activeIndex]) {
      e.preventDefault();
      choose(items[activeIndex]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      setQuery(selectedName);
    }
  }

  const shownValue = open ? query : (selectedName || '');

  return (
    <>
      {label && <span className="ok-cls-label">{label}</span>}
      <div className="ok-cls-combo" ref={rootRef}>
        <input
          className={`ok-cls-combo-input${hasError ? ' has-error' : ''}`}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label={label ?? dictKey}
          autoComplete="off"
          disabled={disabled}
          readOnly={!searchable}
          placeholder={placeholder}
          value={shownValue}
          onFocus={() => {
            if (disabled) return;
            setOpen(true);
            setQuery('');
            setActiveIndex(0);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActiveIndex(0);
          }}
          onKeyDown={onKeyDown}
        />
        {open && !disabled && (
          <div className="ok-cls-combo-menu" id={listId} role="listbox">
            {loading && <div className="ok-cls-combo-empty">Загрузка…</div>}
            {!loading && items.length === 0 && (
              <div className="ok-cls-combo-empty">Ничего не найдено</div>
            )}
            {items.map((item, idx) => (
              <div
                key={item.id}
                role="option"
                aria-selected={item.id === value}
                className={`ok-cls-combo-option${idx === activeIndex ? ' is-active' : ''}${item.id === value ? ' is-selected' : ''}`}
                onClick={() => choose(item)}
              >
                {item.name}
              </div>
            ))}
          </div>
        )}
      </div>
      {disabled && <span className="ok-cls-hint">Сначала выберите родительское значение</span>}
    </>
  );
}
