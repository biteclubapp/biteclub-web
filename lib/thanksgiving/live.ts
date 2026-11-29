import { cache } from 'react';
import { fetchPublicRecipesWithLineage } from '@/lib/supabase';
import { KITCHEN_USER_ID, type RecipeRow } from '@/lib/seo';
import { kitchenRecipeIds } from './menu';

// React cache deduplicates metadata/page reads within a request, never across publish runs.
// BIT-685: pinned Kitchen recipe ids, one get_public_recipe call per id (no anon recipes read), and only
// rows whose RPC author is Kitchen. Lineage is attached so copied/branched rows cannot become hrefs.
export const liveThanksgivingRecipes = cache(async (): Promise<RecipeRow[]> => {
  try {
    const { rows } = await fetchPublicRecipesWithLineage(kitchenRecipeIds());
    return rows.filter(row => row.user_id === KITCHEN_USER_ID);
  } catch {
    // The full static menu and shopping list still work when the lookup is unavailable.
    return [];
  }
});
