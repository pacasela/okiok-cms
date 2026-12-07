import { useEffect, useState, useCallback, useRef } from 'react';
import {
  GripVertical, Eye, EyeOff, ChevronDown, ChevronUp, Save,
  ArrowUp, ArrowDown, RotateCcw, Sparkles, Star, Crown, Flame,
  LayoutList, MessageSquare, Store,
} from 'lucide-react';
import { toast } from '@/components/Toast';
import { getHomeConfig, saveHomeConfig } from '@/lib/api';
import { HomeConfig } from '@/lib/api';

const MODULE_META: Record<string, { icon: typeof Sparkles; color: string }> = {
  hero: { icon: Sparkles, color: 'var(--primary)' },
  categories: { icon: LayoutList, color: 'var(--primary)' },
  companies: { icon: Store, color: 'var(--success)' },
  // Legacy-ключ для конфигов, сохранённых до замены сторис на магазины.
  stories: { icon: MessageSquare, color: 'var(--success)' },
  premium: { icon: Crown, color: 'var(--primary)' },
  featured: { icon: Star, color: 'var(--primary)' },
  listings: { icon: Flame, color: 'var(--error)' },
  auctions: { icon: Sparkles, color: 'var(--primary)' },
};

function defaultConfig(): HomeConfig {
  return {
    modules: [
      { id: 'hero', type: 'hero', enabled: true, order: 0, title: 'Hero-баннер', settings: { heroTitle: 'Найдите всё, что нужно', heroSubtitle: 'Тысячи объявлений по всей стране', showCTA: true, ctaText: 'Разместить объявление', showPaidButton: true, paidButtonText: 'Платные услуги' } },
      { id: 'categories', type: 'categories', enabled: true, order: 1, title: 'Каталог категорий', settings: { sectionTitle: 'Каталог', showOnMobile: false, maxItems: 12, showAllLink: true, allLinkText: 'Все категории', bordered: true } },
      { id: 'companies', type: 'companies', enabled: true, order: 2, title: 'Шопы (Магазины)', settings: { sectionTitle: 'Шопы (Магазины)', gradient: true } },
      { id: 'premium', type: 'premium', enabled: true, order: 3, title: 'Премиум-магазины', settings: { sectionTitle: 'Премиум-магазины', showRating: true, showDescription: true, cardWidth: 200 } },
      { id: 'featured', type: 'featured', enabled: true, order: 4, title: 'VIP-объявления', settings: { sectionTitle: 'VIP', showAllLink: true, allLinkText: 'Все', cardWidth: 240, maxItems: 10 } },
      { id: 'listings', type: 'listings', enabled: true, order: 5, title: 'Новые объявления', settings: { sectionTitle: 'Новые объявления', showAllLink: true, allLinkText: 'Все объявления', showLoadMore: true, limit: 50 } },
      { id: 'auctions', type: 'auctions', enabled: true, order: 6, title: 'Аукционы', settings: { sectionTitle: 'Аукционы', showAllLink: true, allLinkText: 'Все', maxItems: 8 } },
    ],
    global: { sectionSpacing: 'normal', buttonStyle: 'rounded', sectionRadius: 'rounded-3xl' },
  };
}

