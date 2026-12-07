import { get, post, patch, put, del } from '@/lib/http';
import type { AttributeDefinition, CategorySchema, CatalogDict, DictItem } from './types';

export async function fetchCategorySchema(
  categoryId: string,
  includeArchived = false,
  scenarioVersion?: number | string | null,
  scenarioKey?: string | null
): Promise<CategorySchema> {
  const params = new URLSearchParams();
  if (includeArchived) params.set('include_archived', '1');
  if (scenarioVersion != null && scenarioVersion !== '') params.set('scenario_version', String(scenarioVersion));
  if (scenarioKey) params.set('scenario_key', scenarioKey);
  const qs = params.toString();
  return get(`/classification/categories/${encodeURIComponent(categoryId)}/schema${qs ? `?${qs}` : ''}`);
}

export async function fetchCategoryAttributes(categoryId: string): Promise<AttributeDefinition[]> {
  const r = await get<{ attributes: AttributeDefinition[] }>(
    `/classification/categories/${encodeURIComponent(categoryId)}/attributes`
  );
  return r.attributes ?? [];
}

export async function fetchDicts(): Promise<CatalogDict[]> {
  const r = await get<{ dicts: CatalogDict[] }>('/classification/dicts');
  return r.dicts ?? [];
}

/** Загружаем только один уровень справочника — без выгрузки всего дерева. */
export async function fetchDictItems(
  dictKey: string,
  options: { parent?: string | null; search?: string; limit?: number; offset?: number } = {}
): Promise<{ items: DictItem[]; total: number }> {
  const params = new URLSearchParams();
  if (options.parent) params.set('parent', options.parent);
  if (options.search) params.set('q', options.search);
  if (options.limit) params.set('limit', String(options.limit));
  if (options.offset) params.set('offset', String(options.offset));
  const qs = params.toString();
  return get(`/classification/dicts/${encodeURIComponent(dictKey)}/items${qs ? `?${qs}` : ''}`);
}

export async function fetchDictItem(id: string): Promise<DictItem | null> {
  try {
    const r = await get<{ item: DictItem }>(`/classification/dicts/items/${encodeURIComponent(id)}`);
    return r.item;
  } catch {
    return null;
  }
}

/** Один запрос на все подписи выбранных справочников (без N+1). */
export async function fetchDictItemsByIds(ids: string[]): Promise<DictItem[]> {
  const clean = [...new Set(ids.filter(Boolean))];
  if (!clean.length) return [];
  const r = await get<{ items: DictItem[] }>(
    `/classification/dicts/items/resolve?ids=${encodeURIComponent(clean.join(','))}`
  );
  return r.items ?? [];
}

export interface DraftRecord {
  id: string;
  user_id: string;
  listing_id: string | null;
  company_id: string | null;
  payload: Record<string, unknown>;
  step: string;
  updated_at: string;
}

export async function fetchDraft(listingId?: string | null): Promise<DraftRecord | null> {
  const qs = listingId ? `?listing_id=${encodeURIComponent(listingId)}` : '';
  // Роутер черновиков смонтирован в app.js по /api/listings, сам маршрут —
  // /current. Путь /listings/drafts/current не существует и давал 404.
  const r = await get<{ draft: DraftRecord | null }>(`/listings/current${qs}`);
  return r.draft;
}

export async function saveDraft(payload: Record<string, unknown>, step: string, listingId?: string | null, companyId?: string | null) {
  return put<{ draft: DraftRecord }>('/listings/current', {
    payload, step, listing_id: listingId ?? null, company_id: companyId ?? null,
  });
}

export async function deleteDraft(listingId?: string | null) {
  const qs = listingId ? `?listing_id=${encodeURIComponent(listingId)}` : '';
  return del(`/listings/current${qs}`);
}

export async function fetchListingMedia(listingId: string) {
  const r = await get<{ media: Array<Record<string, unknown>> }>(`/listings/${listingId}/media`);
  return r.media ?? [];
}

export async function saveListingVideo(listingId: string, url: string) {
  return post(`/listings/${listingId}/media`, { kind: 'video', url, sort_order: 0 });
}

// --- Административный конструктор ---
export const adminClassification = {
  overview: () => get('/classification/admin/overview'),
  createDict: (body: unknown) => post('/classification/admin/dicts', body),
  updateDict: (id: string, body: unknown) => patch(`/classification/admin/dicts/${id}`, body),
  archiveDict: (id: string) => del(`/classification/admin/dicts/${id}`),
  createItem: (dictId: string, body: unknown) => post(`/classification/admin/dicts/${dictId}/items`, body),
  updateItem: (id: string, body: unknown) => patch(`/classification/admin/dicts/items/${id}`, body),
  archiveItem: (id: string) => del(`/classification/admin/dicts/items/${id}`),
  createAttribute: (body: unknown) => post('/classification/admin/attributes', body),
  updateAttribute: (id: string, body: unknown) => patch(`/classification/admin/attributes/${id}`, body),
  archiveAttribute: (id: string) => del(`/classification/admin/attributes/${id}`),
  saveLevels: (categoryId: string, levels: unknown) =>
    patch(`/classification/admin/categories/${categoryId}/levels`, { levels }),
};

/** Визуальный конструктор сценариев публикации. */
export const adminScenarios = {
  list: (categoryId?: string) =>
    get<{ scenarios: Array<Record<string, unknown>> }>(
      `/classification/admin/scenarios${categoryId ? `?category_id=${encodeURIComponent(categoryId)}` : ''}`
    ),
  detail: (id: string) => get(`/classification/admin/scenarios/${encodeURIComponent(id)}`),
  create: (body: unknown) => post('/classification/admin/scenarios', body),
  update: (id: string, body: unknown) => patch(`/classification/admin/scenarios/${id}`, body),
  publish: (id: string) => post(`/classification/admin/scenarios/${id}/publish`, {}),
  archive: (id: string) => del(`/classification/admin/scenarios/${id}`),
  upsertPhotoRule: (scenarioId: string, body: unknown) =>
    post(`/classification/admin/scenarios/${scenarioId}/photo-rules`, body),
  updatePhotoRule: (id: string, body: unknown) => patch(`/classification/admin/photo-rules/${id}`, body),
  deletePhotoRule: (id: string) => del(`/classification/admin/photo-rules/${id}`),
};
