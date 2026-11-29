import { describe, expect, it } from "vitest";
import {
  createCategory,
  deleteCategory,
  findCategory,
  renameCategory,
  reorderCategories,
  sortedCategories,
} from "./categories.ts";
import { cat, expectErr, expectOk, item, sampleHousehold } from "./fixtures.test-support.ts";
import { asCategoryId } from "./ids.ts";
import { groupEntries } from "./list.ts";
import { emptyHousehold } from "./types.ts";

const newId = asCategoryId("new");
const names = (data: ReturnType<typeof sampleHousehold>) =>
  sortedCategories(data).map((c) => c.name);

describe("createCategory", () => {
  it("adds a normalized category after all the others", () => {
    const data = expectOk(
      createCategory(sampleHousehold(), { id: newId, name: "  Snacks  and  chips " }),
    );
    expect(findCategory(data, newId)).toEqual({ id: newId, name: "Snacks and chips", position: 3 });
    expect(names(data)).toEqual(["Produce", "Dairy", "Frozen", "Snacks and chips"]);
  });

  it("starts at position 0 in a household with none", () => {
    const data = expectOk(createCategory(emptyHousehold, { id: newId, name: "Produce" }));
    expect(data.categories).toEqual([{ id: newId, name: "Produce", position: 0 }]);
  });

  it("rejects a blank name and one that exists, ignoring case and spacing", () => {
    expect(expectErr(createCategory(sampleHousehold(), { id: newId, name: "  " }))).toEqual({
      kind: "emptyName",
    });
    expect(expectErr(createCategory(sampleHousehold(), { id: newId, name: " DAIRY" }))).toEqual({
      kind: "duplicateCategoryName",
      existingCategoryId: cat.dairy,
    });
  });
});

describe("renameCategory", () => {
  it("renames, keeping the position", () => {
    const data = expectOk(
      renameCategory(sampleHousehold(), { categoryId: cat.dairy, name: "Dairy & eggs" }),
    );
    expect(findCategory(data, cat.dairy)).toEqual({
      id: cat.dairy,
      name: "Dairy & eggs",
      position: 1,
    });
  });

  it("allows changing only the case of its own name", () => {
    const data = expectOk(
      renameCategory(sampleHousehold(), { categoryId: cat.dairy, name: "DAIRY" }),
    );
    expect(findCategory(data, cat.dairy)?.name).toBe("DAIRY");
  });

  it("rejects another category's name, a blank name and a missing category", () => {
    const data = sampleHousehold();
    expect(expectErr(renameCategory(data, { categoryId: cat.dairy, name: "frozen" }))).toEqual({
      kind: "duplicateCategoryName",
      existingCategoryId: cat.frozen,
    });
    expect(expectErr(renameCategory(data, { categoryId: cat.dairy, name: " " }))).toEqual({
      kind: "emptyName",
    });
    expect(expectErr(renameCategory(data, { categoryId: newId, name: "X" }))).toEqual({
      kind: "categoryNotFound",
      categoryId: newId,
    });
  });
});

describe("reorderCategories", () => {
  it("numbers the categories in the given order", () => {
    const data = expectOk(
      reorderCategories(sampleHousehold(), { categoryIds: [cat.frozen, cat.produce, cat.dairy] }),
    );
    expect(names(data)).toEqual(["Frozen", "Produce", "Dairy"]);
    expect(data.categories.map((c) => c.position).toSorted((a, b) => a - b)).toEqual([0, 1, 2]);
  });

  it("puts categories left out after the listed ones, in their old order, and skips unknown ids", () => {
    const data = expectOk(
      reorderCategories(sampleHousehold(), { categoryIds: [newId, cat.frozen, cat.frozen] }),
    );
    expect(names(data)).toEqual(["Frozen", "Produce", "Dairy"]);
  });

  it("keeps the same objects for categories that did not move", () => {
    const before = sampleHousehold();
    const after = expectOk(
      reorderCategories(before, { categoryIds: [cat.produce, cat.frozen, cat.dairy] }),
    );
    const same = (id: typeof cat.produce) => findCategory(before, id) === findCategory(after, id);
    expect([same(cat.produce), same(cat.dairy), same(cat.frozen)]).toEqual([true, false, false]);
  });

  it("changes where the list groups appear", () => {
    const data = expectOk(
      reorderCategories(sampleHousehold(), { categoryIds: [cat.dairy, cat.produce] }),
    );
    expect(groupEntries(data).map((g) => g.category?.name ?? "Other")).toEqual([
      "Dairy",
      "Produce",
      "Other",
    ]);
  });
});

describe("deleteCategory", () => {
  it("removes the category and takes it off every item, keeping the items", () => {
    const before = sampleHousehold();
    const data = expectOk(deleteCategory(before, { categoryId: cat.dairy }));
    expect(findCategory(data, cat.dairy)).toBeUndefined();
    expect(data.items).toHaveLength(before.items.length);
    expect(data.items.find((i) => i.id === item.milk)?.categoryIds).toEqual([]);
    expect(data.items.find((i) => i.id === item.salmon)?.categoryIds).toEqual([cat.frozen]);
    // Untouched items stay the same objects.
    expect(data.items.find((i) => i.id === item.bananas)).toBe(
      before.items.find((i) => i.id === item.bananas),
    );
  });

  it("moves items that had only that category to Other on the list", () => {
    const data = expectOk(deleteCategory(sampleHousehold(), { categoryId: cat.dairy }));
    const other = groupEntries(data).find((g) => g.category === null);
    expect(other?.entries.map((e) => e.item.name)).toEqual(["Eggs", "Milk", "Paper towels"]);
  });

  it("reports a missing category", () => {
    expect(expectErr(deleteCategory(sampleHousehold(), { categoryId: newId }))).toEqual({
      kind: "categoryNotFound",
      categoryId: newId,
    });
  });
});
