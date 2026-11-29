import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import {
  acceptPublicRecipe, attachPublicLineage, callPublicRecipe, fetchPublicRecipes, isRecipeId, listPublicRecipeIds, publicRecipeRow,
  type LineageLookup, type PublicRecipeRpcRow, type RecipeIdsRpcClient, type RecipeRpcClient,
} from '../lib/publicRecipe.ts';
import { KITCHEN_USER_ID, needsRecipeLineage, recipeImageId, recipeJsonLd, recipeSitemapRows, recipeVisibility, WILL_USER_ID, type RecipeRow } from '../lib/seo.ts';
import { KITCHEN_RECIPE_IDS, kitchenRecipeIds, menu } from '../lib/thanksgiving/menu.ts';
import { pool } from '../lib/whatsForDinner/pool.ts';
import { resolveDinnerPool } from '../lib/whatsForDinner/resolve.ts';

const ID = '0b6c3c55-4a8e-4b8e-9d3e-2f1f6a7b8c9d';
const ID2 = '1b6c3c55-4a8e-4b8e-9d3e-2f1f6a7b8c9d';
const PARENT = '2b6c3c55-4a8e-4b8e-9d3e-2f1f6a7b8c9d';
const STRANGER = '99999999-9999-4999-8999-999999999999';

const rpcRow = (extra: Partial<PublicRecipeRpcRow> = {}): PublicRecipeRpcRow => ({
  recipe_id: ID,
  lineage_key: `r${ID}`,
  title: 'Brown Butter Pasta',
  author_id: WILL_USER_ID,
  author_username: 'will',
  author_full_name: 'Will Jarrard',
  author_avatar_url: 'https://example.com/a.png',
  prep_time: 10,
  cook_time: 20,
  servings: 2,
  steps: 2,
  ingredient_count: 2,
  cover_media_uri: 'photo-1',
  media: [{ media_uri: 'photo-1', media_type: 'image', display_order: 0 }, { media_uri: 'clip-1', media_type: 'video', display_order: 1 }],
  ingredients_text: ['200g pasta', '3 tbsp butter'],
  instructions: ['Boil pasta.', 'Brown the butter.'],
  simplified_instructions: null,
  source_name: 'NYT Cooking',
  source_url: 'https://cooking.nytimes.com/x',
  created_at: '2026-11-01T12:00:00Z',
  ...extra,
});

function fakeClient(respond: (id: string) => { data: unknown; error: unknown } | Error) {
  const calls: string[] = [];
  const client: RecipeRpcClient = {
    rpc(fn, args) {
      assert.equal(fn, 'get_public_recipe');
      calls.push(args.p_recipe_id);
      const r = respond(args.p_recipe_id);
      return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
    },
  };
  return { client, calls };
}

function stubbedSupabase(respond: (body: { p_recipe_id: string }) => { status: number; body: unknown }) {
  const requests: Array<{ method: string; path: string; body: unknown }> = [];
  const client = createClient('https://project.supabase.co', 'anon-test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        requests.push({ method: init?.method ?? 'GET', path: new URL(url).pathname, body });
        const r = respond(body);
        return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
      },
    },
  });
  return { client: client as unknown as RecipeRpcClient, requests };
}

/** Lineage nodes as the service-role pointer lookup returns them. */
function lookupFrom(nodes: RecipeRow[] | null) {
  const calls: string[][] = [];
  const lookup: LineageLookup = async ids => {
    calls.push(ids);
    return nodes === null ? null : nodes.filter(n => ids.includes(n.id));
  };
  return { lookup, calls };
}

test('recipe id must be a uuid, and bad ids make no request', async () => {
  assert.equal(isRecipeId(ID), true);
  for (const bad of ['', 'abc', `${ID}x`, '../recipes', null, 7]) assert.equal(isRecipeId(bad), false);
  const { client, calls } = fakeClient(() => ({ data: [rpcRow()], error: null }));
  for (const bad of ['not-a-uuid', `${ID}' or 1=1`, '']) assert.deepEqual(await callPublicRecipe(client, bad), { row: null, failed: false });
  assert.equal((await fetchPublicRecipes(client, ['nope', ''])).rows.length, 0);
  assert.equal(calls.length, 0);
});

