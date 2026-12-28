import { useCallback, useEffect, useMemo, useState } from 'react';
import { Edit, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { OkModal } from '@/components/ui/OkModal';
import { toast } from '@/components/Toast';
import {
  createAdminSeoLanding,
  deleteAdminSeoLanding,
  fetchAdminSeoLandings,
  updateAdminSeoLanding,
  type SeoLanding,
  type SeoLandingInput,
} from '@/lib/api';
import { getErrorMessage } from '@/lib/utils';
import type { Category } from '@/lib/types';

interface FormState extends SeoLandingInput {
  id?: string;
  slug?: string;
}

const EMPTY_FORM: FormState = {
  category_id: null,
  city: '',
  filter_key: '',
  filter_value: '',
  h1: '',
  title: '',
  description: '',
  text_body: '',
  is_active: true,
};

/**
 * SEO-страницы админки: программные посадочные «категория × город × фильтр».
 * Адрес страницы на сайте: /l/<slug>.
 */
export function AdminSeoLandings({ categories }: { categories: Category[] }) {
  const [items, setItems] = useState<SeoLanding[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await fetchAdminSeoLandings());
    } catch (e) {
      setError(getErrorMessage(e, 'Не удалось загрузить страницы'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Плоский список категорий с полным путём для селекта.
  const flatCategories = useMemo(() => {
    const byId = new Map(categories.map((c) => [c.id, c]));
    const pathOf = (c: Category) => {
      const names: string[] = [];
      let cur: Category | undefined = c;
      while (cur) {
        names.unshift(cur.name);
        cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
      }
      return names.join(' / ');
    };
    return categories
      .map((c) => ({ id: c.id, label: pathOf(c) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'ru'));
  }, [categories]);

  async function save() {
    if (!form) return;
    setSaving(true);
    setError('');
    try {
      const payload: SeoLandingInput = {
        category_id: form.category_id || null,
        city: form.city ?? '',
        filter_key: form.filter_key || null,
        filter_value: form.filter_value || null,
        h1: form.h1 ?? '',
        title: form.title || null,
        description: form.description || null,
        text_body: form.text_body || null,
        is_active: form.is_active !== false,
      };
      if (form.id) await updateAdminSeoLanding(form.id, payload);
      else await createAdminSeoLanding(payload);
      toast.success(form.id ? 'Страница обновлена' : 'Страница создана');
      setForm(null);
      void load();
    } catch (e) {
      setError(getErrorMessage(e, 'Не удалось сохранить'));
    } finally {
      setSaving(false);
    }
  }

  async function remove(item: SeoLanding) {
    if (!window.confirm(`Удалить страницу «${item.h1}»?`)) return;
    try {
      await deleteAdminSeoLanding(item.id);
      toast.success('Страница удалена');
      void load();
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось удалить'));
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ fontSize: 20 }}>SEO-страницы</h2>
          <p style={{ color: 'var(--muted)', fontSize: 13 }}>
            Программные подборки «категория × город × фильтр» со своим H1, title и текстом. Адрес: /l/&lt;slug&gt;.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => { setError(''); setForm({ ...EMPTY_FORM }); }}>
          <Plus size={16} /> Создать
        </button>
      </div>

      {error && <p className="ok-field-error">{error}</p>}

      {loading ? (
        <div className="ok-form-card" style={{ color: 'var(--muted)' }}>Загрузка…</div>
      ) : items.length === 0 ? (
        <div className="ok-form-card" style={{ color: 'var(--muted)' }}>
          Страниц пока нет. Создайте первую подборку.
        </div>
      ) : (
        <div className="ok-form-card" style={{ margin: 0, overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--muted)' }}>
                <th style={{ padding: '6px 8px' }}>H1</th>
                <th style={{ padding: '6px 8px' }}>Категория</th>
                <th style={{ padding: '6px 8px' }}>Город</th>
                <th style={{ padding: '6px 8px' }}>Фильтр</th>
                <th style={{ padding: '6px 8px' }}>Просмотры</th>
                <th style={{ padding: '6px 8px' }}>Статус</th>
                <th style={{ padding: '6px 8px' }} />
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} style={{ borderTop: '1px solid var(--outline)' }}>
                  <td style={{ padding: '8px', maxWidth: 260 }}>
                    <div style={{ fontWeight: 600 }}>{item.h1}</div>
                    <a
                      href={`/l/${item.slug}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ fontSize: 11.5, color: 'var(--primary)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    >
                      /l/{item.slug} <ExternalLink size={11} />
                    </a>
                  </td>
                  <td style={{ padding: '8px', color: 'var(--muted)' }}>{item.category_name || '—'}</td>
                  <td style={{ padding: '8px', color: 'var(--muted)' }}>{item.city || '—'}</td>
                  <td style={{ padding: '8px', color: 'var(--muted)' }}>
                    {item.filter_key ? `${item.filter_key} = ${item.filter_value ?? ''}` : '—'}
                  </td>
                  <td style={{ padding: '8px' }}>{item.views_count}</td>
                  <td style={{ padding: '8px' }}>
                    <span className="badge" style={{ color: item.is_active ? 'var(--success)' : 'var(--muted)' }}>
                      {item.is_active ? 'активна' : 'выключена'}
                    </span>
                  </td>
                  <td style={{ padding: '8px', whiteSpace: 'nowrap' }}>
                    <button
                      type="button"
                      className="ok-icon-btn"
                      aria-label="Редактировать"
                      onClick={() => {
                        setError('');
                        setForm({
                          id: item.id,
                          slug: item.slug,
                          category_id: item.category_id,
                          city: item.city,
                          filter_key: item.filter_key ?? '',
                          filter_value: item.filter_value ?? '',
                          h1: item.h1,
                          title: item.title ?? '',
                          description: item.description ?? '',
                          text_body: item.text_body ?? '',
                          is_active: item.is_active,
                        });
                      }}
                    >
                      <Edit size={15} />
                    </button>
                    <button
                      type="button"
                      className="ok-icon-btn"
                      aria-label="Удалить"
                      style={{ color: 'var(--error)' }}
                      onClick={() => void remove(item)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <OkModal
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? 'Редактировать SEO-страницу' : 'Новая SEO-страница'}
        wide
      >
        {form && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="ok-form-row">
              <label className="ok-field">
                Категория
                <select
                  value={form.category_id ?? ''}
                  onChange={(e) => setForm({ ...form, category_id: e.target.value || null })}
                >
                  <option value="">Без категории</option>
                  {flatCategories.map((c) => (
                    <option key={c.id} value={c.id}>{c.label}</option>
                  ))}
                </select>
              </label>
              <label className="ok-field">
                Город
                <input
                  value={form.city ?? ''}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                  placeholder="Москва"
                  maxLength={120}
                />
              </label>
            </div>
            <div className="ok-form-row">
              <label className="ok-field">
                Ключ фильтра
                <input
                  value={form.filter_key ?? ''}
                  onChange={(e) => setForm({ ...form, filter_key: e.target.value })}
                  placeholder="brand"
                  maxLength={60}
                />
              </label>
              <label className="ok-field">
                Значение фильтра
                <input
                  value={form.filter_value ?? ''}
                  onChange={(e) => setForm({ ...form, filter_value: e.target.value })}
                  placeholder="Toyota"
                  maxLength={120}
                />
              </label>
            </div>
            <label className="ok-field">
              H1 <span style={{ color: 'var(--error)' }}>*</span>
              <input
                value={form.h1 ?? ''}
                onChange={(e) => setForm({ ...form, h1: e.target.value })}
                placeholder="Купить Toyota в Москве"
                maxLength={200}
              />
            </label>
            <label className="ok-field">
              Title
              <input
                value={form.title ?? ''}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="Toyota в Москве — объявления | OkiOk"
                maxLength={200}
              />
            </label>
            <label className="ok-field">
              Description
              <input
                value={form.description ?? ''}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Объявления Toyota в Москве: купить и продать."
                maxLength={400}
              />
            </label>
            <label className="ok-field">
              Текст страницы
              <textarea
                value={form.text_body ?? ''}
                onChange={(e) => setForm({ ...form, text_body: e.target.value })}
                rows={6}
                placeholder={'Абзацы текста для страницы.\nКаждая строка — отдельный абзац.'}
              />
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={form.is_active !== false}
                onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
              />
              Страница активна
            </label>
            {error && <p className="ok-field-error">{error}</p>}
            <div className="ok-form-actions">
              <button type="button" className="btn btn-outline" onClick={() => setForm(null)}>
                Отмена
              </button>
              <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
                {saving ? 'Сохраняем…' : 'Сохранить'}
              </button>
            </div>
          </div>
        )}
      </OkModal>
    </div>
  );
}
