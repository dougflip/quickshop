import { describe, expect, it } from "vitest";
import {
  alex,
  at,
  cat,
  doug,
  entry,
  expectErr,
  expectOk,
  item,
  meal,
  sampleHousehold,
  shoppingHousehold,
  trip1,
} from "./fixtures.test-support.ts";
import { asCategoryId, asEntryId, asItemId, asMealId } from "./ids.ts";
import { applyChange, applyMutation, changesBetween, type Change } from "./mutation.ts";

describe("applyMutation", () => {
  it("records the actor as who added an entry, whatever the mutation says", () => {
    const { data, outcome } = expectOk(
      applyMutation(
        sampleHousehold(),
        {
          kind: "addEntry",
          entry: {
            id: asEntryId("e-new"),
            itemId: item.spinach,
            note: null,
            status: "in_cart",
            addedBy: doug,
            updatedAt: at(5),
          },
        },
        alex,
      ),
    );
    expect(outcome).toBe("applied");
    expect(data.entries.find((e) => e.id === asEntryId("e-new"))).toMatchObject({
      addedBy: alex,
      status: "needed",
    });
  });

  it("ignores a missing target instead of failing", () => {
    const result = applyMutation(
      sampleHousehold(),
      { kind: "removeEntry", entryId: asEntryId("gone") },
      doug,
    );
    expect(expectOk(result).outcome).toBe("ignored");
  });

  it("returns conflicts as errors", () => {
    const result = applyMutation(
      sampleHousehold(),
      { kind: "createItem", item: { id: asItemId("x"), name: "milk", categoryIds: [] } },
      doug,
    );
    expect(expectErr(result).kind).toBe("duplicateItemName");
  });

  it("ignores a replayed start for a trip that already finished", () => {
    const result = applyMutation(
      sampleHousehold(),
      { kind: "startTrip", trip: { id: trip1, startedBy: doug, startedAt: at(1) } },
      doug,
      new Set([trip1]),
    );
    expect(expectOk(result).outcome).toBe("ignored");
  });

  it("completes a trip, resetting cart entries that were not listed as bought", () => {
    const data = shoppingHousehold();
    const checked = expectOk(
      applyMutation(
        data,
        { kind: "setEntryStatus", entryId: entry.eggs, status: "in_cart", at: at(5) },
        doug,
      ),
    ).data;
    const { data: after } = expectOk(
      applyMutation(
        checked,
        {
          kind: "completeTrip",
          tripId: trip1,
          completedAt: at(9),
          boughtEntryIds: [entry.milk],
          items: [],
        },
        doug,
      ),
    );
    expect(after.shop).toEqual({ kind: "planning" });
    expect(after.entries.map((e) => [e.id, e.status])).toEqual([
      [entry.paperTowels, "needed"],
      [entry.bananas, "needed"],
      [entry.eggs, "needed"],
    ]);
  });
});

describe("applyMutation for meals", () => {
  it("creates a meal once; replaying it is ignored", () => {
    const created = { id: asMealId("tacos"), name: "Tacos", ingredients: [] };
    const first = expectOk(
      applyMutation(sampleHousehold(), { kind: "createMeal", meal: created }, doug),
    );
    expect(first.outcome).toBe("applied");
    const again = expectOk(applyMutation(first.data, { kind: "createMeal", meal: created }, doug));
    expect(again.outcome).toBe("ignored");
  });

  it("ignores changes to a meal that no longer exists", () => {
    const gone = asMealId("gone");
    for (const mutation of [
      { kind: "renameMeal", mealId: gone, name: "X" },
      { kind: "setMealIngredients", mealId: gone, ingredients: [] },
      { kind: "deleteMeal", mealId: gone },
    ] as const) {
      expect(expectOk(applyMutation(sampleHousehold(), mutation, doug)).outcome).toBe("ignored");
    }
  });

  it("ignores ingredients that include an item that no longer exists", () => {
    const result = applyMutation(
      sampleHousehold(),
      {
        kind: "setMealIngredients",
        mealId: meal.smoothie,
        ingredients: [{ itemId: asItemId("gone"), note: null }],
      },
      doug,
    );
    expect(expectOk(result).outcome).toBe("ignored");
  });

  it("returns a duplicate meal name as an error", () => {
    const result = applyMutation(
      sampleHousehold(),
      { kind: "renameMeal", mealId: meal.smoothie, name: "Salmon Dinner" },
      doug,
    );
    expect(expectErr(result).kind).toBe("duplicateMealName");
  });
});

