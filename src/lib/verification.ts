import type { Company } from '@/lib/types';

/** Единая подсказка для значка проверенной компании. */
export const VERIFIED_TITLE = 'Проверено администрацией OkiOk';

/**
 * Минимум данных о компании для значка верификации: подходит и полная
 * Company, и карточка из /companies/my.
 */
export interface VerifiedCompanyLike {
  is_verified?: boolean | null;
  verification_status?: Company['verification_status'] | null;
}

/**
 * Признак реальной верификации компании.
 *
 * Новое поле `verification_status` приоритетнее: бейдж больше НЕ связан с
 * покупкой услуги. Пока бэкенд не отдаёт поле, используется совместимый
 * `is_verified` (админская галочка).
 */
export function isCompanyVerified(company?: VerifiedCompanyLike | null): boolean {
  if (company?.verification_status) return company.verification_status === 'approved';
  return !!company?.is_verified;
}
