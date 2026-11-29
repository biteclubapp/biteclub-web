import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import {
  acceptPublicMeal, fetchPublicMeal, isMealId, MEAL_FALLBACK_TITLE, MEAL_NOT_FOUND_METADATA, mealBaseUrl, mealMetadata, mealView,
  type MealRpcClient, type PublicMealRow,
} from '../lib/meal.ts';

const ID = '0b6c3c55-4a8e-4b8e-9d3e-2f1f6a7b8c9d';
const BASE = 'https://biteclub.fun';

const row = (extra: Partial<PublicMealRow> = {}): PublicMealRow => ({
  id: ID,
  caption: 'Sunday sauce',
  description: 'Slow simmered.',
  rating: 5,
  meal_date: '2026-11-28',
  post_type: 'meal',
  created_at: '2026-11-28T18:00:00Z',
  author_id: '99999999-9999-4999-8999-999999999999',
  author_username: 'will',
  author_full_name: null,
  author_avatar_url: 'https://example.com/a.png',
  media: [
    { media_uri: 'photo-1', media_type: 'image', display_order: 0 },
    { media_uri: 'photo-2', media_type: 'image', display_order: 1 },
  ],
  recipes: [{ recipe_id: 'r1', title: 'Marinara', cover_media_uri: 'cover-1' }],
  like_count: 3,
  comments: [],
  tagged_users: [],
  ...extra,
});

/** A fake rpc client recording every call; `result` is what PostgREST would return. */
function fakeClient(result: { data: unknown; error: unknown } | Error) {
  const calls: Array<{ fn: string; args: unknown }> = [];
  const client: MealRpcClient = {
    rpc(fn, args) {
      calls.push({ fn, args });
      return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
    },
  };
  return { client, calls };
}

/** A real supabase-js client whose fetch is stubbed, to check the exact REST request. */
function stubbedSupabase(respond: (url: string) => { status: number; body: unknown }) {
  const urls: string[] = [];
  const bodies: unknown[] = [];
  const client = createClient('https://project.supabase.co', 'anon-test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        urls.push(url);
        bodies.push(init?.body ? JSON.parse(String(init.body)) : null);
        const { status, body } = respond(url);
        return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      },
    },
  });
  return { client: client as unknown as MealRpcClient, urls, bodies };
}

test('meal id must be a uuid', () => {
  assert.equal(isMealId(ID), true);
  assert.equal(isMealId(ID.toUpperCase()), true);
  for (const bad of ['', 'abc', `${ID}x`, `${ID}/`, '../meals', '1', null, undefined, 42]) assert.equal(isMealId(bad), false);
});

test('bad id is not found without any request', async () => {
  for (const bad of ['not-a-uuid', `${ID}' or 1=1`, '%00', '']) {
    const { client, calls } = fakeClient({ data: [row()], error: null });
    assert.equal(await fetchPublicMeal(client, bad), null);
    assert.equal(calls.length, 0);
  }
});

test('public meal reads only the get_public_meal RPC, never /rest/v1/meals', async () => {
  const stub = stubbedSupabase(() => ({ status: 200, body: [row()] }));
  const meal = await fetchPublicMeal(stub.client, ID);
  assert.equal(meal?.id, ID);
  assert.equal(stub.urls.length, 1);
  const url = new URL(stub.urls[0]);
  assert.equal(url.pathname, '/rest/v1/rpc/get_public_meal');
  assert.deepEqual(stub.bodies[0], { p_meal_id: ID });
  assert.ok(stub.urls.every(u => !new URL(u).pathname.startsWith('/rest/v1/meals')));
  assert.ok(stub.urls.every(u => !/meal_media|meals_media|profiles/.test(u)));
});

test('deleted, private-club or unknown meal (no RPC row) is not found', async () => {
  // decide_meal_visible fails for deleted meals, banned authors and private-club meals for anon,
  // so the RPC returns an empty set for all of them.
  const stub = stubbedSupabase(() => ({ status: 200, body: [] }));
  assert.equal(await fetchPublicMeal(stub.client, ID), null);
  assert.equal(new URL(stub.urls[0]).pathname, '/rest/v1/rpc/get_public_meal');
  for (const data of [[], null, undefined, {}, 'x', [null]]) {
    assert.equal(await fetchPublicMeal(fakeClient({ data, error: null }).client, ID), null);
  }
});

test('RPC errors and network failures are not found', async () => {
  const stub = stubbedSupabase(() => ({ status: 400, body: { code: '22P02', message: 'invalid input' } }));
  assert.equal(await fetchPublicMeal(stub.client, ID), null);
  assert.equal(await fetchPublicMeal(fakeClient({ data: [row()], error: { code: 'PGRST202' } }).client, ID), null);
  assert.equal(await fetchPublicMeal(fakeClient(new Error('network')).client, ID), null);
});

test('a row for another id is rejected', () => {
  assert.equal(acceptPublicMeal(ID, [row({ id: '11111111-1111-4111-8111-111111111111' })], null), null);
  assert.equal(acceptPublicMeal(ID, [row()], null)?.id, ID);
  assert.equal(acceptPublicMeal(ID, row(), null)?.id, ID);
});

