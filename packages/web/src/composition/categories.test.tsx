// @vitest-environment happy-dom
// M11: editing categories from the catalog.
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { openSignedIn } from "./app.test-support.tsx";

afterEach(cleanup);

async function openCategories() {
  const app = await openSignedIn();
  await app.user.click(screen.getByRole("button", { name: "Catalog" }));
  await app.user.click(screen.getByRole("button", { name: "Categories" }));
  return { ...app, sheet: screen.getByRole("dialog", { name: "Categories" }) };
}

/** Category names in the sheet, in order. */
function names(sheet: HTMLElement): string[] {
  return within(sheet)
    .getAllByRole("listitem")
    .map((row) => row.querySelector(".nm")?.textContent ?? "");
}

/** Group headings on the list screen, in order, without their counts. */
function listGroups(): string[] {
  return screen
    .getAllByRole("heading", { level: 3 })
    .map((heading) => heading.firstChild?.textContent ?? "");
}

describe("categories sheet", () => {
  it("shows the categories in shelf order with how many items use each", async () => {
    const { sheet } = await openCategories();
    expect(names(sheet)).toEqual([
      "Produce",
      "Bakery",
      "Dairy",
      "Meat & fish",
      "Pantry",
      "Frozen",
      "Household",
    ]);
    expect(within(sheet).getByRole("button", { name: "Rename Bakery" }).textContent).toBe(
      "Bakery2 items",
    );
    expect(
      within(sheet).getByRole("button", { name: "Move Produce up" }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("adds a category at the end, and refuses a name that exists", async () => {
    const { user, sheet } = await openCategories();
    const field = within(sheet).getByLabelText("New category");
    await user.type(field, "Snacks{Enter}");
    expect(names(sheet).at(-1)).toBe("Snacks");
    expect(field).toHaveProperty("value", "");

    await user.type(field, " dairy ");
    await user.click(within(sheet).getByRole("button", { name: "Add" }));
    expect(within(sheet).getByRole("alert").textContent).toBe(
      "A category with that name already exists.",
    );

    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    await user.click(screen.getByRole("button", { name: "New item" }));
    const itemSheet = screen.getByRole("dialog", { name: "New item" });
    expect(within(itemSheet).getByRole("button", { name: "Snacks" })).toBeDefined();
  });

  it("renames a category, and the catalog follows", async () => {
    const { user, sheet } = await openCategories();
    await user.click(within(sheet).getByRole("button", { name: "Rename Dairy" }));
    const field = within(sheet).getByLabelText("New name for Dairy");
    await user.clear(field);
    await user.type(field, "Dairy & eggs{Enter}");
    expect(names(sheet)).toContain("Dairy & eggs");

    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    expect(screen.getByRole("region", { name: "Dairy & eggs" })).toBeDefined();
  });

  it("moves a category, which reorders the list", async () => {
    const { user, sheet } = await openCategories();
    await user.click(within(sheet).getByRole("button", { name: "Move Dairy up" }));
    await user.click(within(sheet).getByRole("button", { name: "Move Dairy up" }));
    expect(names(sheet).slice(0, 3)).toEqual(["Dairy", "Produce", "Bakery"]);

    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    await user.click(screen.getByRole("button", { name: "List" }));
    const groups = listGroups();
    expect(groups.indexOf("Dairy")).toBeLessThan(groups.indexOf("Produce"));
  });

  it("deletes a category after a second tap, keeping its items", async () => {
    const { user, sheet } = await openCategories();
    await user.click(within(sheet).getByRole("button", { name: "Delete Bakery" }));
    expect(within(sheet).getByText("2 items will lose this category")).toBeDefined();
    await user.click(within(sheet).getByRole("button", { name: "Confirm deleting Bakery" }));
    expect(names(sheet)).not.toContain("Bakery");

    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("region", { name: "Bakery" })).toBeNull();
    expect(
      within(screen.getByRole("region", { name: "No category" }))
        .getAllByRole("listitem")
        .map((row) => row.querySelector(".nm")?.textContent),
    ).toEqual(["Bagels", "Sourdough bread"]);
  });
});
