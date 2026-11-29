import type { CategoryNotFound, DuplicateCategoryName, EmptyName } from "./errors.ts";
import type { CategoryId } from "./ids.ts";
import { nameKey, normalizeName } from "./names.ts";
import { err, ok, type Result } from "./result.ts";
import type { Category, HouseholdData } from "./types.ts";

export function findCategory(data: HouseholdData, categoryId: CategoryId): Category | undefined {
  return data.categories.find((category) => category.id === categoryId);
}

/** The category whose name matches, ignoring case and extra spaces. */
export function findCategoryByName(data: HouseholdData, name: string): Category | undefined {
  const key = nameKey(name);
  return data.categories.find((category) => nameKey(category.name) === key);
}

/** The household's categories in shelf order: by position, then by name. */
export function sortedCategories(data: HouseholdData): readonly Category[] {
  return data.categories.toSorted(
    (a, b) => a.position - b.position || a.name.localeCompare(b.name),
  );
}

/** Adds a category after all the others. */
export function createCategory(
  data: HouseholdData,
  input: { readonly id: CategoryId; readonly name: string },
): Result<HouseholdData, EmptyName | DuplicateCategoryName> {
  const name = validateName(data, input.name, null);
  if (!name.ok) return name;
  const position = Math.max(-1, ...data.categories.map((c) => c.position)) + 1;
  return ok({
    ...data,
    categories: [...data.categories, { id: input.id, name: name.value, position }],
  });
}

export function renameCategory(
  data: HouseholdData,
  input: { readonly categoryId: CategoryId; readonly name: string },
): Result<HouseholdData, CategoryNotFound | EmptyName | DuplicateCategoryName> {
  if (findCategory(data, input.categoryId) === undefined) {
    return err({ kind: "categoryNotFound", categoryId: input.categoryId });
  }
  const name = validateName(data, input.name, input.categoryId);
  if (!name.ok) return name;
  return ok({
    ...data,
    categories: data.categories.map((c) =>
      c.id === input.categoryId ? { ...c, name: name.value } : c,
    ),
  });
}

/**
 * Puts the categories in the given order, numbering them from 0. Ids that don't exist are skipped,
 * and categories left out (say, one added on the other phone meanwhile) follow in their old order.
 * Only categories whose position changes are replaced.
 */
export function reorderCategories(
  data: HouseholdData,
  input: { readonly categoryIds: readonly CategoryId[] },
): Result<HouseholdData, never> {
  const known = new Set(data.categories.map((c) => c.id));
  const listed = [...new Set(input.categoryIds)].filter((id) => known.has(id));
  const rest = sortedCategories(data)
    .map((c) => c.id)
    .filter((id) => !listed.includes(id));
  const position = new Map([...listed, ...rest].map((id, n) => [id, n]));
  return ok({
    ...data,
    categories: data.categories.map((c) => {
      const next = position.get(c.id) ?? c.position;
      return next === c.position ? c : { ...c, position: next };
    }),
  });
}

/** Removes the category and takes it off every item. Items left with none show under "Other". */
export function deleteCategory(
  data: HouseholdData,
  input: { readonly categoryId: CategoryId },
): Result<HouseholdData, CategoryNotFound> {
  if (findCategory(data, input.categoryId) === undefined) {
    return err({ kind: "categoryNotFound", categoryId: input.categoryId });
  }
  return ok(withoutCategory(data, input.categoryId));
}

/** The data with a category and every item's link to it gone. Already gone is no change. */
export function withoutCategory(data: HouseholdData, categoryId: CategoryId): HouseholdData {
  return {
    ...data,
    categories: data.categories.filter((c) => c.id !== categoryId),
    items: data.items.map((item) =>
      item.categoryIds.includes(categoryId)
        ? { ...item, categoryIds: item.categoryIds.filter((id) => id !== categoryId) }
        : item,
    ),
  };
}

function validateName(
  data: HouseholdData,
  raw: string,
  ignoreCategoryId: CategoryId | null,
): Result<string, EmptyName | DuplicateCategoryName> {
  const name = normalizeName(raw);
  if (name === "") return err({ kind: "emptyName" });
  const existing = findCategoryByName(data, name);
  if (existing !== undefined && existing.id !== ignoreCategoryId) {
    return err({ kind: "duplicateCategoryName", existingCategoryId: existing.id });
  }
  return ok(name);
}
