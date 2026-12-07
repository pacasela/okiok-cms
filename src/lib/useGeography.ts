import { useEffect, useState, useCallback } from 'react';
import { fetchGeography, flattenCities, type Region, type City } from './api';

/**
 * Shared geography hook.
 * Loads regions+their cities from the public /api/geography endpoint once.
 * Consumers use flattenCities(regions) to get a flat list.
 */
export function useGeography() {
  const [regions, setRegions] = useState<Region[]>([]);
  const [cities, setCities] = useState<City[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const regs = await fetchGeography();
      setRegions(regs);
      setCities(flattenCities(regs));
    } catch {
      // fallback: keep empty lists (user sees only "Вся страна")
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return { regions, cities, loading, refresh: load };
}