// Meal share page (/meal/[id]): reads only through the get_public_meal RPC (BIT-682, blocks BIT-322).
// The RPC returns at most one row, and only when private.decide_meal_visible passes (not deleted,
// author not banned, public context). No row means 404. Pure functions plus an injected rpc client,
// with no imports, so `node --test --experimental-strip-types` can run the tests directly.

export interface PublicMealMedia {
  media_uri: string | null;
  media_type: string | null;
  display_order?: number | null;
}

export interface PublicMealRecipe {
  recipe_id: string;
  title: string | null;
  cover_media_uri?: string | null;
}

/** One row of public.get_public_meal(p_meal_id uuid). Only the fields the page reads are typed strictly. */
export interface PublicMealRow {
  id: string;
  caption: string | null;
  description: string | null;
  rating?: number | null;
  meal_date?: string | null;
  post_type?: string | null;
  created_at?: string | null;
  author_id?: string | null;
  author_username: string | null;
  /** Null for guests by design (Will's guest rule); the page never shows it. */
  author_full_name?: string | null;
  author_avatar_url: string | null;
  media: PublicMealMedia[] | null;
  recipes: PublicMealRecipe[] | null;
  like_count?: number | string | null;
  comments?: unknown;
  tagged_users?: unknown;
}

/** What the page renders. Built only from RPC fields. */
export interface MealView {
  title: string;
  description: string | null;
  author: string;
  avatarUrl: string | null;
  /** Cloudflare Images id to sign, or null. Only media[0], and only when it is an image. */
  imageId: string | null;
}

/** Minimal shape of supabase-js's `rpc`, so tests can inject a fake or a real client with a stub fetch. */
export interface MealRpcClient {
  rpc(fn: 'get_public_meal', args: { p_meal_id: string }): PromiseLike<{ data: unknown; error: unknown }>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isMealId(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** Same rule as lib/seo.ts isImageId: path-safe Cloudflare Images id, never a URL or a traversal. */
function isImageId(value: unknown): value is string {
  return typeof value === 'string'
    && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(value)
    && !value.includes('..')
    && !value.includes('//');
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

/** Accepts only a well-formed RPC result for the requested id; anything else is "not found". */
export function acceptPublicMeal(id: string, data: unknown, error: unknown): PublicMealRow | null {
  if (error) return null;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') return null;
  if ((row as { id?: unknown }).id !== id) return null;
  return row as PublicMealRow;
}

/**
 * The meal for `id`, or null (bad id, no visible row, RPC error, or network failure). Never logs the row,
 * the id or the error body. Callers 404 on null.
 */
export async function fetchPublicMeal(client: MealRpcClient, id: string): Promise<PublicMealRow | null> {
  if (!isMealId(id)) return null;
  const mealId = id.toLowerCase();
  try {
    const { data, error } = await client.rpc('get_public_meal', { p_meal_id: mealId });
    return acceptPublicMeal(mealId, data, error);
  } catch {
    return null;
  }
}

/** Title when both recipes[0].title and caption are empty or whitespace, so the h1 and OG title are never empty. */
export const MEAL_FALLBACK_TITLE = 'A dish on BiteClub';

export function mealView(row: PublicMealRow): MealView {
  const first = Array.isArray(row.media) ? row.media[0] : undefined;
  const recipe = Array.isArray(row.recipes) ? row.recipes[0] : undefined;
  return {
    title: text(recipe?.title) || text(row.caption) || MEAL_FALLBACK_TITLE,
    description: text(row.description),
    author: text(row.author_username) || 'BiteClub User',
    avatarUrl: text(row.author_avatar_url),
    imageId: first && first.media_type === 'image' && isImageId(first.media_uri) ? first.media_uri : null,
  };
}

/** Base for OG URLs and the fallback image, as before (NEXT_PUBLIC_BASE_URL or biteclub.fun). */
export function mealBaseUrl(envBase: string | undefined): string {
  return envBase || 'https://biteclub.fun';
}

export const MEAL_NOT_FOUND_METADATA = { title: 'Meal not found | BiteClub' } as const;

/** Open Graph / Twitter metadata for a visible meal. `imageUrl` is the signed media[0] URL, or null. */
export function mealMetadata(view: MealView, id: string, imageUrl: string | null, baseUrl: string) {
  const image = imageUrl || `${baseUrl}/tomato.png`;
  const description = view.description || `Check out this meal from ${view.author} on BiteClub`;
  return {
    title: `${view.title} | BiteClub`,
    description,
    openGraph: {
      title: view.title,
      description,
      images: [{ url: image, width: 1200, height: 630, alt: view.title }],
      url: `${baseUrl}/meal/${id}`,
      type: 'website' as const,
    },
    twitter: {
      card: 'summary_large_image' as const,
      title: view.title,
      description,
      images: [image],
    },
  };
}
