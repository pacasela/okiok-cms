import pool from './db.js';

/**
 * Writes a privileged staff action to staff_audit_log.
 *
 * Best-effort: an audit failure must not roll back a moderation action that
 * has already happened, but it is always logged to the process output so the
 * failure is visible. Financial operations additionally have their own ledger
 * (order_transactions / payment_transactions), which is the authoritative
 * record for money movement.
 */
export async function logStaffAction({
  actor,
  action,
  entityType = null,
  entityId = null,
  details = {},
  ip = null,
  client = null,
}) {
  const q = client || pool;
  try {
    await q.query(
      `INSERT INTO staff_audit_log
         (actor_id, actor_role, action, entity_type, entity_id, details, ip)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        actor?.id ?? null,
        actor?.role ?? null,
        action,
        entityType,
        entityId != null ? String(entityId) : null,
        details,
        ip,
      ]
    );
  } catch (err) {
    console.error(`[audit] failed to record ${action}:`, err.message);
  }
}

/** Client IP for the audit trail (bounded, never trusted for security). */
export function clientIp(req) {
  const raw = req.ip || req.socket?.remoteAddress || '';
  const value = String(raw).trim();
  return value ? value.slice(0, 64) : null;
}
