import { cache } from 'react';
import { fetchPublicRecipesWithLineage } from '@/lib/supabase';
import { pool } from './pool';
import { resolveDinnerPool, type DinnerCard } from './resolve';

// BIT-685: one get_public_recipe call per pinned pool id (no anon recipes/profiles read).
export const loadDinnerPool = cache(async (): Promise<DinnerCard[]> => {
  try {
    const { rows, failed } = await fetchPublicRecipesWithLineage(pool.map(dish => dish.id));
    // Only a total RPC failure uses the pinned fallback. A lineage-lookup failure stays fail-closed: those rows
    // are unverified, so resolveDinnerPool drops them, and RPC-excluded ids are never resurrected (Codex P1).
    return resolveDinnerPool(rows, failed);
  } catch {
    return resolveDinnerPool([], true);
  }
});