test('real supabase-js client sends only POST /rest/v1/rpc/get_public_recipe', async () => {
  const stub = stubbedSupabase(body => ({ status: 200, body: body.p_recipe_id === ID ? [rpcRow()] : [] }));
  const { rows, failed } = await fetchPublicRecipes(stub.client, [ID, ID2, ID.toUpperCase(), 'bad']);
  assert.equal(failed, false);
  assert.deepEqual(rows.map(r => r.id), [ID]);
  assert.equal(stub.requests.length, 2);
  for (const r of stub.requests) {
    assert.equal(r.method, 'POST');
    assert.equal(r.path, '/rest/v1/rpc/get_public_recipe');
  }
  assert.deepEqual(stub.requests.map(r => r.body), [{ p_recipe_id: ID }, { p_recipe_id: ID2 }]);
  assert.ok(stub.requests.every(r => !/\/rest\/v1\/(recipes|profiles|recipe_media|original_recipes)/.test(r.path)));
});

test('no RPC row (deleted, banned, non-public, unknown) is not found; errors are failures', async () => {
  const empty = stubbedSupabase(() => ({ status: 200, body: [] }));
  assert.deepEqual(await callPublicRecipe(empty.client, ID), { row: null, failed: false });
  const broken = stubbedSupabase(() => ({ status: 400, body: { code: '22P02' } }));
  assert.deepEqual(await callPublicRecipe(broken.client, ID), { row: null, failed: true });
  assert.deepEqual(await callPublicRecipe(fakeClient(() => new Error('network')).client, ID), { row: null, failed: true });
  for (const data of [null, {}, 'x', [null], [rpcRow({ recipe_id: ID2 })]]) assert.equal(acceptPublicRecipe(ID, data, null), null);
  assert.equal(acceptPublicRecipe(ID, [rpcRow()], { code: 'x' }), null);
});

test('fetchPublicRecipes reports failed only when every call errored', async () => {
  assert.equal((await fetchPublicRecipes(fakeClient(() => new Error('down')).client, [ID, ID2])).failed, true);
  const mixed = await fetchPublicRecipes(fakeClient(id => (id === ID ? { data: [rpcRow()], error: null } : new Error('down'))).client, [ID, ID2]);
  assert.equal(mixed.failed, false);
  assert.equal(mixed.rows.length, 1);
  assert.equal((await fetchPublicRecipes(fakeClient(() => ({ data: [], error: null })).client, [ID])).failed, false);
  assert.equal((await fetchPublicRecipes(fakeClient(() => ({ data: [], error: null })).client, [])).failed, false);
});

test('mapping uses only RPC fields and never carries author_full_name', () => {
  const row = publicRecipeRow(rpcRow());
  assert.equal(row.id, ID);
  assert.equal(row.user_id, WILL_USER_ID);
  assert.equal(row.author_username, 'will');
  assert.deepEqual(row.profiles, { username: 'will', avatar_url: 'https://example.com/a.png' });
  assert.equal(row.source, 'https://cooking.nytimes.com/x');
  assert.deepEqual(row.recipe_media, [{ media_uri: 'photo-1', media_type: 'image' }, { media_uri: 'clip-1', media_type: 'video' }]);
  assert.doesNotMatch(JSON.stringify(row), /Will Jarrard|full_name/);
  assert.equal(publicRecipeRow(rpcRow({ source_url: null })).source, 'NYT Cooking');
  assert.equal(publicRecipeRow(rpcRow({ source_url: ' ', source_name: null })).source, null);
  assert.equal(publicRecipeRow(rpcRow({ media: null })).recipe_media?.length, 0);
  const ld = recipeJsonLd(row);
  assert.deepEqual(ld.author, { '@type': 'Person', name: 'will' });
  assert.equal(recipeJsonLd(publicRecipeRow(rpcRow({ author_username: null }))).author, undefined);
});

