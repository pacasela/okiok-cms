import pool from './db.js';

/**
 * Shared support-desk primitives used by the staff routes and the admin
 * request workflow. They operate on the existing OkiOk tables
 * (conversations / messages / profiles) — no parallel ticket model.
 */

export const TICKET_STATUSES = [
  'new', 'open', 'in_progress', 'answered',
  'waiting_user', 'waiting_admin', 'resolved', 'closed',
];

export const ACTIVE_TICKET_STATUSES = [
  'new', 'open', 'in_progress', 'answered', 'waiting_user', 'waiting_admin',
];

export const TICKET_PRIORITIES = ['low', 'normal', 'high', 'urgent'];

export const TICKET_STATUS_LABELS = {
  new: 'Новое',
  open: 'Открыто',
  in_progress: 'В работе',
  answered: 'Ожидает пользователя',
  waiting_user: 'Ожидает пользователя',
  waiting_admin: 'Ожидает администратора',
  resolved: 'Решено',
  closed: 'Закрыто',
};

export const TICKET_PRIORITY_LABELS = {
  low: 'Низкий',
  normal: 'Обычный',
  high: 'Высокий',
  urgent: 'Критический',
};

export const TICKET_CATEGORIES = [
  { id: 'general', label: 'Общее' },
  { id: 'payments', label: 'Платежи и баланс' },
  { id: 'listings', label: 'Объявления' },
  { id: 'account', label: 'Аккаунт и доступ' },
  { id: 'moderation', label: 'Модерация' },
  { id: 'technical', label: 'Технические проблемы' },
  { id: 'other', label: 'Другое' },
];

// SLA in hours from ticket creation, by priority.
export const SLA_HOURS = { urgent: 2, high: 8, normal: 24, low: 72 };

/** Human-readable ticket number: OK-XXXXXXXX (first 8 hex chars of the uuid). */
export function ticketNumber(row) {
  if (!row?.id) return '';
  return `OK-${String(row.id).replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

/** Parses an "OK-XXXXXXXX" query into a uuid prefix, or returns null. */
export function parseTicketNumber(q) {
  const match = /^OK-([0-9A-Fa-f]{4,32})$/i.exec(String(q || '').trim());
  return match ? match[1].toLowerCase() : null;
}

/**
 * Effective display status: legacy rows keep their old three-value status,
 * so the mobile UI derives the richer lifecycle state without rewriting data.
 */
export function derivedTicketStatus(row) {
  const status = row.ticket_status;
  if (status === 'answered') return 'waiting_user';
  if (status === 'open') {
    if (row.assigned_operator_id) return 'in_progress';
    if (!row.first_response_at) return 'new';
  }
  if (status === 'new' && row.assigned_operator_id && !row.first_response_at) return 'new';
  return status;
}

export function slaDueAt(createdAt, priority) {
  const base = createdAt ? new Date(createdAt) : new Date();
  const hours = SLA_HOURS[priority] || SLA_HOURS.normal;
  return new Date(base.getTime() + hours * 60 * 60 * 1000);
}

/** Inserts a staff-only note into the ticket thread. */
export async function addInternalNote(ticketId, senderId, body, client = pool) {
  const text = String(body || '').trim();
  if (!text) return null;
  const { rows } = await client.query(
    `INSERT INTO messages (conversation_id, sender_id, sender_type, body, is_internal)
     VALUES ($1, $2, 'admin', $3, true)
     RETURNING *`,
    [ticketId, senderId, text]
  );
  return rows[0];
}

/** Serialises an attachment row for API responses. */
export function mapAttachment(a) {
  if (!a) return a;
  return {
    id: a.id,
    message_id: a.message_id,
    file_name: a.file_name,
    file_path: a.file_path,
    mime_type: a.mime_type,
    size: a.size,
    is_private: typeof a.file_path === 'string' && a.file_path.startsWith('private/'),
    created_at: a.created_at,
  };
}

/** Ticket visibility rule shared by reads. */
export function canViewTicket(conv, user, permissions = []) {
  if (!conv) return false;
  // Только тикеты поддержки: иначе staff получал доступ к обычной личной
  // переписке двух пользователей через support-эндпоинты.
  if (!conv.is_support) return false;
  if (user.role === 'admin' || user.role === 'senior_operator') return true;
  if (permissions.includes('tickets.view_all') || permissions.includes('*')) return true;
  if (conv.assigned_operator_id === user.id) return true;
  if (!conv.assigned_operator_id) return true; // shared queue
  return false;
}
