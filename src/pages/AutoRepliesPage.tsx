import { useState, useEffect } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { Breadcrumbs } from '@/components/Breadcrumbs';
import { toast } from '@/components/Toast';
import { useSEO } from '@/lib/seo';
import { fetchAutoReplies, createAutoReply, updateAutoReply, deleteAutoReply } from '@/lib/api';
import type { AutoReply } from '@/lib/api';
import type { SiteSettings, Category } from '@/lib/types';
import { Plus, Trash2, MessageSquare, ToggleLeft, ToggleRight } from 'lucide-react';

interface AutoRepliesPageProps {
  settings: SiteSettings | null;
  categories: Category[];
}

/**
 * Автоответы чат-бота в оформлении шаблона: панель добавления и список
 * правил. CRUD-логика прежняя.
 */
export function AutoRepliesPage({ settings, categories }: AutoRepliesPageProps) {
  const [replies, setReplies] = useState<AutoReply[]>([]);
  const [loading, setLoading] = useState(true);
  const [trigger, setTrigger] = useState('');
  const [response, setResponse] = useState('');
  const [saving, setSaving] = useState(false);

  useSEO({ title: 'Автоответы — Настройки чат-бота', noindex: true });

  useEffect(() => {
    (async () => {
      try {
        const data = await fetchAutoReplies();
        setReplies(data);
      } catch {
        toast.error('Не удалось загрузить автоответы');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function handleAdd() {
    if (!trigger.trim() || !response.trim()) {
      toast.error('Заполните триггер и ответ');
      return;
    }
    setSaving(true);
    try {
      const r = await createAutoReply({ trigger: trigger.trim(), response: response.trim() });
      setReplies((prev) => [...prev, r]);
      setTrigger('');
      setResponse('');
      toast.success('Автоответ добавлен');
    } catch {
      toast.error('Не удалось добавить');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    try {
      await deleteAutoReply(id);
      setReplies((prev) => prev.filter((r) => r.id !== id));
      toast.success('Удалено');
    } catch {
      toast.error('Не удалось удалить');
    }
  }

  async function handleToggle(id: string, isActive: boolean) {
    try {
      const r = await updateAutoReply(id, { is_active: !isActive });
      setReplies((prev) => prev.map((x) => (x.id === id ? r : x)));
    } catch {
      toast.error('Не удалось изменить');
    }
  }

  return (
    <AppLayout settings={settings} categories={categories} onSearch={() => {}}>
      <div style={{ maxWidth: 820, margin: '0 auto' }}>
        <Breadcrumbs items={[{ label: 'Автоответы' }]} />

        <div className="ok-page-head">
          <div style={{ minWidth: 0 }}>
            <p className="ok-eyebrow">Чат-бот</p>
            <h1>Автоответы</h1>
            <p>
              Настройте автоматические ответы на типовые вопросы покупателей.
              Когда сообщение содержит ваш триггер, продавец получит готовый ответ.
            </p>
          </div>
          <div className="ok-toolbar">
            <span
              className="badge"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 32 }}
            >
              <MessageSquare size={14} /> {replies.length} правил
            </span>
          </div>
        </div>

        {/* Add form */}
        <section className="ok-panel" style={{ marginBottom: 14 }}>
          <div className="ok-panel-head">
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Plus size={17} /> Новое правило
            </h2>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label className="ok-field">
              Триггер (ключевое слово)
              <input
                type="text"
                value={trigger}
                onChange={(e) => setTrigger(e.target.value)}
                placeholder="Например: доставка, оплата, размер"
              />
            </label>
            <label className="ok-field">
              Ответ
              <textarea
                value={response}
                onChange={(e) => setResponse(e.target.value)}
                placeholder="Текст автоматического ответа..."
                rows={3}
                style={{ resize: 'vertical', minHeight: 82 }}
              />
            </label>
            <div className="ok-form-actions">
              <button type="button" onClick={handleAdd} disabled={saving} className="btn btn-primary">
                {saving ? <span className="ok-spinner" /> : <><Plus size={17} /> Добавить</>}
              </button>
            </div>
          </div>
        </section>

        {/* List */}
        {loading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {[1, 2, 3].map((i) => (
              <div key={i} className="skeleton" style={{ height: 82, borderRadius: 18 }} />
            ))}
          </div>
        ) : replies.length === 0 ? (
          <div className="ok-empty-inline" style={{ textAlign: 'center' }}>
            <MessageSquare size={30} />
            <p>Пока нет автоответов</p>
            <p style={{ fontSize: 12.5 }}>Добавьте первое правило в форме выше.</p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {replies.map((r) => (
              <div
                key={r.id}
                className="ok-panel"
                style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: 16 }}
              >
                <button
                  type="button"
                  onClick={() => handleToggle(r.id, r.is_active)}
                  className="mt-1 shrink-0"
                  style={{ background: 'none', border: 0, cursor: 'pointer', color: 'var(--muted)' }}
                  aria-pressed={r.is_active}
                  title={r.is_active ? 'Выключить' : 'Включить'}
                >
                  {r.is_active ? (
                    <ToggleRight size={28} style={{ color: 'var(--success)' }} />
                  ) : (
                    <ToggleLeft size={28} />
                  )}
                </button>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <p style={{ fontSize: 13.5, fontWeight: 650, color: 'var(--text)' }}>
                    <span style={{ color: 'var(--primary)' }}>Триггер:</span> {r.trigger}
                  </p>
                  <p
                    className="ok-muted"
                    style={{ marginTop: 4, whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.6 }}
                  >
                    {r.response}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDelete(r.id)}
                  className="shrink-0"
                  style={{
                    background: 'none',
                    border: 0,
                    cursor: 'pointer',
                    color: 'var(--muted)',
                    padding: 4,
                  }}
                  aria-label="Удалить автоответ"
                >
                  <Trash2 size={18} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