// Settings schema for each module type — which fields to show in editor
const SETTINGS_SCHEMA: Record<string, { key: string; label: string; type: 'text' | 'toggle' | 'number' | 'select'; options?: { value: string; label: string }[] }[]> = {
  hero: [
    { key: 'heroTitle', label: 'Заголовок', type: 'text' },
    { key: 'heroSubtitle', label: 'Подзаголовок', type: 'text' },
    { key: 'showCTA', label: 'Показать кнопку "Разместить"', type: 'toggle' },
    { key: 'ctaText', label: 'Текст кнопки', type: 'text' },
    { key: 'showPaidButton', label: 'Показать кнопку "Платные услуги"', type: 'toggle' },
    { key: 'paidButtonText', label: 'Текст кнопки услуг', type: 'text' },
  ],
  categories: [
    { key: 'sectionTitle', label: 'Заголовок секции', type: 'text' },
    { key: 'showOnMobile', label: 'Показать на мобилке', type: 'toggle' },
    { key: 'maxItems', label: 'Макс. категорий', type: 'number' },
    { key: 'showAllLink', label: 'Ссылка "Все"', type: 'toggle' },
    { key: 'allLinkText', label: 'Текст ссылки', type: 'text' },
    { key: 'bordered', label: 'Рамка вокруг', type: 'toggle' },
  ],
  companies: [
    { key: 'sectionTitle', label: 'Заголовок секции', type: 'text' },
    { key: 'gradient', label: 'Градиентная рамка', type: 'toggle' },
  ],
  stories: [
    { key: 'sectionTitle', label: 'Заголовок секции', type: 'text' },
    { key: 'gradient', label: 'Градиентная рамка', type: 'toggle' },
  ],
  premium: [
    { key: 'sectionTitle', label: 'Заголовок секции', type: 'text' },
    { key: 'showRating', label: 'Показать рейтинг', type: 'toggle' },
    { key: 'showDescription', label: 'Показать описание', type: 'toggle' },
    { key: 'cardWidth', label: 'Ширина карточки (px)', type: 'number' },
  ],
  featured: [
    { key: 'sectionTitle', label: 'Заголовок секции', type: 'text' },
    { key: 'showAllLink', label: 'Ссылка "Все"', type: 'toggle' },
    { key: 'allLinkText', label: 'Текст ссылки', type: 'text' },
    { key: 'cardWidth', label: 'Ширина карточки (px)', type: 'number' },
    { key: 'maxItems', label: 'Макс. объявлений', type: 'number' },
  ],
  listings: [
    { key: 'sectionTitle', label: 'Заголовок секции', type: 'text' },
    { key: 'showAllLink', label: 'Ссылка "Все"', type: 'toggle' },
    { key: 'allLinkText', label: 'Текст ссылки', type: 'text' },
    { key: 'showLoadMore', label: 'Кнопка "Показать ещё"', type: 'toggle' },
    { key: 'limit', label: 'Лимит объявлений', type: 'number' },
  ],
  auctions: [
    { key: 'sectionTitle', label: 'Заголовок секции', type: 'text' },
    { key: 'showAllLink', label: 'Ссылка "Все"', type: 'toggle' },
    { key: 'allLinkText', label: 'Текст ссылки', type: 'text' },
    { key: 'maxItems', label: 'Макс. аукционов', type: 'number' },
  ],
};

interface HomeBuilderProps {
  onPreview?: () => void;
}