test('BIT-699 fields: notes, legacy source fallback, same-author original media; all tolerate absence', () => {
  // Before the migration is pushed the three columns are absent: same output as without them.
  const before = publicRecipeRow(rpcRow({ media: [] }));
  assert.equal(before.notes, null);
  assert.equal(before.original_recipes, undefined);
  assert.equal(recipeImageId(before), null);
  const row = publicRecipeRow(rpcRow({
    media: [], notes: 'Rest 10 min.', source: 'Grandma',
    original_media: [{ media_uri: 'clip-o', media_type: 'video', display_order: 0 }, { media_uri: 'orig-1', media_type: null, display_order: 1 }, { media_uri: null, media_type: 'image' }],
  }));
  assert.equal(row.notes, 'Rest 10 min.');
  assert.equal(row.source, 'https://cooking.nytimes.com/x');
  assert.deepEqual(row.original_recipes, { user_id: WILL_USER_ID, original_recipe_media: [{ media_uri: 'clip-o', media_type: 'video' }, { media_uri: 'orig-1', media_type: null }] });
  // Original-photo fallback, also under the strict same-author rule used for indexable output.
  assert.equal(recipeImageId(row), 'orig-1');
  assert.equal(recipeImageId(row, { sameAuthorMedia: false }), 'orig-1');
  assert.equal(recipeImageId(publicRecipeRow(rpcRow({ original_media: [{ media_uri: 'orig-1', media_type: 'image' }] }))), 'photo-1');
  // Source line: source_url, else source_name, else the legacy source.
  assert.equal(publicRecipeRow(rpcRow({ source_url: null, source_name: ' ', source: 'Grandma' })).source, 'Grandma');
  assert.equal(publicRecipeRow(rpcRow({ source_url: null, source_name: null, source: null })).source, null);
  assert.equal(publicRecipeRow(rpcRow({ notes: '   ' })).notes, null);
  for (const original_media of [null, [], 'x', {}]) assert.equal(publicRecipeRow(rpcRow({ original_media: original_media as never })).original_recipes, undefined);
  assert.equal(publicRecipeRow(rpcRow({ author_id: null, original_media: [{ media_uri: 'orig-1', media_type: 'image' }] })).original_recipes, undefined);
});

test('list_public_recipe_ids: RPC ids first, select fallback while absent or on error, null when both fail', async () => {
  const A = [KITCHEN_USER_ID, WILL_USER_ID];
  const calls: unknown[] = [];
  const rpc = (r: { data: unknown; error: unknown } | Error): RecipeIdsRpcClient => ({
    rpc(fn, args) { calls.push([fn, args]); return r instanceof Error ? Promise.reject(r) : Promise.resolve(r); },
  });
  let fallbacks = 0;
  const fallback = async () => { fallbacks++; return [ID2]; };
  assert.deepEqual(await listPublicRecipeIds(rpc({ data: [{ recipe_id: ID }, { recipe_id: 'bad' }, null], error: null }), A, fallback), [ID]);
  assert.deepEqual(calls[0], ['list_public_recipe_ids', { p_author_ids: A, p_limit: 5000 }]);
  assert.equal(fallbacks, 0);
  assert.deepEqual(await listPublicRecipeIds(rpc({ data: null, error: { code: 'PGRST202' } }), A, fallback), [ID2]);
  assert.deepEqual(await listPublicRecipeIds(rpc(new Error('down')), A, fallback), [ID2]);
  assert.equal(fallbacks, 2);
  assert.equal(await listPublicRecipeIds(rpc({ data: null, error: {} }), A, async () => null), null);
  assert.equal(await listPublicRecipeIds(rpc({ data: null, error: {} }), A, async () => { throw new Error('no key'); }), null);
  const sitemap = readFileSync(new URL('../app/sitemap.ts', import.meta.url), 'utf8');
  assert.match(sitemap, /listAuthorRecipeIds\(authorIds\)/);
  const lib = readFileSync(new URL('../lib/supabase.ts', import.meta.url), 'utf8');
  assert.match(lib, /listPublicRecipeIds\(supabase as unknown as RecipeIdsRpcClient, authorIds, \(\) => selectAuthorRecipeIds\(authorIds\)\)/);
});

test('lib/supabase.ts (service role) is server-only', () => {
  const lib = readFileSync(new URL('../lib/supabase.ts', import.meta.url), 'utf8');
  assert.match(lib, /^import 'server-only';$/m);
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(pkg.dependencies['server-only']);
});

