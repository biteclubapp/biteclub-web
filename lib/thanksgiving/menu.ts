// Approved Thanksgiving drafts, snapshotted 2026-11-14. IDs are resolved only from live rows.
export const THANKSGIVING_PATH = '/thanksgiving';
export const THANKSGIVING_CT = 'web_thanksgiving';
export const menu = [
  {
    "slug": "herb-roasted-turkey-breast",
    "title": "Herb-Roasted Turkey Breast",
    "prep_time": 15,
    "cook_time": 70,
    "servings": 6,
    "section": "table"
  },
  {
    "slug": "make-ahead-turkey-gravy",
    "title": "Make-Ahead Turkey Gravy",
    "prep_time": 5,
    "cook_time": 25,
    "servings": 12,
    "section": "table"
  },
  {
    "slug": "sage-onion-stuffing",
    "title": "Sage and Onion Stuffing",
    "prep_time": 20,
    "cook_time": 60,
    "servings": 10,
    "section": "table"
  },
  {
    "slug": "cranberry-orange-sauce",
    "title": "Cranberry-Orange Sauce",
    "prep_time": 5,
    "cook_time": 12,
    "servings": 10,
    "section": "table"
  },
  {
    "slug": "green-bean-casserole",
    "title": "Green Bean Casserole",
    "prep_time": 25,
    "cook_time": 45,
    "servings": 10,
    "section": "table"
  },
  {
    "slug": "maple-roasted-sweet-potatoes",
    "title": "Maple-Roasted Sweet Potatoes",
    "prep_time": 10,
    "cook_time": 35,
    "servings": 6,
    "section": "table"
  },
  {
    "slug": "crispy-roasted-brussels-sprouts",
    "title": "Crispy Roasted Brussels Sprouts",
    "prep_time": 10,
    "cook_time": 25,
    "servings": 6,
    "section": "table"
  },
  {
    "slug": "wild-rice-stuffed-butternut-squash",
    "title": "Wild Rice Stuffed Butternut Squash",
    "prep_time": 15,
    "cook_time": 60,
    "servings": 4,
    "section": "table"
  },
  {
    "slug": "turkey-cranberry-sandwich",
    "title": "Toasted Turkey Cranberry Brie Sandwich",
    "prep_time": 5,
    "cook_time": 10,
    "servings": 2,
    "section": "leftovers"
  },
  {
    "slug": "skillet-turkey-pot-pie",
    "title": "Skillet Turkey Pot Pie",
    "prep_time": 15,
    "cook_time": 45,
    "servings": 6,
    "section": "leftovers"
  },
  {
    "slug": "leftover-turkey-enchiladas",
    "title": "Leftover Turkey Enchiladas Verdes",
    "prep_time": 20,
    "cook_time": 25,
    "servings": 6,
    "section": "leftovers"
  },
  {
    "slug": "pecan-pie",
    "title": "Pecan Pie",
    "prep_time": 20,
    "cook_time": 55,
    "servings": 8,
    "section": "desserts"
  },
  {
    "slug": "chocolate-chess-pie",
    "title": "Chocolate Chess Pie",
    "prep_time": 10,
    "cook_time": 50,
    "servings": 8,
    "section": "desserts"
  }
] as const;

/**
 * Published @kitchen recipe id per menu slug (BIT-685). The live lookup calls get_public_recipe for these ids only;
 * there is no title search. Prod has no published @kitchen recipes as of 2026-11-29, so every slot is null and the
 * page uses the static menu. The publish runbook fills an id here after the recipe is live and indexable.
 */
export const KITCHEN_RECIPE_IDS: Readonly<Record<(typeof menu)[number]['slug'], string | null>> = {
  'herb-roasted-turkey-breast': null,
  'make-ahead-turkey-gravy': null,
  'sage-onion-stuffing': null,
  'cranberry-orange-sauce': null,
  'green-bean-casserole': null,
  'maple-roasted-sweet-potatoes': null,
  'crispy-roasted-brussels-sprouts': null,
  'wild-rice-stuffed-butternut-squash': null,
  'turkey-cranberry-sandwich': null,
  'skillet-turkey-pot-pie': null,
  'leftover-turkey-enchiladas': null,
  'pecan-pie': null,
  'chocolate-chess-pie': null,
};

export function kitchenRecipeIds(): string[] {
  return menu.flatMap(dish => {
    const id = KITCHEN_RECIPE_IDS[dish.slug];
    return id ? [id] : [];
  });
}
