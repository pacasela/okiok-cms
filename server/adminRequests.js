import pool from './db.js';
import { adjustBalance } from './balance.js';
import { refundPayment } from './payments.js';

/**
 * Admin action requests: an operator asks an administrator to perform an
 * operation the operator is not allowed to do (refund, balance correction,
 * account unblock, ...).
 *
 * The request is always bound to a support ticket. Execution happens only
 * after an explicit administrator approval and is guarded twice:
 *   1. the request row transitions pending → executing atomically;
 *   2. the underlying operation is idempotent (refund:<paymentId> ledger key,
 *      unique admin_request:<id> ledger reference).
 */

export const ADMIN_ACTION_TYPES = [
  'refund_payment',
  'payment_status_change',
  'balance_credit',
  'balance_debit',
  'unblock_account',
  'other',
];

export const ADMIN_ACTION_LABELS = {
  refund_payment: 'Возврат платежа',
  payment_status_change: 'Изменение статуса платежа',
  balance_credit: 'Начисление на баланс',
  balance_debit: 'Списание с баланса',
  unblock_account: 'Разблокировка аккаунта',
  other: 'Другое действие',
};

const MAX_AMOUNT = 1_000_000;

/**
 * Validates and normalises the payload of a new admin request.
 * Pure function (no DB) so it is unit-testable.
 *
 * @returns {{error: string}|{value: object}}
 */
export function normalizeAdminRequestPayload(input = {}) {
  const actionType = String(input.action_type || '').trim();
  if (!ADMIN_ACTION_TYPES.includes(actionType)) {
    return { error: 'Недопустимый тип административного действия' };
  }

  const reason = String(input.reason || '').trim();
  if (reason.length < 5) return { error: 'Опишите причину (минимум 5 символов)' };
  if (reason.length > 2000) return { error: 'Причина слишком длинная' };

  const params = input.params && typeof input.params === 'object' && !Array.isArray(input.params)
    ? input.params
    : {};

  const paymentId = input.payment_id || params.payment_id || null;
  const targetUserId = input.target_user_id || params.target_user_id || null;

  let amount = input.amount ?? params.amount ?? null;
  if (amount !== null && amount !== '') {
    amount = Number(amount);
    if (!Number.isFinite(amount) || amount <= 0) return { error: 'Некорректная сумма' };
    if (amount > MAX_AMOUNT) return { error: `Сумма не может превышать ${MAX_AMOUNT}` };
    amount = Math.round(amount * 100) / 100;
  } else {
    amount = null;
  }

  let direction = input.direction || params.direction || null;

  switch (actionType) {
    case 'refund_payment':
      if (!paymentId) return { error: 'Укажите платёж для возврата' };
      break;
    case 'payment_status_change': {
      if (!paymentId) return { error: 'Укажите платёж' };
      const newStatus = String(params.new_status || input.new_status || '');
      // Only a refund is safe to automate: it goes through refundPayment(),
      // which keeps the ledger consistent. Arbitrary status edits are refused.
      if (newStatus !== 'refunded') {
        return { error: 'Поддерживается только перевод платежа в статус «возвращён»' };
      }
      params.new_status = 'refunded';
      break;
    }
    case 'balance_credit':
    case 'balance_debit':
      if (!targetUserId) return { error: 'Укажите пользователя' };
      if (amount === null) return { error: 'Укажите сумму' };
      direction = actionType === 'balance_credit' ? 'credit' : 'debit';
      break;
    case 'unblock_account':
      if (!targetUserId) return { error: 'Укажите пользователя' };
      break;
    case 'other':
    default:
      break;
  }

  return {
    value: {
      action_type: actionType,
      reason,
      params,
      payment_id: paymentId || null,
      target_user_id: targetUserId || null,
      amount,
      direction,
    },
  };
}

function businessError(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/**
 * Executes an approved admin request using the existing OkiOk financial
 * mechanisms only (adjustBalance / refundPayment) — never a direct UPDATE of
 * a balance.
 *
 * Must be called only after the row was claimed (status = 'executing').
 */
export async function executeAdminRequest(request) {
  const { id, action_type, payment_id, target_user_id, amount, direction, reason, params } = request;
  const reference = `admin_request:${id}`;

  switch (action_type) {
    case 'refund_payment':
    case 'payment_status_change': {
      if (!payment_id) throw businessError('У запроса нет платежа');
      const { rows } = await pool.query(
        `SELECT id, user_id, amount, status FROM payment_transactions WHERE id = $1`,
        [payment_id]
      );
      const payment = rows[0];
      if (!payment) throw businessError('Платёж не найден', 404);
      if (payment.status !== 'paid') {
        throw businessError(`Возврат возможен только для оплаченного платежа (статус: ${payment.status})`);
      }
      const result = await refundPayment(payment_id);
      return { payment: result };
    }

    case 'balance_credit':
    case 'balance_debit': {
      if (!target_user_id) throw businessError('У запроса нет пользователя');
      if (!amount) throw businessError('У запроса нет суммы');
      // Defence in depth: even if the status guard were bypassed, the ledger
      // reference is unique for this request.
      const dup = await pool.query(
        `SELECT 1 FROM order_transactions WHERE reference = $1 LIMIT 1`,
        [reference]
      );
      if (dup.rowCount > 0) return { skipped: true, reason: 'already_applied' };
      const result = await adjustBalance(
        target_user_id,
        amount,
        direction === 'debit' ? 'withdrawal' : 'topup',
        reference,
        `Административный запрос ${id}: ${reason}`
      );
      return { balance: result };
    }

    case 'unblock_account': {
      if (!target_user_id) throw businessError('У запроса нет пользователя');
      const { rows } = await pool.query(
        `UPDATE profiles
            SET is_blocked = false, blocked_at = NULL, blocked_by = NULL, blocked_reason = ''
          WHERE id = $1
          RETURNING id, name, email, is_blocked`,
        [target_user_id]
      );
      if (!rows[0]) throw businessError('Пользователь не найден', 404);
      return { user: rows[0] };
    }

    case 'other':
      return {
        manual: true,
        note: 'Действие отмечено выполненным администратором. Серверных изменений не требуется.',
        params: params || {},
      };

    default:
      throw businessError('Неподдерживаемый тип действия');
  }
}