test('lineage: same-author chain is indexable; lookup is server-side, pointers only, allowlisted authors only', async () => {
  const row = publicRecipeRow(rpcRow());
  const other = publicRecipeRow(rpcRow({ recipe_id: ID2, author_id: STRANGER }));
  const { lookup, calls } = lookupFrom([
    { id: ID, user_id: WILL_USER_ID, parent_recipe_id: PARENT, copied_from_recipe_id: null, branched_from_recipe_id: null, original_recipe_id: null },
    { id: PARENT, user_id: WILL_USER_ID, parent_recipe_id: PARENT, copied_from_recipe_id: null, branched_from_recipe_id: null, original_recipe_id: null },
  ]);
  assert.deepEqual(await attachPublicLineage([row, other], r => needsRecipeLineage(r), lookup), { lookupFailed: false });
  assert.deepEqual(calls, [[ID], [PARENT]]);
  assert.equal(recipeVisibility(row), 'indexable');
  assert.equal(row.parent_recipe_id, PARENT);
  // Only the verdict is kept: the lookup catalog is never attached to a returned row.
  assert.equal(row.__lineage, undefined);
  assert.equal(row.__lineage_same_author, true);
  assert.equal(recipeVisibility(other), 'unlisted');
  assert.equal(other.__lineage_unverified, undefined);
});

test('lineage fails closed: foreign ancestor, missing ancestor, foreign original, lookup failure, root mismatch', async () => {
  const cases: Array<[string, RecipeRow[] | null]> = [
    ['foreign ancestor', [
      { id: ID, user_id: WILL_USER_ID, parent_recipe_id: PARENT },
      { id: PARENT, user_id: STRANGER, parent_recipe_id: null },
    ]],
    ['missing ancestor', [{ id: ID, user_id: WILL_USER_ID, copied_from_recipe_id: PARENT }]],
    ['foreign original', [{ id: ID, user_id: WILL_USER_ID, original_recipe_id: 'o1', original_recipes: { user_id: STRANGER } }]],
    ['unknown original owner', [{ id: ID, user_id: WILL_USER_ID, original_recipe_id: 'o1' }]],
    ['lookup failed', null],
    ['root missing', []],
    ['root owner differs from RPC author', [{ id: ID, user_id: STRANGER }]],
  ];
  for (const [name, nodes] of cases) {
    const row = publicRecipeRow(rpcRow());
    await attachPublicLineage([row], r => needsRecipeLineage(r), lookupFrom(nodes).lookup);
    assert.equal(recipeVisibility(row), 'unlisted', name);
    assert.equal(row.__lineage, undefined, name);
  }
  const thrown = publicRecipeRow(rpcRow());
  assert.deepEqual(await attachPublicLineage([thrown], () => true, async () => { throw new Error('no service key'); }), { lookupFailed: true });
  assert.equal(thrown.__lineage_unverified, true);
  assert.equal(recipeVisibility(thrown), 'unlisted');
  // A null-owner original (catalog import) is still same-author, as before.
  const ok = publicRecipeRow(rpcRow());
  await attachPublicLineage([ok], r => needsRecipeLineage(r), lookupFrom([{ id: ID, user_id: WILL_USER_ID, original_recipe_id: 'o1', original_recipes: { user_id: null } }]).lookup);
  assert.equal(recipeVisibility(ok), 'indexable');
  // RPC original media survives the lookup (which selects owners only, never media).
  const withPhoto = publicRecipeRow(rpcRow({ media: [], original_media: [{ media_uri: 'orig-1', media_type: 'image' }] }));
  await attachPublicLineage([withPhoto], r => needsRecipeLineage(r), lookupFrom([{ id: ID, user_id: WILL_USER_ID, original_recipe_id: 'o1', original_recipes: { user_id: WILL_USER_ID } }]).lookup);
  assert.equal(recipeVisibility(withPhoto), 'indexable');
  assert.equal(recipeImageId(withPhoto), 'orig-1');
  // A lookup saying the original belongs to someone else wins over the RPC row and fails closed.
  const foreign = publicRecipeRow(rpcRow({ media: [], original_media: [{ media_uri: 'orig-1', media_type: 'image' }] }));
  await attachPublicLineage([foreign], r => needsRecipeLineage(r), lookupFrom([{ id: ID, user_id: WILL_USER_ID, original_recipe_id: 'o1', original_recipes: { user_id: STRANGER } }]).lookup);
  assert.equal(recipeVisibility(foreign), 'unlisted');
  assert.equal(recipeImageId(foreign), null);
});

