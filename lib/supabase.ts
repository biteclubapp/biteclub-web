// Holds the service-role client: a client-component import must fail the build, never ship the key path.
import 'server-only';
import { needsRecipeLineage, type RecipeRow } from './seo';
import {
  attachPublicLineage, fetchPublicRecipes, isRecipeId, listPublicRecipeIds,
  type LineageLookup, type RecipeIdsRpcClient, type RecipeRpcClient,
} from './publicRecipe';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

// Server-side Supabase client with service role key (bypasses RLS)
// Only use this for server-side operations
function createServerClient() {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for server-side operations');
  }
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

// Lineage pointers only, never content or media. Read server-side with the service role because
// get_public_recipe does not return pointers and BIT-322 revokes anon SELECT on recipes (BIT-685).
export const LINEAGE_SELECT = 'id,user_id,parent_recipe_id,copied_from_recipe_id,branched_from_recipe_id,original_recipe_id,original_recipes:original_recipe_id(user_id)';

/** Service-role pointer lookup for the same-author lineage check. Null on any failure (fails closed). */
export const lookupRecipeLineage: LineageLookup = async (ids) => {
  try {
    const { data, error } = await createServerClient().from('recipes').select(LINEAGE_SELECT).in('id', ids);
    if (error) return null;
    return (data ?? []) as unknown as RecipeRow[];
  } catch {
    return null;
  }
};

const rpcClient = supabase as unknown as RecipeRpcClient;

/** Recipes by id through get_public_recipe, with the lineage check attached for indexable-author rows. */
export async function fetchPublicRecipesWithLineage(ids: readonly string[]): Promise<{ rows: RecipeRow[]; failed: boolean; lineageFailed: boolean }> {
  const result = await fetchPublicRecipes(rpcClient, ids);
  const { lookupFailed } = await attachPublicLineage(result.rows, row => needsRecipeLineage(row), lookupRecipeLineage);
  return { ...result, lineageFailed: lookupFailed };
}

/**
 * Sitemap candidates: ids only, for the indexable authors, via the anon list_public_recipe_ids RPC (BIT-699),
 * falling back to the service-role select('id') while that RPC is absent. Each id is then read through
 * get_public_recipe, so nothing here is rendered. Null on any failure.
 */
export async function listAuthorRecipeIds(authorIds: readonly string[]): Promise<string[] | null> {
  return listPublicRecipeIds(supabase as unknown as RecipeIdsRpcClient, authorIds, () => selectAuthorRecipeIds(authorIds));
}

async function selectAuthorRecipeIds(authorIds: readonly string[]): Promise<string[] | null> {
  try {
    const { data, error } = await createServerClient()
      .from('recipes')
      .select('id')
      .in('user_id', [...authorIds])
      .order('created_at', { ascending: false })
      .limit(5000);
    if (error) return null;
    return ((data ?? []) as Array<{ id: unknown }>).flatMap(r => (typeof r.id === 'string' ? [r.id] : []));
  } catch {
    return null;
  }
}

// Type for recipe data (mapped from get_public_recipe by lib/publicRecipe.ts publicRecipeRow).
export interface Recipe {
  id: string;
  title: string;
  source?: string | null;
  notes?: string | null;
  ingredients_text?: string[];
  instructions?: any;
  prep_time?: number | null;
  cook_time?: number | null;
  servings?: number | null;
  created_at: string;
  user_id: string;
  profiles?: {
    username?: string | null;
    avatar_url?: string | null;
  };
  recipe_media?: Array<{
    media_uri: string;
    media_type: string | null;
  }>;
  [column: string]: unknown;
}

/**
 * The recipe for `id` via get_public_recipe (anon; only rows decide_recipe_visible allows), or null for a
 * bad id, no visible row or an RPC error. Callers 404 on null and still gate indexing on recipeVisibility.
 * Never logs the row.
 */
export async function fetchRecipe(id: string): Promise<Recipe | null> {
  if (!isRecipeId(id)) return null;
  const { rows } = await fetchPublicRecipesWithLineage([id]);
  return (rows[0] as Recipe | undefined) ?? null;
}

// Type for club data
export interface Club {
  id: string;
  name: string;
  description?: string;
  avatar_url?: string;
  is_public: boolean;
  join_mode?: string;
  head_chef_id: string;
  profiles?: {
    id: string;
    username?: string;
    full_name?: string;
    avatar_url?: string;
  };
  member_count: number;
}

// Helper function to fetch club data
export async function getClub(clubId: string): Promise<Club | null> {
  try {
    // Use server client for server-side queries (bypasses RLS)
    const serverClient = createServerClient();
    
    // Fetch club data with head chef info
    const { data: club, error } = await serverClient
      .from('clubs')
      .select(`
        id,
        name,
        description,
        avatar_url,
        is_public,
        join_mode,
        head_chef_id,
        profiles:head_chef_id (
          id,
          username,
          full_name,
          avatar_url
        )
      `)
      .eq('id', clubId)
      .single();

    if (error) {
      console.error('Error fetching club:', error);
      return null;
    }

    // Get member count
    const { count, error: countError } = await serverClient
      .from('club_members')
      .select('*', { count: 'exact', head: true })
      .eq('club_id', clubId)
      .eq('status', 'active');

    if (countError) {
      console.error('Error fetching member count:', countError);
    }

    // Supabase returns profiles as an array, but we want a single object
    const profiles = Array.isArray((club as any).profiles)
      ? (club as any).profiles[0]
      : (club as any).profiles;

    return {
      ...club,
      profiles,
      member_count: count || 0,
    } as Club;
  } catch (error) {
    console.error('Unexpected error fetching club:', error);
    return null;
  }
}

