// @vitest-environment happy-dom
// 10c: the meals tab, the meal editor and the checklist.
import { sampleItemId } from "@quickshop/adapter-memory";
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { openSignedIn, otherPhone } from "./app.test-support.tsx";

afterEach(cleanup);

async function openMeals() {
  const app = await openSignedIn();
  await app.user.click(screen.getByRole("button", { name: "Meals" }));
  return app;
}

/** Each row under one checklist section: name and its second line. */
function section(name: string): string[] {
  return within(screen.getByRole("region", { name }))
    .getAllByRole("button")
    .map((row) => [...row.querySelectorAll(".nm, .sn")].map((el) => el.textContent).join(" | "));
}

describe("meals", () => {
  it("lists the meals with their first ingredients", async () => {
    await openMeals();
    expect(screen.getByRole("heading", { name: "Meals" })).toBeDefined();
    expect(screen.getByText("2 meals")).toBeDefined();
    const meals = within(screen.getByRole("list", { name: "Meals" })).getAllByRole("listitem");
    expect(meals.map((m) => m.querySelector(".nm")?.textContent)).toEqual(["Pasta night", "Tacos"]);
    expect(screen.getByText("Ground beef, Tortillas, Salsa +2")).toBeDefined();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Tick meals to shop for" }).disabled,
    ).toBe(true);
  });

  it("merges the chosen meals' ingredients, adds only the ticked ones, notes left behind", async () => {
    const { user } = await openMeals();
    await user.click(screen.getByRole("button", { name: /^Tacos/ }));
    await user.click(screen.getByRole("button", { name: /^Pasta night/ }));
    await user.click(screen.getByRole("button", { name: "Choose ingredients · 2 meals" }));

    expect(screen.getByRole("heading", { name: "What do you need?" })).toBeDefined();
    expect(screen.getByText("Tacos · Pasta night")).toBeDefined();
    expect(section("Meat & fish")).toEqual(["Ground beef | Tacos (1 lb) · Pasta night (1 lb)"]);
    expect(section("Pantry")).toEqual([
      "Olive oil | Pasta night",
      "Pasta | Pasta night",
      "Salsa | Tacos",
      "Tortillas | Tacos",
    ]);
    // Nothing starts ticked.
    expect(screen.queryAllByRole("button", { pressed: true })).toEqual([]);

    await user.click(screen.getByRole("button", { name: /^Ground beef/ }));
    await user.click(screen.getByRole("button", { name: /^Tortillas/ }));
    await user.click(screen.getByRole("button", { name: "Add 2 items to list" }));

    expect(screen.getByRole("heading", { name: "Shopping list" })).toBeDefined();
    expect(screen.getByText("Ground beef")).toBeDefined();
    expect(screen.getByText("Tortillas")).toBeDefined();
    expect(screen.queryByText("Salsa")).toBeNull();
    expect(screen.queryByText("1 lb")).toBeNull();
  });

  it("shows items already on the list but won't tick them; select all ticks the rest", async () => {
    const { user, engine } = await openMeals();
    expect(engine.addToList(sampleItemId("Salsa")).ok).toBe(true);
    await user.click(screen.getByRole("button", { name: /^Tacos/ }));
    await user.click(screen.getByRole("button", { name: "Choose ingredients · 1 meal" }));

    const salsa = screen.getByRole<HTMLButtonElement>("button", { name: /^Salsa/ });
    expect(salsa.disabled).toBe(true);
    expect(salsa.textContent).toContain("On list");
    // With one meal chosen, only its note shows.
    expect(section("Meat & fish")).toEqual(["Ground beef | 1 lb"]);

    await user.click(screen.getByRole("button", { name: "Select all" }));
    expect(screen.getByRole("button", { name: "Add 4 items to list" })).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByRole("button", { name: "Tick items to add" })).toBeDefined();

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("heading", { name: "Meals" })).toBeDefined();
    // The meal stays ticked for another look.
    expect(screen.getByRole("button", { name: "Choose ingredients · 1 meal" })).toBeDefined();
  });
});

