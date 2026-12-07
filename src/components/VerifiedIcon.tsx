import { ShieldCheck } from 'lucide-react';
import type { Company } from '@/lib/types';
import { cn } from '@/lib/utils';
import { VERIFIED_TITLE, isCompanyVerified } from '@/lib/verification';

/**
 * Компактная иконка рядом с названием компании — не бейдж и не плашка.
 * Без рамки и фона, в акценте темы, с подсказкой при наведении.
 */
export function VerifiedIcon({
  company,
  size = 15,
  className,
}: {
  company?: Partial<Company> | null;
  size?: number;
  className?: string;
}) {
  if (!isCompanyVerified(company)) return null;
  return (
    <span
      className={cn('ok-verified-inline', className)}
      title={VERIFIED_TITLE}
      aria-label={VERIFIED_TITLE}
      role="img"
    >
      <ShieldCheck size={size} strokeWidth={2.1} aria-hidden="true" />
    </span>
  );
}