test('upper-case id is sent and matched lower-case', async () => {
  const { client, calls } = fakeClient({ data: [row()], error: null });
  assert.equal((await fetchPublicMeal(client, ID.toUpperCase()))?.id, ID);
  assert.deepEqual(calls, [{ fn: 'get_public_meal', args: { p_meal_id: ID } }]);
});

test('mapping: title, description, author, avatar and image', () => {
  assert.deepEqual(mealView(row()), {
    title: 'Marinara',
    description: 'Slow simmered.',
    author: 'will',
    avatarUrl: 'https://example.com/a.png',
    imageId: 'photo-1',
  });
  assert.equal(mealView(row({ recipes: [] })).title, 'Sunday sauce');
  assert.equal(mealView(row({ recipes: [{ recipe_id: 'r1', title: '  ' }] })).title, 'Sunday sauce');
  assert.equal(mealView(row({ recipes: null, caption: null })).title, 'A dish on BiteClub');
  assert.equal(mealView(row({ description: null })).description, null);
  assert.equal(mealView(row({ author_avatar_url: null })).avatarUrl, null);
});

test('mapping never shows full_name, even if the RPC sent one', () => {
  assert.equal(mealView(row({ author_full_name: 'Will Jarrard' })).author, 'will');
  assert.equal(mealView(row({ author_username: null, author_full_name: 'Will Jarrard' })).author, 'BiteClub User');
});

test('only media[0] is signed, and only when it is an image with a safe id', () => {
  assert.equal(mealView(row({ media: [] })).imageId, null);
  assert.equal(mealView(row({ media: null })).imageId, null);
  assert.equal(mealView(row({ media: [{ media_uri: 'clip-1', media_type: 'video' }, { media_uri: 'photo-2', media_type: 'image' }] })).imageId, null);
  for (const uri of ['https://evil.example/x', '../secret', 'a//b', '', null]) {
    assert.equal(mealView(row({ media: [{ media_uri: uri, media_type: 'image' }] })).imageId, null);
  }
});

test('public meal metadata carries the signed OG image', () => {
  const signed = 'https://imagedelivery.net/hash/photo-1/public?exp=1&sig=abc';
  const meta = mealMetadata(mealView(row()), ID, signed, BASE);
  assert.equal(meta.title, 'Marinara | BiteClub');
  assert.equal(meta.description, 'Slow simmered.');
  assert.deepEqual(meta.openGraph.images, [{ url: signed, width: 1200, height: 630, alt: 'Marinara' }]);
  assert.equal(meta.openGraph.url, `${BASE}/meal/${ID}`);
  assert.equal(meta.openGraph.type, 'website');
  assert.equal(meta.twitter.card, 'summary_large_image');
  assert.deepEqual(meta.twitter.images, [signed]);
});

test('metadata falls back to the tomato and the author line', () => {
  const meta = mealMetadata(mealView(row({ description: null, media: [] })), ID, null, BASE);
  assert.equal(meta.description, 'Check out this meal from will on BiteClub');
  assert.equal(meta.openGraph.images[0].url, `${BASE}/tomato.png`);
  assert.deepEqual(meta.twitter.images, [`${BASE}/tomato.png`]);
});

test('not-found metadata says nothing about the meal', () => {
  assert.deepEqual(MEAL_NOT_FOUND_METADATA, { title: 'Meal not found | BiteClub' });
  assert.equal(mealBaseUrl(undefined), BASE);
  assert.equal(mealBaseUrl(''), BASE);
  assert.equal(mealBaseUrl('https://www.biteclub.fun'), 'https://www.biteclub.fun');
});

test('empty or whitespace recipe title and caption fall back to "A dish on BiteClub" in the h1 and OG/Twitter title', () => {
  assert.equal(MEAL_FALLBACK_TITLE, 'A dish on BiteClub');
  const blanks: Array<string | null> = ['', ' ', '  \t\n ', null];
  for (const title of blanks) {
    for (const caption of blanks) {
      for (const recipes of [[{ recipe_id: 'r1', title }], [], null]) {
        const view = mealView(row({ recipes, caption }));
        assert.equal(view.title, 'A dish on BiteClub');
        const meta = mealMetadata(view, ID, null, BASE);
        assert.equal(meta.title, 'A dish on BiteClub | BiteClub');
        assert.equal(meta.openGraph.title, 'A dish on BiteClub');
        assert.equal(meta.openGraph.images[0].alt, 'A dish on BiteClub');
        assert.equal(meta.twitter.title, 'A dish on BiteClub');
      }
    }
  }
  // A non-blank caption still wins over the fallback, and a non-blank recipe title over the caption.
  assert.equal(mealView(row({ recipes: [{ recipe_id: 'r1', title: ' ' }], caption: 'Tacos' })).title, 'Tacos');
  assert.equal(mealView(row({ recipes: [{ recipe_id: 'r1', title: 'Birria' }], caption: ' ' })).title, 'Birria');
});