describe("meal editor", () => {
  it("creates a meal from existing and new items, with notes", async () => {
    const { user } = await openMeals();
    await user.click(screen.getByRole("button", { name: "New meal" }));
    const sheet = screen.getByRole("dialog", { name: "New meal" });
    await user.type(within(sheet).getByLabelText("Name"), "Breakfast");

    const add = within(sheet).getByLabelText("Add an ingredient");
    await user.type(add, "egg");
    await user.click(within(sheet).getByRole("button", { name: /^Eggs/ }));
    await user.type(within(sheet).getByLabelText("Note for Eggs"), "6");
    // Enter adds an exact match, or creates the item when there isn't one.
    await user.type(add, "butter{Enter}");
    await user.type(add, "Maple syrup{Enter}");
    expect(
      within(sheet)
        .getAllByRole("listitem")
        .map((li) => li.querySelector(".nm")?.textContent),
    ).toEqual(["Eggs", "Butter", "Maple syrup"]);

    await user.click(within(sheet).getByRole("button", { name: "Remove Butter" }));
    await user.click(within(sheet).getByRole("button", { name: "Create meal" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("3 meals")).toBeDefined();
    expect(screen.getByText("Eggs, Maple syrup")).toBeDefined();

    await user.click(screen.getByRole("button", { name: /^Breakfast/ }));
    await user.click(screen.getByRole("button", { name: "Choose ingredients · 1 meal" }));
    expect(section("Dairy")).toEqual(["Eggs | On list"]);
    expect(section("Other")).toEqual(["Maple syrup | "]);
  });

  it("edits a meal's name, notes and ingredients", async () => {
    const { user } = await openMeals();
    await user.click(screen.getByRole("button", { name: "Edit Pasta night" }));
    const sheet = screen.getByRole("dialog", { name: "Edit meal" });
    const name = within(sheet).getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Bolognese");
    const note = within(sheet).getByLabelText("Note for Ground beef");
    await user.clear(note);
    await user.type(note, "2 lb");
    await user.click(within(sheet).getByRole("button", { name: "Remove Olive oil" }));
    await user.click(within(sheet).getByRole("button", { name: "Save" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: /^Bolognese/ }));
    await user.click(screen.getByRole("button", { name: "Choose ingredients · 1 meal" }));
    expect(section("Meat & fish")).toEqual(["Ground beef | 2 lb"]);
    expect(screen.queryByText("Olive oil")).toBeNull();
  });

  it("refuses a name another meal has", async () => {
    const { user } = await openMeals();
    await user.click(screen.getByRole("button", { name: "Edit Pasta night" }));
    const sheet = screen.getByRole("dialog", { name: "Edit meal" });
    const name = within(sheet).getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "TACOS");
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    expect(within(sheet).getByRole("alert").textContent).toBe(
      "A meal with that name already exists.",
    );
  });

  it("deletes a meal after a second tap, keeping its items", async () => {
    const { user } = await openMeals();
    await user.click(screen.getByRole("button", { name: "Edit Tacos" }));
    const sheet = screen.getByRole("dialog", { name: "Edit meal" });
    await user.click(within(sheet).getByRole("button", { name: "Delete meal" }));
    await user.click(within(sheet).getByRole("button", { name: "Tap again to delete Tacos" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("1 meal")).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Catalog" }));
    expect(screen.getByRole("button", { name: "Tortillas" })).toBeDefined();
  });

  it("shows a meal the other person made", async () => {
    const app = await openMeals();
    const alex = await otherPhone(app.server, "alex");
    expect(alex.createMeal({ name: "Chili" }).ok).toBe(true);
    await alex.idle();
    await app.server.settle();
    expect(await screen.findByText("Chili")).toBeDefined();
  });
});
