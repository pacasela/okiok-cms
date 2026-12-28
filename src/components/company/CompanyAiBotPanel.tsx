import { useCallback, useEffect, useState } from 'react';
import { Bot, Loader2, Save, Send, Sparkles } from 'lucide-react';
import {
  getCompanyAiBot,
  saveCompanyAiBot,
  testCompanyAiBot,
  type CompanyAiBotSettings,
  type CompanyAiBotState,
} from '@/lib/api';
import { navigate } from '@/lib/router';
import { formatExpiryDate, getErrorMessage } from '@/lib/utils';
import { toast } from '@/components/Toast';

const EMPTY_FORM: CompanyAiBotSettings = {
  enabled: false,
  name: 'AI-помощник',
  greeting: '',
  instructions: '',
  fallback: '',
  notify_owner: true,
};

/**
 * Раздел «AI-помощник» кабинета компании: подключение платной услуги,
 * настройка поведения бота и проверка ответа GigaChat до сохранения.
 */
export function CompanyAiBotPanel({ companyId, onReload }: { companyId: string; onReload: () => Promise<void> }) {
  const [state, setState] = useState<CompanyAiBotState | null>(null);
  const [form, setForm] = useState<CompanyAiBotSettings>(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testMsg, setTestMsg] = useState('');
  const [testBusy, setTestBusy] = useState(false);
  const [testLog, setTestLog] = useState<{ role: 'user' | 'bot'; text: string }[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const data = await getCompanyAiBot(companyId);
      setState(data);
      setForm({ ...EMPTY_FORM, ...data.bot });
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => { void load(); }, [load]);

  const set = <K extends keyof CompanyAiBotSettings>(key: K, value: CompanyAiBotSettings[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      const bot = await saveCompanyAiBot(companyId, form);
      setForm({ ...EMPTY_FORM, ...bot });
      setState((prev) => (prev ? { ...prev, bot } : prev));
      toast.success('Настройки AI-помощника сохранены');
      await onReload();
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось сохранить настройки'));
    } finally {
      setSaving(false);
    }
  }

  async function runTest() {
    const message = testMsg.trim();
    if (!message || testBusy) return;
    setTestBusy(true);
    setTestLog((prev) => [...prev, { role: 'user', text: message }]);
    setTestMsg('');
    try {
      const reply = await testCompanyAiBot(companyId, message);
      setTestLog((prev) => [...prev, { role: 'bot', text: reply }]);
    } catch (e) {
      setTestLog((prev) => [...prev, { role: 'bot', text: getErrorMessage(e, 'GigaChat не ответил') }]);
    } finally {
      setTestBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="ok-cw-loading">
        <div className="ok-cw-panel skeleton" style={{ height: 220 }} />
      </div>
    );
  }

  if (failed || !state) {
    return (
      <div className="ok-cw-error">
        <span>Не удалось загрузить настройки AI-помощника.</span>
        <button type="button" className="btn btn-tonal" onClick={() => void load()}>
          Повторить
        </button>
      </div>
    );
  }

  const canEdit = state.can_edit;
  const active = state.active;

  return (
    <div className="ok-cw-stack">
      <section className="ok-cw-panel">
        <header className="ok-cw-panel-head">
          <div>
            <h3>AI-помощник в чате</h3>
            <p className="ok-muted" style={{ fontSize: 12.5, marginTop: 3 }}>
              Бот отвечает покупателям от лица магазина на базе GigaChat. Входит в пакеты «Продвинутый» и «Премиум».
            </p>
          </div>
          <span className={active ? 'badge' : 'badge ok-muted'} style={{ flexShrink: 0 }}>
            {active ? 'Подключено' : 'Не подключено'}
          </span>
        </header>
        <div className="ok-cw-panel-body">
          {active ? (
            <div className="ok-cw-kv">
              <div>
                <span>Действует до</span>
                <strong>{state.expires_at ? formatExpiryDate(state.expires_at) : '—'}</strong>
              </div>
              <div>
                <span>Ответов бота за 30 дней</span>
                <strong>{state.stats.replies_30d} · {state.stats.conversations_30d} диалогов</strong>
              </div>
              <div>
                <span>Продление</span>
                <button type="button" className="btn btn-tonal" onClick={() => navigate('/pricing?tab=company')}>
                  Продлить пакет
                </button>
              </div>
            </div>
          ) : (
            <div className="ok-cw-empty ok-cw-empty--small">
              <Bot size={24} />
              <p>AI-помощник отвечает покупателям круглосуточно и берёт на себя типовые вопросы.</p>
              <p className="ok-muted" style={{ fontSize: 12 }}>
                Подключается с пакетами «Продвинутый» или «Премиум».
              </p>
              <button type="button" className="btn btn-primary" onClick={() => navigate('/pricing?tab=company')}>
                <Sparkles size={14} /> Выбрать пакет
              </button>
            </div>
          )}
        </div>
      </section>

      <section className="ok-cw-panel">
        <header className="ok-cw-panel-head">
          <div>
            <h3>Настройки бота</h3>
            <p className="ok-muted" style={{ fontSize: 12.5, marginTop: 3 }}>
              {canEdit ? 'Изменения применяются к новым ответам в чате.' : 'Редактировать может только владелец компании.'}
            </p>
          </div>
          <button type="button" className="btn btn-primary" disabled={!canEdit || !active || saving} onClick={() => void save()}>
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            Сохранить
          </button>
        </header>
        <div className="ok-cw-panel-body ok-cw-stack">
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={form.enabled}
              disabled={!canEdit || !active}
              onChange={(e) => set('enabled', e.target.checked)}
            />
            Включить автоответы в чатах
          </label>

          <label className="ok-field">
            <span>Имя помощника</span>
            <input
              className="input"
              value={form.name}
              maxLength={60}
              disabled={!canEdit || !active}
              onChange={(e) => set('name', e.target.value)}
              placeholder="AI-помощник"
            />
          </label>

          <label className="ok-field">
            <span>Приветствие (для первого сообщения)</span>
            <textarea
              className="input"
              rows={2}
              value={form.greeting}
              maxLength={300}
              disabled={!canEdit || !active}
              onChange={(e) => set('greeting', e.target.value)}
              placeholder="Здравствуйте! Я помощник магазина, чем могу помочь?"
            />
          </label>

          <label className="ok-field">
            <span>Инструкции: как отвечать, тон, что предлагать</span>
            <textarea
              className="input"
              rows={6}
              value={form.instructions}
              maxLength={3000}
              disabled={!canEdit || !active}
              onChange={(e) => set('instructions', e.target.value)}
              placeholder="Например: отвечай дружелюбно и коротко; если товара нет в наличии, предложи похожий; всегда уточняй город доставки…"
            />
          </label>

          <label className="ok-field">
            <span>Фраза, если бот не уверен</span>
            <input
              className="input"
              value={form.fallback}
              maxLength={300}
              disabled={!canEdit || !active}
              onChange={(e) => set('fallback', e.target.value)}
              placeholder="Уточню у владельца магазина и вернусь с ответом."
            />
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={form.notify_owner}
              disabled={!canEdit || !active}
              onChange={(e) => set('notify_owner', e.target.checked)}
            />
            Уведомлять владельца, если бот не смог ответить
          </label>
        </div>
      </section>

      <section className="ok-cw-panel">
        <header className="ok-cw-panel-head">
          <div>
            <h3>Проверка ответа</h3>
            <p className="ok-muted" style={{ fontSize: 12.5, marginTop: 3 }}>
              Тестовый вопрос не попадает в реальные чаты и не тратит лимиты бота.
            </p>
          </div>
        </header>
        <div className="ok-cw-panel-body">
          <div className="ok-cw-stack" style={{ maxHeight: 280, overflowY: 'auto' }}>
            {testLog.length === 0 ? (
              <p className="ok-muted" style={{ fontSize: 12.5 }}>Задайте вопрос, чтобы увидеть, как ответит бот.</p>
            ) : (
              testLog.map((m, i) => (
                <div key={i} className={m.role === 'user' ? 'ok-bubble-row mine' : 'ok-bubble-row'}>
                  <div className={m.role === 'user' ? 'ok-bubble mine' : 'ok-bubble'}>
                    <p className="ok-bubble-text">{m.text}</p>
                  </div>
                </div>
              ))
            )}
            {testBusy && (
              <p className="ok-muted" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Loader2 size={13} className="animate-spin" /> GigaChat думает…
              </p>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <input
              className="input"
              value={testMsg}
              maxLength={500}
              disabled={!canEdit || !active || testBusy}
              onChange={(e) => setTestMsg(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void runTest(); }}
              placeholder="Например: есть ли доставка в Енакиево?"
            />
            <button
              type="button"
              className="btn btn-tonal"
              disabled={!canEdit || !active || testBusy || !testMsg.trim()}
              onClick={() => void runTest()}
            >
              {testBusy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
              Проверить
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
