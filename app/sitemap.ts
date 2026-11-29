import type { MetadataRoute } from "next";
import { INDEXABLE_AUTHOR_IDS, recipeSitemapRows, staticSitemapRows } from "@/lib/seo";
import { fetchPublicRecipesWithLineage, listAuthorRecipeIds } from "@/lib/supabase";

// Rebuilt at most hourly. Recipe rows are filtered by lib/seo.ts recipeVisibility: indexable authors only, never
// soft-deleted/private/draft rows, and never /pick, club or invite URLs.
// BIT-685: candidate ids come from a server-side (service role) id-only listing; every row that can reach the
// sitemap is read through get_public_recipe, so deleted and non-public recipes never appear. No anon table read.
export const revalidate = 3600;

async function recipeRows(): Promise<MetadataRoute.Sitemap> {
  try {
    const authorIds = [...INDEXABLE_AUTHOR_IDS];
    const ids = await listAuthorRecipeIds(authorIds);
    if (!ids) {
      console.error("Sitemap recipe query failed");
      return [];
    }
    const { rows } = await fetchPublicRecipesWithLineage(ids);
    return recipeSitemapRows(rows, authorIds);
  } catch {
    console.error("Sitemap recipe query failed");
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return [...staticSitemapRows(), ...(await recipeRows())];
}
