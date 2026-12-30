import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { Modal } from '@/components/Modal';
import { toast } from '@/components/Toast';
import { createAdminUser } from '@/lib/api';
import { getErrorMessage } from '@/lib/utils';

type CreatableRole = 'operator' | 'senior_operator' | 'admin' | 'user' | 'business';

interface RolePreset {
  role: CreatableRole;
  label: string;
  description: string;
  defaultName: string;
  staff: boolean;
  adminPanel: boolean;
}

const ROLE_PRESETS: RolePreset[] = [
  {
    role: 'operator',
    label: 'Оператор поддержки',
    description: 'Приложение OkiOk Support: обращения, пользователи, объявления, платежи и жалобы.',
    defaultName: 'Оператор поддержки',
    staff: true,
    adminPanel: false,
  },
  {
    role: 'senior_operator',
    label: 'Старший оператор',
    description: 'Все обращения, передача тикетов и статистика сотрудников в OkiOk Support.',
    defaultName: 'Старший оператор',
    staff: true,
    adminPanel: false,
  },
  {
    role: 'admin',
    label: 'Администратор',
    description: 'Полный доступ к веб-админке и приложению поддержки.',
    defaultName: 'Администратор',
    staff: true,
    adminPanel: true,
  },
  {
    role: 'user',
    label: 'Пользователь',
    description: 'Обычный аккаунт OkiOk: объявления, чаты, избранное.',
    defaultName: 'Пользователь',
    staff: false,
    adminPanel: false,
  },
  {
    role: 'business',
    label: 'Бизнес',
    description: 'Аккаунт компании или магазина.',
    defaultName: 'Компания',
    staff: false,
    adminPanel: false,
  },
];

function presetFor(role: CreatableRole): RolePreset {
  return ROLE_PRESETS.find((p) => p.role === role) ?? ROLE_PRESETS[0];
}

/** Криптостойкий пароль: минимум по одному символу из каждой группы. */
function generatePassword(length = 16): string {
  const groups = [
    'ABCDEFGHJKLMNPQRSTUVWXYZ',
    'abcdefghijkmnopqrstuvwxyz',
    '23456789',
    '!@#$%*-_',
  ];
  const all = groups.join('');
  const randomIndex = (max: number) => {
    const buf = new Uint32Array(1);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(buf);
      return buf[0] % max;
    }
    return Math.floor(Math.random() * max);
  };
  const chars = groups.map((g) => g[randomIndex(g.length)]);
  while (chars.length < Math.max(length, 8)) {
    chars.push(all[randomIndex(all.length)]);
  }
  // Перемешиваем, чтобы обязательные символы не стояли в начале.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Ниже fallback для браузеров без Clipboard API.
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

interface CreatedAccount {
  id: string;
  name: string;
  email: string;
  password: string;
  role: CreatableRole;
}

interface CreateAccountModalProps {
  open: boolean;
  onClose: () => void;
  /** Вызывается после успешного создания — родитель обновляет список. */
  onCreated: () => void;
}

/**
 * Быстрое создание аккаунта из веб-админки: сотрудник поддержки, старший
 * оператор, администратор, обычный пользователь или бизнес. Email создаётся
 * сразу подтверждённым, пароль генерируется автоматически и показывается
 * администратору один раз.
 */
