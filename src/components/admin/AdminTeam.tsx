
import { getErrorMessage } from '@/lib/utils';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  UsersRound,
  ShieldCheck,
  Trash2,
  Plus,
  Search,
  RefreshCw,
} from 'lucide-react';
import { toast } from '@/components/Toast';
import {
  fetchTeamRoles,
  fetchTeamMembers,
  fetchAdminUsers,
  assignTeamMember,
  removeTeamMember,
} from '@/lib/api';
import type { Profile, TeamMember, TeamRole } from '@/lib/types';
import { formatDate } from '@/lib/utils';

/** Команда и роли: роли с правами, текущие назначения и назначение роли пользователю. */
export function AdminTeam() {
  const [roles, setRoles] = useState<TeamRole[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [users, setUsers] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [userId, setUserId] = useState('');
  const [roleSlug, setRoleSlug] = useState('');
  const [userSearch, setUserSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [r, m, u] = await Promise.all([
        fetchTeamRoles(),
        fetchTeamMembers(),
        fetchAdminUsers(),
      ]);
      setRoles(r ?? []);
      setMembers(m ?? []);
      setUsers(u ?? []);
      setRoleSlug((prev) => prev || r?.[0]?.slug || '');
    } catch (e) {
      toast.error(getErrorMessage(e, 'Не удалось загрузить команду и роли'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const roleBySlug = useMemo(() => {
    const map = new Map<string, TeamRole>();
    roles.forEach((r) => map.set(r.slug, r));
    return map;
  }, [roles]);

  const roleById = useMemo(() => {
    const map = new Map<string, TeamRole>();
    roles.forEach((r) => map.set(r.id, r));
    return map;
  }, [roles]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) => u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q) || u.id.toLowerCase().includes(q)
    );
  }, [users, userSearch]);

  function roleNameFor(member: TeamMember): string {
    return (
      member.role_name ??
      roleById.get(member.role_id)?.name ??
      (member.role_slug ? roleBySlug.get(member.role_slug)?.name : undefined) ??
      member.role_slug ??
      member.role_id
    );
  }

  async function assign() {
    if (!userId) {
      toast.error('Выберите пользователя');
      return;
    }
    if (!roleSlug) {
      toast.error('Выберите роль');
      return;
    }
    setBusy(true);
    try {
      await assignTeamMember(userId, roleSlug);
      toast.success('Роль назначена');
      setUserId('');
      setUserSearch('');
      await load();
    } catch (e) {
      toast.error(getErrorMessage(e, 'Ошибка'));
    } finally {
      setBusy(false);
    }
  }

  async function remove(member: TeamMember) {
    const label = member.user_name ?? member.user_email ?? member.user_id;
    if (!window.confirm(`Снять роль «${roleNameFor(member)}» у ${label}?`)) return;
    setBusy(true);
    try {
      await removeTeamMember(member.id);
      toast.success('Роль снята');
      await load();
    } catch (e) {
      toast.error(getErrorMessage(e, 'Ошибка'));
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="skeleton" style={{ height: 180, borderRadius: 20 }} />
        <div className="skeleton" style={{ height: 180, borderRadius: 20 }} />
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
            <UsersRound size={22} />
          </span>
          <div style={{ minWidth: 0 }}>
            <p className="ok-eyebrow">Пользователи</p>
            <h1 style={{ fontSize: 26 }}>Команда и роли</h1>
            <p>Роли команды, права доступа и назначения пользователей</p>
          </div>
        </div>
        <div className="ok-toolbar">
          <button type="button" className="btn btn-outline" onClick={load} disabled={loading}>
            <RefreshCw size={16} /> Обновить
          </button>
          <span className="badge">{roles.length} ролей · {members.length} назначений</span>
        </div>
      </div>

      <section className="ok-panel" style={{ marginBottom: 14 }}>
        <div className="ok-panel-head">
          <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--text)' }}>Роли и права</h2>
        </div>
        {roles.length === 0 ? (
          <div className="ok-empty-inline" style={{ textAlign: 'center' }}>
            <ShieldCheck size={26} />
            <p>Ролей нет</p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="w-full text-sm" style={{ width: '100%' }}>
              <thead className="border-b border-white/10 text-left text-xs" style={{ color: 'var(--muted)' }}>
                <tr>
                  <th className="p-3 font-medium">Название</th>
                  <th className="p-3 font-medium">Slug</th>
                  <th className="p-3 font-medium">Права</th>
                </tr>
              </thead>
              <tbody>
                {roles.map((role) => (
                  <tr key={role.id} style={{ borderBottom: '1px solid var(--outline)' }}>
                    <td className="p-3">
                      <p style={{ fontWeight: 650, color: 'var(--text)' }}>{role.name}</p>
                      {role.description && (
                        <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>{role.description}</p>
                      )}
                      {role.is_system && <span className="badge" style={{ marginTop: 4 }}>Системная</span>}
                    </td>
                    <td className="p-3" style={{ color: 'var(--muted)', fontFamily: 'monospace', fontSize: 12 }}>{role.slug}</td>
                    <td className="p-3">
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                        {(role.permissions ?? []).map((perm) => (
                          <span key={perm} className="badge">{perm}</span>
                        ))}
                        {(role.permissions ?? []).length === 0 && <span style={{ color: 'var(--muted)' }}>—</span>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="ok-panel" style={{ marginBottom: 14 }}>
        <div className="ok-panel-head">
          <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--text)' }}>Назначение роли</h2>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 11, maxWidth: 620 }}>
          <label className="ok-field">
            Поиск пользователя (имя, email или ID)
            <div style={{ position: 'relative' }}>
              <Search size={15} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--muted)' }} />
              <input
                value={userSearch}
                onChange={(e) => {
                  setUserSearch(e.target.value);
                  setUserId('');
                }}
                placeholder="Начните вводить имя или email"
                style={{ width: '100%', paddingLeft: 32 }}
              />
            </div>
          </label>
          <label className="ok-field">
            Пользователь
            <select value={userId} onChange={(e) => setUserId(e.target.value)} disabled={users.length === 0}>
              <option value="">— Выберите пользователя —</option>
              {filteredUsers.map((u) => (
                <option key={u.id} value={u.id}>{u.name} ({u.email})</option>
              ))}
            </select>
          </label>
          {users.length >= 50 && (
            <p style={{ fontSize: 12, color: 'var(--muted)' }}>
              Показаны первые {users.length} пользователей. Если нужного нет, уточните поиск.
            </p>
          )}
          <label className="ok-field">
            Роль
            <select value={roleSlug} onChange={(e) => setRoleSlug(e.target.value)} disabled={roles.length === 0}>
              <option value="">— Выберите роль —</option>
              {roles.map((role) => (
                <option key={role.id} value={role.slug}>{role.name}</option>
              ))}
            </select>
          </label>
          <div className="ok-form-actions">
            <button type="button" className="btn btn-primary" onClick={assign} disabled={busy}>
              <Plus size={16} /> Назначить
            </button>
            <button
              type="button"
              className="btn btn-outline"
              disabled={busy || (!userId && !roleSlug)}
              onClick={() => {
                setUserId('');
                setUserSearch('');
                setRoleSlug(roles[0]?.slug ?? '');
              }}
            >
              Сбросить
            </button>
          </div>
        </div>
      </section>

      <section className="ok-panel">
        <div className="ok-panel-head">
          <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--text)' }}>Текущие назначения</h2>
        </div>
        {members.length === 0 ? (
          <div className="ok-empty-inline" style={{ textAlign: 'center' }}>
            <UsersRound size={26} />
            <p>Назначений нет</p>
            <p style={{ fontSize: 12.5 }}>Назначьте роль пользователю в форме выше.</p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="w-full text-sm" style={{ width: '100%' }}>
              <thead className="border-b border-white/10 text-left text-xs" style={{ color: 'var(--muted)' }}>
                <tr>
                  <th className="p-3 font-medium">Пользователь</th>
                  <th className="p-3 font-medium">Роль</th>
                  <th className="p-3 font-medium">Назначена</th>
                  <th className="p-3 font-medium" style={{ textAlign: 'right' }}>Действия</th>
                </tr>
              </thead>
              <tbody>
                {members.map((member) => (
                  <tr key={member.id} style={{ borderBottom: '1px solid var(--outline)' }}>
                    <td className="p-3">
                      <p style={{ fontWeight: 600, color: 'var(--text)' }}>{member.user_name ?? member.user_id}</p>
                      <p style={{ fontSize: 12, color: 'var(--muted)' }}>{member.user_email ?? '—'}</p>
                    </td>
                    <td className="p-3">{roleNameFor(member)}</td>
                    <td className="p-3" style={{ color: 'var(--muted)', fontSize: 12 }}>{formatDate(member.created_at)}</td>
                    <td className="p-3" style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        disabled={busy}
                        onClick={() => remove(member)}
                      >
                        <Trash2 size={14} /> Снять
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