export function HomeBuilder({ onPreview }: HomeBuilderProps) {
  const [config, setConfig] = useState<HomeConfig>(defaultConfig);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const dragItem = useRef<number | null>(null);
  const dragOver = useRef<number | null>(null);

  useEffect(() => {
    getHomeConfig()
      .then((c) => {
        if (c?.modules?.length) setConfig(c);
      })
      .catch(() => setConfig(defaultConfig()))
      .finally(() => setLoading(false));
  }, []);

  const moveModule = useCallback((from: number, to: number) => {
    setConfig((prev) => {
      const mods = [...prev.modules];
      const [moved] = mods.splice(from, 1);
      mods.splice(to, 0, moved);
      return { ...prev, modules: mods.map((m, i) => ({ ...m, order: i })) };
    });
  }, []);

  const toggleModule = useCallback((id: string) => {
    setConfig((prev) => ({
      ...prev,
      modules: prev.modules.map((m) => m.id === id ? { ...m, enabled: !m.enabled } : m),
    }));
  }, []);

  const updateSetting = useCallback((id: string, key: string, value: string | number | boolean) => {
    setConfig((prev) => ({
      ...prev,
      modules: prev.modules.map((m) => m.id === id ? { ...m, settings: { ...m.settings, [key]: value } } : m),
    }));
  }, []);

  const updateGlobal = useCallback((key: string, value: string) => {
    setConfig((prev) => ({ ...prev, global: { ...prev.global, [key]: value } }));
  }, []);

  async function handleSave() {
    setSaving(true);
    try {
      await saveHomeConfig(config);
      toast.success('Конфигурация главной сохранена');
    } catch {
      toast.error('Не удалось сохранить');
    }
    setSaving(false);
  }

  function handleDragStart(idx: number) { dragItem.current = idx; }
  function handleDragEnter(idx: number) { dragOver.current = idx; }
  function handleDragEnd() {
    if (dragItem.current !== null && dragOver.current !== null && dragItem.current !== dragOver.current) {
      moveModule(dragItem.current, dragOver.current);
    }
    dragItem.current = null;
    dragOver.current = null;
  }
  function handleDragOver(e: React.DragEvent) { e.preventDefault(); }

  if (loading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="skeleton" style={{ height: 120, borderRadius: 20 }} />
        <div className="skeleton" style={{ height: 260, borderRadius: 20 }} />
      </div>
    );
  }

  return (
    <div>
      <div className="ok-page-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 13, minWidth: 0 }}>
          <span
            style={{
              width: 46,
              height: 46,
              flexShrink: 0,
              display: 'grid',
              placeItems: 'center',
              borderRadius: 14,
              background: 'var(--primary-container)',
              color: 'var(--on-container)',
            }}
          >
            <LayoutList size={22} />
          </span>
          <div style={{ minWidth: 0 }}>
            <p className="ok-eyebrow">Главная страница</p>
            <h1 style={{ fontSize: 26 }}>Конструктор главной</h1>
            <p>Перетаскивайте модули, настраивайте содержимое и стиль</p>
          </div>
        </div>
        <div className="ok-toolbar">
          {onPreview && (
            <button type="button" onClick={onPreview} className="btn btn-outline">
              <Eye size={16} /> Предпросмотр
            </button>
          )}
          <button type="button" onClick={handleSave} disabled={saving} className="btn btn-primary">
            <Save size={16} /> {saving ? 'Сохранение…' : 'Сохранить'}
          </button>
        </div>
      </div>

      {/* Global settings */}
      <section className="ok-panel" style={{ marginBottom: 14 }}>
        <div className="ok-panel-head">
          <h2>Глобальные настройки</h2>
        </div>
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
          <label className="ok-field">
            Отступы между секциями
            <select value={config.global.sectionSpacing ?? 'normal'} onChange={(e) => updateGlobal('sectionSpacing', e.target.value)}>
              <option value="compact">Компактные</option>
              <option value="normal">Обычные</option>
              <option value="spacious">Широкие</option>
            </select>
          </label>
          <label className="ok-field">
            Стиль кнопок
            <select value={config.global.buttonStyle ?? 'rounded'} onChange={(e) => updateGlobal('buttonStyle', e.target.value)}>
              <option value="rounded">Скруглённые</option>
              <option value="pill">Каплевидные</option>
              <option value="square">Прямоугольные</option>
            </select>
          </label>
          <label className="ok-field">
            Скругление секций
            <select value={config.global.sectionRadius ?? 'rounded-3xl'} onChange={(e) => updateGlobal('sectionRadius', e.target.value)}>
              <option value="rounded-none">Без скругления</option>
              <option value="rounded-xl">Маленькое (xl)</option>
              <option value="rounded-2xl">Среднее (2xl)</option>
              <option value="rounded-3xl">Большое (3xl)</option>
            </select>
          </label>
        </div>
      </section>

      {/* Module list */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {config.modules.map((mod, idx) => {
          const meta = MODULE_META[mod.type] ?? { icon: Sparkles, color: 'var(--muted)' };
          const Icon = meta.icon;
          const expanded = expandedId === mod.id;
          const schema = SETTINGS_SCHEMA[mod.type] ?? [];

          return (
            <div
              key={mod.id}
              draggable
              onDragStart={() => handleDragStart(idx)}
              onDragEnter={() => handleDragEnter(idx)}
              onDragEnd={handleDragEnd}
              onDragOver={handleDragOver}
              style={{
                border: '1px solid var(--outline)',
                borderRadius: 18,
                background: 'var(--card)',
                overflow: 'hidden',
                transition: 'opacity 0.2s ease',
                opacity: mod.enabled ? 1 : 0.55,
              }}
            >
              {/* Module header row */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px' }}>
                {/* Drag handle */}
                <div style={{ cursor: 'grab', color: 'var(--muted)', display: 'flex' }} className="active:cursor-grabbing">
                  <GripVertical size={18} />
                </div>

                {/* Icon + title */}
                <Icon size={18} style={{ color: meta.color, flexShrink: 0 }} />
                <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 650, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {mod.title}
                </span>

                {/* Position controls */}
                <button
                  type="button"
                  onClick={() => idx > 0 && moveModule(idx, idx - 1)}
                  disabled={idx === 0}
                  style={{ padding: 4, borderRadius: 8, background: 'none', border: 0, cursor: 'pointer', color: 'var(--muted)' }}
                  aria-label="Выше"
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => idx < config.modules.length - 1 && moveModule(idx, idx + 1)}
                  disabled={idx === config.modules.length - 1}
                  style={{ padding: 4, borderRadius: 8, background: 'none', border: 0, cursor: 'pointer', color: 'var(--muted)' }}
                  aria-label="Ниже"
                >
                  <ArrowDown size={14} />
                </button>

                {/* Toggle */}
                <button
                  type="button"
                  onClick={() => toggleModule(mod.id)}
                  style={{
                    padding: 4,
                    borderRadius: 999,
                    background: 'none',
                    border: 0,
                    cursor: 'pointer',
                    color: mod.enabled ? 'var(--success)' : 'var(--muted)',
                  }}
                  title={mod.enabled ? 'Скрыть' : 'Показать'}
                  aria-pressed={mod.enabled}
                >
                  {mod.enabled ? <Eye size={18} /> : <EyeOff size={18} />}
                </button>

                {/* Expand */}
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : mod.id)}
                  style={{ padding: 4, borderRadius: 8, background: 'none', border: 0, cursor: 'pointer', color: 'var(--muted)' }}
                  aria-label={expanded ? 'Свернуть' : 'Настроить'}
                >
                  {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>
              </div>

              {/* Expanded settings */}
              {expanded && schema.length > 0 && (
                <div style={{ borderTop: '1px solid var(--outline)', padding: '12px 14px 14px' }}>
                  <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
                    {schema.map((field) => (
                      <div key={field.key} style={{ minWidth: 0 }}>
                        <label className="ok-field">
                          {field.label}
                          {field.type === 'text' && (
                            <input
                              value={String(mod.settings[field.key] ?? '')}
                              onChange={(e) => updateSetting(mod.id, field.key, e.target.value)}
                            />
                          )}
                          {field.type === 'number' && (
                            <input
                              type="number"
                              value={Number(mod.settings[field.key] ?? 0)}
                              onChange={(e) => updateSetting(mod.id, field.key, parseInt(e.target.value) || 0)}
                            />
                          )}
                          {field.type === 'select' && field.options && (
                            <select
                              value={String(mod.settings[field.key] ?? '')}
                              onChange={(e) => updateSetting(mod.id, field.key, e.target.value)}
                            >
                              {field.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                            </select>
                          )}
                        </label>
                        {field.type === 'toggle' && (
                          <button
                            type="button"
                            onClick={() => updateSetting(mod.id, field.key, !mod.settings[field.key])}
                            style={{
                              marginTop: 6,
                              display: 'flex',
                              height: 26,
                              width: 46,
                              alignItems: 'center',
                              borderRadius: 999,
                              border: 0,
                              cursor: 'pointer',
                              background: mod.settings[field.key] ? 'var(--primary)' : 'var(--outline)',
                              transition: 'background 0.2s ease',
                            }}
                            aria-pressed={!!mod.settings[field.key]}
                          >
                            <span
                              style={{
                                marginLeft: 3,
                                height: 20,
                                width: 20,
                                borderRadius: '50%',
                                background: 'var(--surface)',
                                boxShadow: '0 1px 3px rgba(0,0,0,0.25)',
                                transition: 'transform 0.2s ease',
                                transform: mod.settings[field.key] ? 'translateX(20px)' : undefined,
                              }}
                            />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Reset button */}
      <button
        type="button"
        onClick={() => { setConfig(defaultConfig()); toast.info('Конфигурация сброшена (не сохранена)'); }}
        style={{
          marginTop: 14,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 12.5,
          color: 'var(--muted)',
          background: 'none',
          border: 0,
          cursor: 'pointer',
        }}
      >
        <RotateCcw size={14} /> Сбросить к дефолту
      </button>
    </div>
  );
}
