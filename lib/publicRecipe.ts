// Public recipe reads (BIT-685, Refs BIT-322): every recipe the site renders comes from the
// public.get_public_recipe RPC (SECURITY DEFINER, gated by private.decide_recipe_visible), never an
// anon read of public.recipes / profiles. No row means 404. Pure functions plus injected clients,
// so `node --test --experimental-strip-types` can run the tests directly.
import { sameAuthorLineage, type RecipeRow } from './seo.ts';

/** One row of public.get_public_recipe(p_recipe_id uuid) (migration 20261021185039, card from 20261123145356). */
export interface PublicRecipeRpcRow {
  recipe_id: string;
  lineage_key?: string | null;
  title: string | null;
  author_id: string | null;
  author_username: string | null;
  /** Null for guests by design; never rendered. */
  author_full_name?: string | null;
  author_avatar_url: string | null;
  prep_time: number | null;
  cook_time: number | null;
  servings: number | null;
  steps?: number | null;
  ingredient_count?: number | null;
  cover_media_uri?: string | null;
  media: Array<{ media_uri: string | null; media_type: string | null; display_order?: number | null }> | null;
  ingredients_text: unknown;
  instructions: unknown;
  simplified_instructions?: string | null;
  source_name: string | null;
  source_url: string | null;
  created_at: string | null;
  /** BIT-699 trailing columns (biteclub 20261129233728). Absent before that migration is pushed. */
  notes?: string | null;
  /** Legacy free-text source, shown only when source_url and source_name are empty. */
  source?: string | null;
  /** The original recipe's media, only when its owner is this recipe's author (the RPC enforces it); else []. */
  original_media?: Array<{ media_uri: string | null; media_type: string | null; display_order?: number | null }> | null;
  [column: string]: unknown;
}

/** Minimal shape of supabase-js `rpc`, so tests can inject a fake or a real client with a stubbed fetch. */
export interface RecipeRpcClient {
  rpc(fn: 'get_public_recipe', args: { p_recipe_id: string }): PromiseLike<{ data: unknown; error: unknown }>;
}

/** Minimal shape of supabase-js `rpc` for public.list_public_recipe_ids (biteclub 20261129233728). */
export interface RecipeIdsRpcClient {
  rpc(fn: 'list_public_recipe_ids', args: { p_author_ids: string[]; p_limit: number }): PromiseLike<{ data: unknown; error: unknown }>;
}