describe("applyMutation for categories", () => {
  it("creates a category once, after the others; replaying it is ignored", () => {
    const mutation = {
      kind: "createCategory",
      categoryId: asCategoryId("snacks"),
      name: "Snacks",
    } as const;
    const first = expectOk(applyMutation(sampleHousehold(), mutation, doug));
    expect(first.outcome).toBe("applied");
    expect(first.data.categories.at(-1)).toEqual({
      id: mutation.categoryId,
      name: "Snacks",
      position: 3,
    });
    expect(expectOk(applyMutation(first.data, mutation, doug)).outcome).toBe("ignored");
  });

  it("ignores renaming or deleting a category that no longer exists", () => {
    const gone = asCategoryId("gone");
    for (const mutation of [
      { kind: "renameCategory", categoryId: gone, name: "X" },
      { kind: "deleteCategory", categoryId: gone },
    ] as const) {
      expect(expectOk(applyMutation(sampleHousehold(), mutation, doug)).outcome).toBe("ignored");
    }
  });

  it("ignores an order that is already in place", () => {
    const result = applyMutation(
      sampleHousehold(),
      { kind: "reorderCategories", categoryIds: [cat.produce, cat.dairy, cat.frozen] },
      doug,
    );
    expect(expectOk(result).outcome).toBe("ignored");
  });

  it("returns a duplicate category name as an error", () => {
    const result = applyMutation(
      sampleHousehold(),
      { kind: "renameCategory", categoryId: cat.dairy, name: "produce" },
      doug,
    );
    expect(expectErr(result).kind).toBe("duplicateCategoryName");
  });
});

describe("changesBetween and applyChange", () => {
  it("replaying the changes between two versions turns the first into the second", () => {
    const before = shoppingHousehold();
    let after = expectOk(
      applyMutation(before, { kind: "removeEntry", entryId: entry.milk }, doug),
    ).data;
    after = expectOk(
      applyMutation(after, { kind: "deleteItem", itemId: item.iceCream }, doug),
    ).data;
    after = expectOk(
      applyMutation(
        after,
        { kind: "setNote", entryId: entry.eggs, note: "a dozen", at: at(3) },
        doug,
      ),
    ).data;
    after = expectOk(
      applyMutation(after, { kind: "deleteMeal", mealId: meal.smoothie }, doug),
    ).data;
    after = expectOk(applyMutation(after, { kind: "deleteItem", itemId: item.salmon }, doug)).data;

    const changes = changesBetween(before, after);
    expect(changes.map((c) => c.kind).toSorted()).toEqual([
      "entryDeleted",
      "entrySaved",
      "itemDeleted",
      "itemDeleted",
      "mealDeleted",
      "mealSaved",
    ]);
    expect(changes.reduce(applyChange, before)).toEqual(after);
  });

  it("reports category changes, and the items a deleted category was taken off", () => {
    const before = sampleHousehold();
    let after = expectOk(
      applyMutation(before, { kind: "deleteCategory", categoryId: cat.dairy }, doug),
    ).data;
    after = expectOk(
      applyMutation(
        after,
        { kind: "renameCategory", categoryId: cat.frozen, name: "Freezer" },
        doug,
      ),
    ).data;
    after = expectOk(
      applyMutation(after, { kind: "reorderCategories", categoryIds: [cat.frozen] }, doug),
    ).data;
    const changes = changesBetween(before, after);
    expect(changes.map((c) => c.kind).toSorted()).toEqual([
      "categoryDeleted",
      "categorySaved",
      "categorySaved",
      "itemSaved",
      "itemSaved",
      "itemSaved",
    ]);
    expect(changes.reduce(applyChange, before)).toEqual(after);
  });

  it("takes a deleted category off items even before their own changes arrive", () => {
    const data = applyChange(sampleHousehold(), { kind: "categoryDeleted", categoryId: cat.dairy });
    expect(data.items.some((i) => i.categoryIds.includes(cat.dairy))).toBe(false);
  });

  it("is harmless to apply twice", () => {
    const change: Change = { kind: "entryDeleted", entryId: entry.milk };
    const once = applyChange(sampleHousehold(), change);
    expect(applyChange(once, change)).toEqual(once);
  });

  it("adds a saved row it has not seen and replaces one it has", () => {
    const data = sampleHousehold();
    const kale = { id: asItemId("kale"), name: "Kale", categoryIds: [] };
    const added = applyChange(data, { kind: "itemSaved", item: kale });
    expect(added.items).toHaveLength(data.items.length + 1);
    const renamed = applyChange(added, {
      kind: "itemSaved",
      item: { ...kale, name: "Curly kale" },
    });
    expect(renamed.items.filter((i) => i.id === kale.id)).toEqual([
      { ...kale, name: "Curly kale" },
    ]);
  });
});
