import { cache } from 'react';
import { fetchPublicRecipesWithLineage } from '@/lib/supabase';
import { pool } from './pool';
import { resolveDinnerPool, type DinnerCard } from './resolve';

// BIT-685: one get_public_recipe call per pinned pool id (no anon recipes/profiles read).
export const loadDinnerPool = cache(async (): Promise<DinnerCard[]> => {
  try {
    const { rows, failed, lineageFailed } = await fetchPublicRecipesWithLineage(pool.map(dish => dish.id));
    // Lookup failures use the pinned fallback, as a failed query did before, rather than an empty picker.
    return resolveDinnerPool(rows, failed || lineageFailed);
  } catch {
    return resolveDinnerPool([], true);
  }
});
