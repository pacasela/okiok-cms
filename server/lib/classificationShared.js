/**
 * Чистые функции единой классификации — без БД и без React.
 * Используются сервером и unit-тестами: VIN/госномер, даты, значения,
 * видимость зависимых полей и маскирование защищённых данных.
 */

import { evaluateCondition } from './scenarioShared.js';

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/i;
const STATE_NUMBER_RE = /^[АВЕКМНОРСТУХABEKMHOPCTYX]\d{3}[АВЕКМНОРСТУХABEKMHOPCTYX]{2}\d{2,3}$/i;

export function normalizeVin(value) {
  const s = String(value ?? '').trim().toUpperCase().replace(/[\s-]/g, '');
  return VIN_RE.test(s) ? s : null;
}

export function normalizeStateNumber(value) {
  const s = String(value ?? '').trim().toUpperCase().replace(/[\s-]/g, '');
  return STATE_NUMBER_RE.test(s) ? s : null;
}

export function normalizeDate(value) {
  const s = String(value ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

export function asArray(value) {
  if (value === null || value === undefined || value === '') return [];
  return Array.isArray(value) ? value : [value];
}

export function optionValues(def) {
  if (!Array.isArray(def?.options)) return [];
  return def.options.map((o) => String(o?.value ?? '')).filter(Boolean);
}

/**
 * Видимо ли поле при текущих значениях: legacy-зависимости и условие
 * сценария. Раньше сервер проверял только depends_on, поэтому скрытое поле
 * оставалось обязательным и сохранялось вопреки условиям мастера.
 */
export function isFieldVisible(def, values) {
  if (!evaluateCondition(def?.visibility_condition, values)) return false;
  const rules = Array.isArray(def?.depends_on) ? def.depends_on : [];
  for (const rule of rules) {
    if (!rule?.key) continue;
    const current = values?.[rule.key];
    const flat = asArray(current).map((v) => String(v?.id ?? v?.value ?? v)).filter(Boolean);
    if (!flat.length) return false;
    if (rule.value !== undefined && rule.value !== null && rule.value !== '') {
      const expected = String(rule.value);
      if (!flat.some((v) => v === expected || v.toLowerCase() === expected.toLowerCase())) return false;
    }
  }
  return true;
}

/** Покупателю защищённые поля не отдаются: только безопасная заглушка. */
export function maskSensitive(kind, value) {
  const s = String(value ?? '');
  if (kind === 'vin') return `${'•'.repeat(Math.max(0, s.length - 4))}${s.slice(-4)}`;
  if (kind === 'state_number') return `${s.slice(0, 1)}•••${s.slice(-4)}`;
  return '••••';
}
