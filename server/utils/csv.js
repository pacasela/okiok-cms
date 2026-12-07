/**
 * Экранирование ячейки CSV.
 *
 * Помимо кавычек/запятых/переводов строк закрывает Formula Injection:
 * Excel/LibreOffice/Google Sheets воспринимают значения, начинающиеся с
 * «=», «+», «-», «@», таба или CR, как формулы. Пользователь может назвать
 * объявление «=HYPERLINK(...)» — без префикса это выполнится при открытии
 * выгрузки. Ставим апостроф перед таким значением (рекомендация OWASP).
 */
export function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** Собирает CSV с BOM (для корректной кириллицы в Excel) и заголовком. */
export function toCsv(columns, rows) {
  const header = '\uFEFF' + columns.map((c) => csvCell(c.label)).join(',') + '\n';
  const body = rows.map((r) => columns.map((c) => csvCell(r[c.key])).join(',')).join('\n');
  return header + (rows.length ? body + '\n' : '');
}
