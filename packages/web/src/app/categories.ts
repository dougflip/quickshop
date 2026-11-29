import { sortedCategories, type HouseholdData, type Item } from "@quickshop/core";

/** The household's categories in shelf order. */
export const orderedCategories = sortedCategories;

/** "Dairy, Frozen": an item's categories by name, in the item's own order. */
export function categoryNames(data: HouseholdData, item: Item): string {
  return item.categoryIds
    .flatMap((id) => data.categories.find((c) => c.id === id)?.name ?? [])
    .join(", ");
}
