import { describe, expect, it } from "vitest";
import {
  entry,
  expectErr,
  expectOk,
  item,
  meal,
  sampleHousehold,
} from "./fixtures.test-support.ts";
import { asItemId, asMealId } from "./ids.ts";
import {
  createMeal,
  deleteMeal,
  findMeal,
  findMealByName,
  mealChecklist,
  renameMeal,
  setMealIngredients,
  sortedMeals,
} from "./meals.ts";

const newId = asMealId("new");
const missingItem = asItemId("missing");

describe("createMeal", () => {
  it("adds a normalized meal with its ingredients in order, cleaning notes", () => {
    const data = expectOk(
      createMeal(sampleHousehold(), {
        id: newId,
        name: "  Breakfast   for dinner ",
        ingredients: [
          { itemId: item.eggs, note: " a dozen " },
          { itemId: item.milk, note: "   " },
        ],
      }),
    );
    expect(findMeal(data, newId)).toEqual({
      id: newId,
      name: "Breakfast for dinner",
      ingredients: [
        { itemId: item.eggs, note: "a dozen" },
        { itemId: item.milk, note: null },
      ],
    });
  });

  it("allows a meal with no ingredients", () => {
    const data = expectOk(
      createMeal(sampleHousehold(), { id: newId, name: "Soup", ingredients: [] }),
    );
    expect(findMeal(data, newId)?.ingredients).toEqual([]);
  });

  it("rejects a blank name", () => {
    expect(
      expectErr(createMeal(sampleHousehold(), { id: newId, name: " ", ingredients: [] })),
    ).toEqual({ kind: "emptyName" });
  });

  it("rejects a name that already exists, ignoring case and spacing", () => {
    expect(
      expectErr(
        createMeal(sampleHousehold(), { id: newId, name: "salmon   DINNER", ingredients: [] }),
      ),
    ).toEqual({ kind: "duplicateMealName", existingMealId: meal.salmonDinner });
  });

  it("allows a meal named like an item", () => {
    expect(createMeal(sampleHousehold(), { id: newId, name: "Salmon", ingredients: [] }).ok).toBe(
      true,
    );
  });

  it("rejects an unknown item", () => {
    expect(
      expectErr(
        createMeal(sampleHousehold(), {
          id: newId,
          name: "Mystery",
          ingredients: [{ itemId: missingItem, note: null }],
        }),
      ),
    ).toEqual({ kind: "itemNotFound", itemId: missingItem });
  });
});

describe("renameMeal", () => {
  it("renames, allowing a change of case to its own name", () => {
    const data = expectOk(
      renameMeal(sampleHousehold(), { mealId: meal.smoothie, name: "SMOOTHIE" }),
    );
    expect(findMeal(data, meal.smoothie)?.name).toBe("SMOOTHIE");
  });

  it("rejects another meal's name and an unknown meal", () => {
    expect(
      expectErr(renameMeal(sampleHousehold(), { mealId: meal.smoothie, name: "salmon dinner" })),
    ).toEqual({ kind: "duplicateMealName", existingMealId: meal.salmonDinner });
    expect(expectErr(renameMeal(sampleHousehold(), { mealId: newId, name: "X" }))).toEqual({
      kind: "mealNotFound",
      mealId: newId,
    });
  });
});

describe("setMealIngredients", () => {
  it("replaces the ingredients, keeping the first of a repeated item", () => {
    const data = expectOk(
      setMealIngredients(sampleHousehold(), {
        mealId: meal.smoothie,
        ingredients: [
          { itemId: item.milk, note: "1 cup" },
          { itemId: item.bananas, note: null },
          { itemId: item.milk, note: "2 cups" },
        ],
      }),
    );
    expect(findMeal(data, meal.smoothie)?.ingredients).toEqual([
      { itemId: item.milk, note: "1 cup" },
      { itemId: item.bananas, note: null },
    ]);
  });

  it("rejects an unknown meal or item", () => {
    expect(
      expectErr(setMealIngredients(sampleHousehold(), { mealId: newId, ingredients: [] })),
    ).toEqual({ kind: "mealNotFound", mealId: newId });
    expect(
      expectErr(
        setMealIngredients(sampleHousehold(), {
          mealId: meal.smoothie,
          ingredients: [{ itemId: missingItem, note: null }],
        }),
      ),
    ).toEqual({ kind: "itemNotFound", itemId: missingItem });
  });
});

describe("deleteMeal", () => {
  it("removes the meal and leaves its items in the catalog", () => {
    const before = sampleHousehold();
    const data = expectOk(deleteMeal(before, { mealId: meal.smoothie }));
    expect(findMeal(data, meal.smoothie)).toBeUndefined();
    expect(data.items).toBe(before.items);
  });

  it("rejects an unknown meal", () => {
    expect(expectErr(deleteMeal(sampleHousehold(), { mealId: newId }))).toEqual({
      kind: "mealNotFound",
      mealId: newId,
    });
  });
});

describe("finding meals", () => {
  it("finds by name ignoring case, and sorts alphabetically", () => {
    const data = sampleHousehold();
    expect(findMealByName(data, " smoothie ")?.id).toBe(meal.smoothie);
    expect(sortedMeals(data).map((m) => m.name)).toEqual(["Salmon dinner", "Smoothie"]);
  });
});

const summary = (mealIds: Parameters<typeof mealChecklist>[1]) =>
  mealChecklist(sampleHousehold(), mealIds).map((group) => [
    group.category?.name ?? "Other",
    group.rows.map((row) => [
      row.item.name,
      row.uses.map((use) => `${use.meal.name}${use.note === null ? "" : ` (${use.note})`}`),
      row.entry?.id ?? null,
    ]),
  ]);

describe("mealChecklist", () => {
  it("lists each item once, with every chosen meal that uses it, grouped like the list", () => {
    expect(summary([meal.smoothie, meal.salmonDinner])).toEqual([
      [
        "Produce",
        [
          ["Bananas", ["Smoothie (2)"], entry.bananas],
          ["Spinach", ["Smoothie", "Salmon dinner (1 bag)"], null],
        ],
      ],
      ["Dairy", [["Milk", ["Smoothie"], entry.milk]]],
      ["Frozen", [["Salmon", ["Salmon dinner (1 lb)"], null]]],
    ]);
  });

  it("orders the meals that use an item as they were chosen", () => {
    const spinach = mealChecklist(sampleHousehold(), [meal.salmonDinner, meal.smoothie])
      .flatMap((g) => g.rows)
      .find((row) => row.item.id === item.spinach);
    expect(spinach?.uses.map((u) => u.meal.name)).toEqual(["Salmon dinner", "Smoothie"]);
  });

  it("skips meals that no longer exist, and a meal chosen twice counts once", () => {
    expect(summary([newId, meal.salmonDinner, meal.salmonDinner])).toEqual([
      ["Produce", [["Spinach", ["Salmon dinner (1 bag)"], null]]],
      ["Frozen", [["Salmon", ["Salmon dinner (1 lb)"], null]]],
    ]);
  });

  it("is empty when nothing is chosen", () => {
    expect(mealChecklist(sampleHousehold(), [])).toEqual([]);
  });

  it("puts an item with no category under Other", () => {
    const data = expectOk(
      setMealIngredients(sampleHousehold(), {
        mealId: meal.smoothie,
        ingredients: [{ itemId: item.paperTowels, note: null }],
      }),
    );
    expect(mealChecklist(data, [meal.smoothie]).map((g) => g.category?.id ?? null)).toEqual([null]);
  });
});
