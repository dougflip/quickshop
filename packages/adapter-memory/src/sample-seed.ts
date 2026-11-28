import {
  asCategoryId,
  asEntryId,
  asHouseholdId,
  asInstant,
  asItemId,
  asUserId,
  type Category,
  type CategoryId,
  type Item,
  type ListEntry,
  type Meal,
  asMealId,
} from "@quickshop/core";
import type { MemorySeed } from "./memory-server.ts";

export const sample = {
  household: asHouseholdId("home"),
  doug: asUserId("doug"),
  alex: asUserId("alex"),
  credentials: {
    doug: { email: "doug@example.com", password: "doug" },
    alex: { email: "alex@example.com", password: "alex" },
  },
} as const;

const categoryNames = [
  "Produce",
  "Bakery",
  "Dairy",
  "Meat & fish",
  "Pantry",
  "Frozen",
  "Household",
];

const itemsByCategory: Record<string, readonly string[]> = {
  Produce: ["Bananas", "Apples", "Spinach", "Avocados", "Onions"],
  Bakery: ["Sourdough bread", "Bagels"],
  Dairy: ["Milk", "Greek yogurt", "Cheddar", "Eggs", "Butter"],
  "Meat & fish": ["Chicken thighs", "Salmon", "Ground beef"],
  Pantry: ["Pasta", "Rice", "Peanut butter", "Coffee", "Olive oil", "Tortillas", "Salsa"],
  Frozen: ["Frozen peas", "Ice cream"],
  Household: ["Paper towels", "Dish soap", "Trash bags"],
};

const slug = (name: string) => name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-");
export const sampleCategoryId = (name: string): CategoryId => asCategoryId(`cat-${slug(name)}`);
export const sampleItemId = (name: string) => asItemId(`item-${slug(name)}`);

const sampleMeal = (name: string, ingredients: [string, string | null][]): Meal => ({
  id: asMealId(`meal-${slug(name)}`),
  name,
  ingredients: ingredients.map(([item, note]) => ({ itemId: sampleItemId(item), note })),
});

/** Doug and Alex sharing "Home", with a small catalog and a few things already on the list, and two meals that share Ground beef. */
export function createSampleSeed(): MemorySeed {
  const categories: Category[] = categoryNames.map((name, position) => ({
    id: sampleCategoryId(name),
    name,
    position,
  }));
  const items: Item[] = Object.entries(itemsByCategory).flatMap(([category, names]) =>
    names.map((name) => ({
      id: sampleItemId(name),
      name,
      categoryIds: [sampleCategoryId(category)],
    })),
  );
  const onList: [string, string | null][] = [
    ["Milk", "2 gallons"],
    ["Bananas", null],
    ["Eggs", null],
    ["Coffee", "the good kind"],
  ];
  const entries: ListEntry[] = onList.map(([name, note]) => ({
    id: asEntryId(`entry-${slug(name)}`),
    itemId: sampleItemId(name),
    note,
    status: "needed",
    addedBy: sample.doug,
    updatedAt: asInstant(Date.UTC(2026, 0, 1)),
  }));
  const meals: Meal[] = [
    sampleMeal("Tacos", [
      ["Ground beef", "1 lb"],
      ["Tortillas", null],
      ["Salsa", null],
      ["Avocados", "2"],
      ["Cheddar", null],
    ]),
    sampleMeal("Pasta night", [
      ["Pasta", null],
      ["Ground beef", "1 lb"],
      ["Onions", null],
      ["Olive oil", null],
    ]),
  ];
  return {
    users: [
      { id: sample.doug, displayName: "Doug", ...sample.credentials.doug },
      { id: sample.alex, displayName: "Alex", ...sample.credentials.alex },
    ],
    households: [
      {
        household: { id: sample.household, name: "Home" },
        memberIds: [sample.doug, sample.alex],
        data: { categories, items, entries, meals, shop: { kind: "planning" } },
      },
    ],
  };
}
