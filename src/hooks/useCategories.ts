import { useEffect, useState } from 'react';
import { fetchCategories } from '@/lib/api';
import type { Category } from '@/lib/types';

/**
 * useCategories — категории для сетки/фильтров.
 *
 * Использует переданные из App категории (уже загружены при старте) и при
 * отсутствии — догружает их сам, чтобы компонент был автономным.
 */
export function useCategories(initial: Category[] = []): {
  categories: Category[];
  loading: boolean;
  error: string | null;
} {
  const [categories, setCategories] = useState<Category[]>(initial);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCategories(initial);
  }, [initial]);

  useEffect(() => {
    if (initial.length > 0) return;
    let cancelled = false;
    setLoading(true);
    fetchCategories()
      .then((cats) => {
        if (!cancelled) setCategories(cats);
      })
      .catch(() => {
        if (!cancelled) setError('Не удалось загрузить категории');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initial.length]);

  return { categories, loading, error };
}
