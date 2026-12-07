// Minimal slugify without extra dependency.
// Lowercases, transliterates common Cyrillic, replaces non-alphanumerics with '-'.
const cyrillicMap = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh',
  з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts',
  ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

function transliterate(str) {
  return str
    .toLowerCase()
    .split('')
    .map((ch) => cyrillicMap[ch] || ch)
    .join('');
}

export function slugify(str) {
  return transliterate(String(str))
    .trim()
    .replace(/[^a-z0-9\s-]/g, '') // strip invalid chars
    .replace(/[\s_]+/g, '-') // spaces/underscores -> hyphen
    .replace(/-+/g, '-') // collapse repeats
    .replace(/^-+|-+$/g, ''); // trim hyphens
}

// Generates a unique slug by appending a short suffix if needed.
export async function uniqueSlug(client, table, base, idField = 'id') {
  const baseSlug = slugify(base) || 'item';
  const found = await client.query(
    `SELECT 1 FROM ${table} WHERE slug = $1`,
    [baseSlug]
  );
  if (found.rowCount === 0) return baseSlug;

  // Try up to N suffixes; fallback to timestamp-based suffix.
  for (let i = 1; i <= 20; i++) {
    const candidate = `${baseSlug}-${i}`;
    const res = await client.query(
      `SELECT 1 FROM ${table} WHERE slug = $1`,
      [candidate]
    );
    if (res.rowCount === 0) return candidate;
  }
  return `${baseSlug}-${Date.now().toString(36)}`;
}