test('sitemap rows come only from RPC rows that pass lineage', async () => {
  const good = publicRecipeRow(rpcRow());
  const bad = publicRecipeRow(rpcRow({ recipe_id: ID2 }));
  await attachPublicLineage([good, bad], r => needsRecipeLineage(r), lookupFrom([
    { id: ID, user_id: WILL_USER_ID },
    { id: ID2, user_id: WILL_USER_ID, branched_from_recipe_id: PARENT },
  ]).lookup);
  const rows = recipeSitemapRows([good, bad], [KITCHEN_USER_ID, WILL_USER_ID]);
  assert.deepEqual(rows.map(r => r.url), [`https://www.biteclub.fun/recipe/${ID}`]);
  assert.equal(rows[0].lastModified?.toISOString(), '2026-11-01T12:00:00.000Z');
});

test('thanksgiving: one pinned id slot per menu slug, none invented, and live rows must be Kitchen-authored', () => {
  assert.deepEqual(Object.keys(KITCHEN_RECIPE_IDS).sort(), menu.map(d => d.slug).sort());
  for (const id of Object.values(KITCHEN_RECIPE_IDS)) assert.ok(id === null || isRecipeId(id));
  assert.deepEqual(kitchenRecipeIds(), Object.values(KITCHEN_RECIPE_IDS).filter(Boolean));
  const live = readFileSync(new URL('../lib/thanksgiving/live.ts', import.meta.url), 'utf8');
  assert.match(live, /fetchPublicRecipesWithLineage\(kitchenRecipeIds\(\)\)/);
  assert.match(live, /row\.user_id === KITCHEN_USER_ID/);
});

test('whats-for-dinner: RPC per pool id and author_username, never profiles', () => {
  const live = readFileSync(new URL('../lib/whatsForDinner/live.ts', import.meta.url), 'utf8');
  assert.match(live, /fetchPublicRecipesWithLineage\(pool\.map\(dish => dish\.id\)\)/);
  assert.match(live, /resolveDinnerPool\(rows, failed\)/);
  assert.doesNotMatch(live, /lineageFailed/);
  const dish = pool[0];
  const row: RecipeRow = { ...publicRecipeRow(rpcRow({ recipe_id: dish.id, author_username: '@chef' })), profiles: { username: 'someone-else' } };
  row.__lineage_same_author = true;
  const cards = resolveDinnerPool([row], false);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].username, 'chef');
  // Lineage lookup failed: the row is unverified and dropped, and no pinned fallback cards appear.
  const unverified: RecipeRow = { ...publicRecipeRow(rpcRow({ recipe_id: dish.id })), __lineage_unverified: true };
  assert.deepEqual(resolveDinnerPool([unverified], false), []);
});

test('public pages have no anon recipes/profiles table reads or embeds', () => {
  const files = ['lib/supabase.ts', 'lib/thanksgiving/live.ts', 'lib/whatsForDinner/live.ts', 'app/sitemap.ts',
    'app/recipe/[id]/page.tsx', 'app/recipe/[id]/cover/route.ts', 'app/thanksgiving/page.tsx', 'app/whats-for-dinner/page.tsx', 'lib/coverImage.ts'];
  for (const f of files) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /\bsupabase\s*\.from\(/, `${f}: anon table read`);
    assert.doesNotMatch(src, /\.from\(\s*['"]profiles['"]/, `${f}: profiles read`);
    assert.doesNotMatch(src, /profiles!|recipe_media\s*\(|original_recipe_media/, `${f}: embed`);
  }
  const lib = readFileSync(new URL('../lib/supabase.ts', import.meta.url), 'utf8');
  // The only recipes table reads left are server-side (service role): pointer columns and id-only listing.
  const reads = [...lib.matchAll(/\.from\('recipes'\)\s*(?:\n\s*)?\.select\(([^)]*)\)/g)].map(m => m[1].trim());
  assert.deepEqual(reads, ['LINEAGE_SELECT', "'id'"]);
  assert.match(lib, /LINEAGE_SELECT = 'id,user_id,parent_recipe_id,copied_from_recipe_id,branched_from_recipe_id,original_recipe_id,original_recipes:original_recipe_id\(user_id\)'/);
  assert.equal((lib.match(/createServerClient\(\)\s*(?:\n\s*)?\.from\('recipes'\)/g) || []).length, 2);
});
