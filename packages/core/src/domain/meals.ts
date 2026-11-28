import { findItem } from "./catalog.ts";
import type { DuplicateMealName, EmptyName, ItemNotFound, MealNotFound } from "./errors.ts";
import type { ItemId, MealId } from "./ids.ts";
import { findEntryForItem, groupByCategory } from "./list.ts";
import { cleanNote, compareNames, nameKey, normalizeName } from "./names.ts";
import { err, ok, type Result } from "./result.ts";
import type { Category, HouseholdData, Item, ListEntry, Meal, MealIngredient } from "./types.ts";

export function findMeal(data: HouseholdData, mealId: MealId): Meal | undefined {
  return data.meals.find((meal) => meal.id === mealId);
}

/** The meal whose name matches, ignoring case and extra spaces. */
export function findMealByName(data: HouseholdData, name: string): Meal | undefined {
  const key = nameKey(name);
  return data.meals.find((meal) => nameKey(meal.name) === key);
}

/** Every meal, alphabetical. */
export function sortedMeals(data: HouseholdData): readonly Meal[] {
  return data.meals.toSorted((a, b) => compareNames(a.name, b.name));
}

export type CreateMealInput = {
  readonly id: MealId;
  readonly name: string;
  readonly ingredients: readonly MealIngredient[];
};

export function createMeal(
  data: HouseholdData,
  input: CreateMealInput,
): Result<HouseholdData, EmptyName | DuplicateMealName | ItemNotFound> {
  const name = validateName(data, input.name, null);
  if (!name.ok) return name;
  const ingredients = validateIngredients(data, input.ingredients);
  if (!ingredients.ok) return ingredients;
  const meal: Meal = { id: input.id, name: name.value, ingredients: ingredients.value };
  return ok({ ...data, meals: [...data.meals, meal] });
}

export function renameMeal(
  data: HouseholdData,
  input: { readonly mealId: MealId; readonly name: string },
): Result<HouseholdData, MealNotFound | EmptyName | DuplicateMealName> {
  if (findMeal(data, input.mealId) === undefined) {
    return err({ kind: "mealNotFound", mealId: input.mealId });
  }
  const name = validateName(data, input.name, input.mealId);
  if (!name.ok) return name;
  return ok(updateMeal(data, input.mealId, (meal) => ({ ...meal, name: name.value })));
}

/**
 * Replaces a meal's ingredients. Order is kept; a repeated item keeps its first place and note.
 * Notes are trimmed, and a blank note is no note.
 */
export function setMealIngredients(
  data: HouseholdData,
  input: { readonly mealId: MealId; readonly ingredients: readonly MealIngredient[] },
): Result<HouseholdData, MealNotFound | ItemNotFound> {
  if (findMeal(data, input.mealId) === undefined) {
    return err({ kind: "mealNotFound", mealId: input.mealId });
  }
  const ingredients = validateIngredients(data, input.ingredients);
  if (!ingredients.ok) return ingredients;
  return ok(
    updateMeal(data, input.mealId, (meal) => ({ ...meal, ingredients: ingredients.value })),
  );
}

export function deleteMeal(
  data: HouseholdData,
  input: { readonly mealId: MealId },
): Result<HouseholdData, MealNotFound> {
  if (findMeal(data, input.mealId) === undefined) {
    return err({ kind: "mealNotFound", mealId: input.mealId });
  }
  return ok({ ...data, meals: data.meals.filter((meal) => meal.id !== input.mealId) });
}

// ---- Choosing meals ----

/** One chosen meal that uses an item, with the note it gives. */
export type MealUse = { readonly meal: Meal; readonly note: string | null };

/** One item the chosen meals need. */
export type ChecklistRow = {
  readonly item: Item;
  /** The chosen meals that use it, in the order they were chosen. */
  readonly uses: readonly MealUse[];
  /** Its entry, when the item is already on the list. */
  readonly entry: ListEntry | null;
};

export type ChecklistGroup = {
  readonly category: Category | null;
  readonly rows: readonly ChecklistRow[];
};

/**
 * Every item the chosen meals use, once each, grouped like the list. Meals that no longer exist
 * are skipped. Nothing here decides what goes on the list: the person ticks what they need.
 */
export function mealChecklist(
  data: HouseholdData,
  mealIds: readonly MealId[],
): readonly ChecklistGroup[] {
  const uses = new Map<ItemId, MealUse[]>();
  for (const mealId of new Set(mealIds)) {
    const meal = findMeal(data, mealId);
    if (meal === undefined) continue;
    for (const ingredient of meal.ingredients) {
      const list = uses.get(ingredient.itemId) ?? [];
      list.push({ meal, note: ingredient.note });
      uses.set(ingredient.itemId, list);
    }
  }
  const rows = [...uses].flatMap(([itemId, itemUses]): ChecklistRow[] => {
    const item = findItem(data, itemId);
    if (item === undefined) return [];
    return [{ item, uses: itemUses, entry: findEntryForItem(data, itemId) ?? null }];
  });
  return groupByCategory(data, rows);
}

function validateName(
  data: HouseholdData,
  raw: string,
  ignoreMealId: MealId | null,
): Result<string, EmptyName | DuplicateMealName> {
  const name = normalizeName(raw);
  if (name === "") return err({ kind: "emptyName" });
  const existing = findMealByName(data, name);
  if (existing !== undefined && existing.id !== ignoreMealId) {
    return err({ kind: "duplicateMealName", existingMealId: existing.id });
  }
  return ok(name);
}

function validateIngredients(
  data: HouseholdData,
  ingredients: readonly MealIngredient[],
): Result<readonly MealIngredient[], ItemNotFound> {
  const seen = new Set<ItemId>();
  const cleaned: MealIngredient[] = [];
  for (const ingredient of ingredients) {
    if (findItem(data, ingredient.itemId) === undefined) {
      return err({ kind: "itemNotFound", itemId: ingredient.itemId });
    }
    if (seen.has(ingredient.itemId)) continue;
    seen.add(ingredient.itemId);
    cleaned.push({ itemId: ingredient.itemId, note: cleanNote(ingredient.note ?? "") });
  }
  return ok(cleaned);
}

function updateMeal(
  data: HouseholdData,
  mealId: MealId,
  update: (meal: Meal) => Meal,
): HouseholdData {
  return { ...data, meals: data.meals.map((meal) => (meal.id === mealId ? update(meal) : meal)) };
}