/** Server-side lineage lookup (service role, pointer columns only). Null means the lookup failed. */
export type LineageLookup = (ids: string[]) => Promise<RecipeRow[] | null>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRecipeId(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** Accept only a well-formed RPC row for the requested id; anything else is "not found". */
export function acceptPublicRecipe(id: string, data: unknown, error: unknown): PublicRecipeRpcRow | null {
  if (error) return null;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') return null;
  if ((row as { recipe_id?: unknown }).recipe_id !== id) return null;
  return row as PublicRecipeRpcRow;
}

export type RecipeRpcResult = { row: PublicRecipeRpcRow | null; failed: boolean };

/** One RPC call. `failed` is true only for errors/transport failures, not for "no visible row". Never logs. */
export async function callPublicRecipe(client: RecipeRpcClient, id: string): Promise<RecipeRpcResult> {
  if (!isRecipeId(id)) return { row: null, failed: false };
  const recipeId = id.toLowerCase();
  try {
    const { data, error } = await client.rpc('get_public_recipe', { p_recipe_id: recipeId });
    if (error) return { row: null, failed: true };
    return { row: acceptPublicRecipe(recipeId, data, null), failed: false };
  } catch {
    return { row: null, failed: true };
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function mediaList(value: unknown): Array<{ media_uri: string; media_type: string | null }> {
  if (!Array.isArray(value)) return [];
  return value
    .filter(m => m && typeof m === 'object' && typeof (m as { media_uri?: unknown }).media_uri === 'string')
    .map(m => ({ media_uri: m.media_uri as string, media_type: typeof m.media_type === 'string' ? m.media_type : null }));
}

/**
 * Map an RPC row onto the RecipeRow shape lib/seo.ts reads. Only RPC fields are used. author_full_name is
 * deliberately dropped. Lineage pointers are not in the RPC; attachPublicLineage adds them server-side.
 */
export function publicRecipeRow(rpc: PublicRecipeRpcRow): RecipeRow {
  const media = Array.isArray(rpc.media) ? rpc.media : [];
  const originalMedia = typeof rpc.author_id === 'string' && rpc.author_id ? mediaList(rpc.original_media) : [];
  return {
    id: rpc.recipe_id,
    title: rpc.title,
    user_id: rpc.author_id,
    author_username: text(rpc.author_username),
    created_at: rpc.created_at,
    prep_time: num(rpc.prep_time),
    cook_time: num(rpc.cook_time),
    servings: num(rpc.servings),
    ingredients_text: rpc.ingredients_text,
    instructions: rpc.instructions,
    source: text(rpc.source_url) || text(rpc.source_name) || text(rpc.source),
    notes: text(rpc.notes),
    lineage_key: rpc.lineage_key ?? null,
    profiles: { username: text(rpc.author_username), avatar_url: text(rpc.author_avatar_url) },
    recipe_media: mediaList(media),
    // get_public_recipe returns original_media only when the original's owner is this recipe's author, so a
    // non-empty list means owner === author_id. Empty or absent (pre-migration): no original-photo fallback.
    ...(originalMedia.length ? { original_recipes: { user_id: rpc.author_id, original_recipe_media: originalMedia } } : {}),
  };
}

/** RPC per id (deduped, bounded concurrency), in input order. `failed` = every attempted call errored. */
export async function fetchPublicRecipes(client: RecipeRpcClient, ids: readonly string[], concurrency = 6): Promise<{ rows: RecipeRow[]; failed: boolean }> {
  const unique = [...new Set(ids.filter(isRecipeId).map(id => id.toLowerCase()))];
  const results: RecipeRpcResult[] = new Array(unique.length);
  let next = 0;
  async function worker() {
    while (next < unique.length) {
      const i = next++;
      results[i] = await callPublicRecipe(client, unique[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, unique.length) }, worker));
  const rows = results.flatMap(r => (r.row ? [publicRecipeRow(r.row)] : []));
  const failed = unique.length > 0 && results.every(r => r.failed);
  return { rows, failed };
}

const POINTERS = ['parent_recipe_id', 'copied_from_recipe_id', 'branched_from_recipe_id'] as const;
const LINEAGE_FIELDS = [...POINTERS, 'original_recipe_id'] as const;

/**
 * Same-author lineage for rows that need it (allowlisted authors), via a server-side lookup of pointer
 * columns only. The RPC row's own pointers come from the lookup too. If the lookup fails, or the root's
 * owner doesn't match the RPC author, the row is marked __lineage_unverified and can't be indexable. Otherwise
 * the walk runs here against the lookup catalog and only its boolean verdict (__lineage_same_author) is kept
 * on the row; the catalog itself is never attached to a returned row.
 * `lookupFailed` is informational; callers must not treat it as a reason to show unverified or fallback rows.
 */
export async function attachPublicLineage(rows: RecipeRow[], needsLineage: (row: RecipeRow) => boolean, lookup: LineageLookup): Promise<{ lookupFailed: boolean }> {
  const targets = rows.filter(needsLineage);
  if (!targets.length) return { lookupFailed: false };
  const catalog = new Map<string, RecipeRow>();
  const attempted = new Set<string>();
  let failed = false;
  async function load(ids: string[]) {
    for (let offset = 0; offset < ids.length; offset += 200) {
      const batch = ids.slice(offset, offset + 200);
      batch.forEach(id => attempted.add(id));
      let nodes: RecipeRow[] | null = null;
      try {
        nodes = await lookup(batch);
      } catch {
        nodes = null;
      }
      if (!nodes) { failed = true; continue; }
      for (const node of nodes) if (node && typeof node.id === 'string') catalog.set(node.id, node);
    }
  }
  await load(targets.map(r => r.id));
  for (let depth = 0; depth < 20 && !failed; depth++) {
    const missing = new Set<string>();
    for (const node of catalog.values()) {
      for (const key of POINTERS) {
        const id = node[key];
        if (typeof id === 'string' && id && !catalog.has(id) && !attempted.has(id)) missing.add(id);
      }
    }
    if (!missing.size) break;
    await load([...missing]);
  }
  for (const row of targets) {
    const root = catalog.get(row.id);
    if (failed || !root || root.user_id !== row.user_id) {
      row.__lineage_unverified = true;
      continue;
    }
    for (const key of LINEAGE_FIELDS) row[key] = root[key] ?? null;
    // Owner from the lookup; keep the RPC's same-author original media (the lookup never selects media).
    const ownMedia = row.original_recipes?.original_recipe_media;
    row.original_recipes = root.original_recipes
      ? { user_id: root.original_recipes.user_id ?? null, ...(ownMedia?.length ? { original_recipe_media: ownMedia } : {}) }
      : null;
    row.__lineage_same_author = sameAuthorLineage({ ...row, __lineage: catalog });
  }
  return { lookupFailed: failed };
}

/**
 * Sitemap candidates: ids only, newest first, via list_public_recipe_ids (same gate as get_public_recipe).
 * While that RPC is absent (before the BIT-699 push) or on any RPC error, `fallback` (the service-role
 * select('id')) is used; each id is still read through get_public_recipe. Null if both fail.
 */
export async function listPublicRecipeIds(
  client: RecipeIdsRpcClient, authorIds: readonly string[], fallback: () => Promise<string[] | null>, limit = 5000,
): Promise<string[] | null> {
  try {
    const { data, error } = await client.rpc('list_public_recipe_ids', { p_author_ids: [...authorIds], p_limit: limit });
    if (!error && Array.isArray(data)) {
      return data.flatMap(r => {
        const id = r && typeof r === 'object' ? (r as { recipe_id?: unknown }).recipe_id : r;
        return isRecipeId(id) ? [id] : [];
      });
    }
  } catch {
    // fall through to the fallback
  }
  try {
    return await fallback();
  } catch {
    return null;
  }
}