export function CreateAccountModal({ open, onClose, onCreated }: CreateAccountModalProps) {
  const [role, setRole] = useState<CreatableRole>('operator');
  const [name, setName] = useState(presetFor('operator').defaultName);
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState(() => generatePassword());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedAccount | null>(null);

  const resetForm = (nextRole: CreatableRole = role) => {
    setRole(nextRole);
    setName(presetFor(nextRole).defaultName);
    setEmail('');
    setPhone('');
    setPassword(generatePassword());
    setError(null);
    setCreated(null);
    setBusy(false);
  };

  // При каждом открытии — чистая форма (пароль всегда новый).
  useEffect(() => {
    if (open) resetForm('operator');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function pickRole(next: CreatableRole) {
    const prevDefault = presetFor(role).defaultName;
    setRole(next);
    // Не затираем имя, если администратор ввёл своё.
    setName((current) => (!current.trim() || current === prevDefault ? presetFor(next).defaultName : current));
  }

  async function copyPassword() {
    const ok = await copyText(password);
    if (ok) toast.success('Пароль скопирован');
    else toast.error('Не удалось скопировать пароль');
  }

  async function copyCredentials(account: CreatedAccount) {
    const preset = presetFor(account.role);
    const lines = [
      'OkiOk — данные для входа',
      `Роль: ${preset.label}`,
      `Email: ${account.email}`,
      `Пароль: ${account.password}`,
      'Сайт: https://okiok.ru',
    ];
    if (preset.staff) lines.push('Приложение: OkiOk Support (вход для сотрудников)');
    const ok = await copyText(lines.join('\n'));
    if (ok) toast.success('Данные для входа скопированы');
    else toast.error('Не удалось скопировать данные');
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('Укажите email');
      return;
    }
    if (password.length < 8) {
      setError('Пароль должен быть не короче 8 символов');
      return;
    }
    setBusy(true);
    try {
      const user = await createAdminUser({
        email: cleanEmail,
        password,
        name: name.trim(),
        phone: phone.trim(),
        role,
      });
      setCreated({
        id: user.id,
        name: user.name || name.trim() || presetFor(role).defaultName,
        email: user.email || cleanEmail,
        password,
        role,
      });
      onCreated();
      toast.success('Аккаунт создан');
    } catch (err) {
      setError(getErrorMessage(err, 'Не удалось создать аккаунт'));
    } finally {
      setBusy(false);
    }
  }

  const createdPreset = created ? presetFor(created.role) : null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={created ? 'Аккаунт создан' : 'Быстрое создание аккаунта'}
      size={created ? 'md' : 'lg'}
    >
      {created && createdPreset ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span
              style={{
                width: 44,
                height: 44,
                flexShrink: 0,
                display: 'grid',
                placeItems: 'center',
                borderRadius: 14,
                background: 'var(--success-bg)',
                color: 'var(--success)',
              }}
            >
              <ShieldCheck size={22} />
            </span>
            <div style={{ minWidth: 0 }}>
              <p style={{ fontWeight: 700, fontSize: 15, color: 'var(--text)' }}>{created.name}</p>
              <p style={{ fontSize: 12.5, color: 'var(--muted)' }}>{createdPreset.label}</p>
            </div>
          </div>

          <div
            style={{
              padding: 14,
              borderRadius: 14,
              border: '1px solid var(--outline)',
              background: 'var(--low)',
              fontSize: 13.5,
              lineHeight: 1.65,
              wordBreak: 'break-word',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
            }}
          >
            <div><span style={{ color: 'var(--muted)' }}>Email: </span><strong>{created.email}</strong></div>
            <div><span style={{ color: 'var(--muted)' }}>Пароль: </span><strong>{created.password}</strong></div>
            <div><span style={{ color: 'var(--muted)' }}>Роль: </span>{createdPreset.label}</div>
          </div>

          <div
            style={{
              padding: '10px 12px',
              borderRadius: 12,
              background: 'var(--primary-container)',
              color: 'var(--on-container)',
              fontSize: 12.5,
              lineHeight: 1.45,
            }}
          >
            {createdPreset.staff
              ? 'Сотрудник может войти в приложение OkiOk Support на экране «Вход для сотрудников».'
              : 'Пользователь может войти в обычное приложение или на сайт OkiOk.'}
            {' '}Email уже подтверждён. Пароль показывается один раз — скопируйте данные для входа до закрытия окна.
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" className="btn btn-primary" onClick={() => void copyCredentials(created)}>
              <Copy size={16} /> Скопировать данные входа
            </button>
            <button type="button" className="btn btn-outline" onClick={() => resetForm(created.role)}>
              <UserPlus size={16} /> Создать ещё
            </button>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Готово
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
          <p style={{ fontSize: 13, lineHeight: 1.45, color: 'var(--muted)', marginBottom: 14 }}>
            Создайте аккаунт сотрудника поддержки, администратора или пользователя. Email сразу подтверждается,
            пароль генерируется автоматически — данные для входа можно скопировать и передать сотруднику.
          </p>

          <div style={{ marginBottom: 16 }}>
            <span style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 7, color: 'var(--text)' }}>
              Роль
            </span>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8 }}>
              {ROLE_PRESETS.map((p) => {
                const active = role === p.role;
                return (
                  <button
                    key={p.role}
                    type="button"
                    aria-pressed={active}
                    onClick={() => pickRole(p.role)}
                    style={{
                      textAlign: 'left',
                      padding: '10px 12px',
                      borderRadius: 14,
                      border: `1.5px solid ${active ? 'var(--primary)' : 'var(--outline)'}`,
                      background: active ? 'var(--primary-container)' : 'var(--low)',
                      color: active ? 'var(--on-container)' : 'var(--text)',
                      cursor: 'pointer',
                      transition: 'border-color 0.15s ease, background-color 0.15s ease',
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700 }}>
                      {p.label}
                      {active && <Check size={14} />}
                    </span>
                    <span
                      style={{
                        display: 'block',
                        marginTop: 4,
                        fontSize: 11.5,
                        lineHeight: 1.35,
                        color: active ? 'var(--on-container)' : 'var(--muted)',
                        opacity: active ? 0.85 : 1,
                      }}
                    >
                      {p.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0 12px' }}>
            <label className="ok-field">
              Имя
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={presetFor(role).defaultName}
                maxLength={120}
                autoComplete="off"
              />
            </label>
            <label className="ok-field">
              Email <span style={{ color: 'var(--error)' }}>*</span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="support@okiok.ru"
                autoComplete="off"
                required
              />
            </label>
          </div>

          <div className="ok-field">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <KeyRound size={14} /> Пароль <span style={{ color: 'var(--error)' }}>*</span>
            </span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <input
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={8}
                maxLength={72}
                autoComplete="new-password"
                spellCheck={false}
                style={{ flex: '1 1 200px', minWidth: 0, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' }}
              />
              <button
                type="button"
                className="btn btn-outline"
                style={{ height: 40, padding: '0 12px', fontSize: 12.5 }}
                onClick={() => setPassword(generatePassword())}
                title="Сгенерировать новый пароль"
              >
                <RefreshCw size={15} /> Новый
              </button>
              <button
                type="button"
                className="btn btn-outline"
                style={{ height: 40, padding: '0 12px', fontSize: 12.5 }}
                onClick={() => void copyPassword()}
              >
                <Copy size={15} /> Копировать
              </button>
            </div>
            <span style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--muted)', lineHeight: 1.35 }}>
              Минимум 8 символов. Пароль не хранится в открытом виде — сохраните его до закрытия окна.
            </span>
          </div>

          <label className="ok-field">
            Телефон <span style={{ fontWeight: 500, color: 'var(--muted)' }}>(необязательно)</span>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+7 900 000-00-00"
              maxLength={40}
              autoComplete="off"
            />
          </label>

          {error && (
            <div
              role="alert"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                marginBottom: 14,
                padding: '10px 12px',
                borderRadius: 12,
                background: 'var(--error-bg)',
                color: 'var(--error)',
                fontSize: 13,
                lineHeight: 1.4,
              }}
            >
              <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{error}</span>
            </div>
          )}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              <UserPlus size={16} /> {busy ? 'Создаём…' : 'Создать аккаунт'}
            </button>
            <button type="button" className="btn btn-outline" disabled={busy} onClick={onClose}>
              Отмена
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
