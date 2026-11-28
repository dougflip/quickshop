import { describe, expect, it } from "vitest";
import { mealChecklist, type MealId } from "@quickshop/core";
import { entryFor, household, itemNames, ready, sample, sampleItemId, signIn } from "./support.ts";

describe("signing in", () => {
  it("starts signed out, rejects a wrong password, then loads the household", async () => {
    const { phone } = household();
    const doug = phone("doug");
    await doug.engine.start();
    expect(doug.engine.getState()).toEqual({ kind: "signedOut", signingIn: false, error: null });

    await doug.engine.signIn(sample.credentials.doug.email, "nope");
    expect(doug.engine.getState()).toEqual({
      kind: "signedOut",
      signingIn: false,
      error: { kind: "invalidCredentials" },
    });

    const state = await signIn(doug, "doug");
    expect(state.user.displayName).toBe("Doug");
    expect(state.household.name).toBe("Home");
    expect(state.members.map((m) => m.displayName)).toEqual(["Doug", "Alex"]);
    expect(itemNames(state.data)).toEqual(["Bananas", "Coffee", "Eggs", "Milk"]);
  });

  it("restores a saved session at launch", async () => {
    const { phone } = household();
    const doug = phone("doug");
    await signIn(doug, "doug");
    // Same device, app relaunched: the connection still holds the session.
    const relaunched = doug.relaunch().engine;
    await relaunched.start();
    expect(relaunched.getState().kind).toBe("ready");
  });

  it("signs out", async () => {
    const { phone } = household();
    const doug = phone("doug");
    await signIn(doug, "doug");
    await doug.engine.signOut();
    expect(doug.engine.getState().kind).toBe("signedOut");
    expect(doug.engine.addToList(sampleItemId("Spinach"))).toEqual({
      ok: false,
      error: { kind: "notReady" },
    });
  });
});

describe("two people, one list", () => {
  it("shows Doug's addition on his phone at once and on Alex's after it syncs", async () => {
    const { phone, sync } = household();
    const doug = phone("doug");
    const alex = phone("alex");
    await signIn(doug, "doug");
    await signIn(alex, "alex");

    const added = doug.engine.addToList(sampleItemId("Spinach"), "baby");
    expect(added.ok).toBe(true);
    expect(itemNames(ready(doug).data)).toContain("Spinach");
    expect(ready(doug).pendingCount).toBe(1);

    await sync(doug, alex);
    expect(ready(doug).pendingCount).toBe(0);
    const spinach = entryFor(ready(alex).data, "Spinach");
    expect(spinach).toMatchObject({ note: "baby", addedBy: sample.doug, status: "needed" });
  });

  it("shows who is shopping on the other phone", async () => {
    const { phone, sync } = household();
    const doug = phone("doug");
    const alex = phone("alex");
    await signIn(doug, "doug");
    await signIn(alex, "alex");

    const trip = alex.engine.startTrip();
    expect(trip.ok).toBe(true);
    await sync(doug, alex);
    expect(ready(doug).data.shop).toMatchObject({
      kind: "shopping",
      trip: { startedBy: sample.alex },
    });
    expect(doug.engine.startTrip()).toMatchObject({
      ok: false,
      error: { kind: "tripAlreadyInProgress" },
    });
  });

  it("runs a whole trip, keeping what was added mid-trip", async () => {
    const { phone, sync } = household();
    const doug = phone("doug");
    const alex = phone("alex");
    await signIn(doug, "doug");
    await signIn(alex, "alex");

    alex.engine.startTrip();
    await sync(doug, alex);
    for (const name of ["Milk", "Bananas"]) {
      expect(alex.engine.toggleInCart(entryFor(ready(alex).data, name).id)).toEqual({
        ok: true,
        value: "in_cart",
      });
    }
    doug.engine.addToList(sampleItemId("Butter"));
    await sync(doug, alex);
    expect(entryFor(ready(doug).data, "Milk").status).toBe("in_cart");

    const completed = alex.engine.completeTrip();
    if (!completed.ok) throw new Error("completeTrip failed");
    expect(completed.value.items.filter((i) => i.outcome === "bought").map((i) => i.name)).toEqual([
      "Bananas",
      "Milk",
    ]);
    expect(ready(alex).lastTrip).toEqual(completed.value);

    await sync(doug, alex);
    for (const p of [doug, alex]) {
      expect(ready(p).data.shop).toEqual({ kind: "planning" });
      expect(itemNames(ready(p).data)).toEqual(["Butter", "Coffee", "Eggs"]);
    }
    alex.engine.dismissTripSummary();
    expect(ready(alex).lastTrip).toBeNull();
  });

  it("creates a new item from quick-add and puts it on the list", async () => {
    const { phone, sync } = household();
    const doug = phone("doug");
    const alex = phone("alex");
    await signIn(doug, "doug");
    await signIn(alex, "alex");

    const produce = ready(doug).data.categories[0]?.id;
    if (produce === undefined) throw new Error("no categories");
    const result = doug.engine.addNewItemToList({ name: " Kale ", categoryIds: [produce] });
    expect(result.ok).toBe(true);
    await sync(doug, alex);
    expect(ready(alex).data.items).toContainEqual(
      expect.objectContaining({ name: "Kale", categoryIds: [produce] }),
    );
    expect(itemNames(ready(alex).data)).toContain("Kale");
  });
});

describe("refused changes", () => {
  it("refuses locally invalid changes without sending anything", async () => {
    const { phone } = household();
    const doug = phone("doug");
    await signIn(doug, "doug");

    expect(doug.engine.addToList(sampleItemId("Milk"))).toMatchObject({
      ok: false,
      error: { kind: "alreadyOnList" },
    });
    expect(doug.engine.createItem({ name: "milk", categoryIds: [] })).toMatchObject({
      ok: false,
      error: { kind: "duplicateItemName" },
    });
    expect(doug.engine.toggleInCart(entryFor(ready(doug).data, "Milk").id)).toEqual({
      ok: false,
      error: { kind: "noTripInProgress" },
    });
    expect(ready(doug).pendingCount).toBe(0);
  });

  it("undoes a change the server rejects and says why", async () => {
    const { phone, sync } = household();
    const doug = phone("doug");
    const alex = phone("alex");
    await signIn(doug, "doug");
    await signIn(alex, "alex");

    // Both add Spinach before either has heard about the other's. Alex's reaches the server first.
    alex.engine.addToList(sampleItemId("Spinach"), "from Alex");
    doug.engine.addToList(sampleItemId("Spinach"), "from Doug");
    expect(entryFor(ready(doug).data, "Spinach").note).toBe("from Doug");

    await sync(doug, alex);
    expect(entryFor(ready(doug).data, "Spinach")).toMatchObject({
      note: "from Alex",
      addedBy: sample.alex,
    });
    expect(ready(doug).notice).toMatchObject({
      kind: "rejected",
      reason: { kind: "alreadyOnList" },
    });
    doug.engine.dismissNotice();
    expect(ready(doug).notice).toBeNull();
  });

  it("undoes an edit whose request fails before the device notices it is offline", async () => {
    const { phone, sync } = household();
    const doug = phone("doug");
    await signIn(doug, "doug");

    doug.connection.setServerReachable(false);
    doug.engine.removeFromList(entryFor(ready(doug).data, "Milk").id);
    expect(itemNames(ready(doug).data)).not.toContain("Milk");

    await sync(doug);
    expect(itemNames(ready(doug).data)).toContain("Milk");
    expect(ready(doug).notice).toMatchObject({ kind: "failed", error: { kind: "unavailable" } });
  });

  it("drops a change whose item the other person deleted, without a notice", async () => {
    const { phone, sync } = household();
    const doug = phone("doug");
    const alex = phone("alex");
    await signIn(doug, "doug");
    await signIn(alex, "alex");

    alex.engine.deleteItem(sampleItemId("Spinach"));
    doug.engine.addToList(sampleItemId("Spinach"));
    await sync(doug, alex);
    expect(itemNames(ready(doug).data)).not.toContain("Spinach");
    expect(ready(doug).notice).toBeNull();
  });
});

describe("when live updates drop without going offline", () => {
  it("catches up on what was missed once they come back", async () => {
    const { phone, sync } = household();
    const doug = phone("doug");
    const alex = phone("alex");
    await signIn(doug, "doug");
    await signIn(alex, "alex");

    // Doug's phone sleeps: still online, but its live channel is gone.
    doug.connection.setLive(false);
    expect(alex.engine.addToList(sampleItemId("Apples")).ok).toBe(true);
    await sync(alex, doug);
    expect(itemNames(ready(doug).data)).not.toContain("Apples");

    // It wakes: the channel rejoins and the engine reloads.
    doug.connection.setLive(true);
    await sync(doug);
    expect(itemNames(ready(doug).data)).toContain("Apples");
  });
});

describe("meals", () => {
  it("shares a meal Doug makes with Alex, who adds some of its items to the list", async () => {
    const { phone, sync } = household();
    const doug = phone("doug");
    const alex = phone("alex");
    await signIn(doug, "doug");
    await signIn(alex, "alex");

    const created = doug.engine.createMeal({
      name: "Breakfast",
      ingredients: [
        { itemId: sampleItemId("Eggs"), note: "6" },
        { itemId: sampleItemId("Sourdough bread"), note: null },
      ],
    });
    if (!created.ok) throw new Error("createMeal failed");
    const breakfast: MealId = created.value;
    expect(
      doug.engine.setMealIngredients(breakfast, [
        { itemId: sampleItemId("Eggs"), note: "6" },
        { itemId: sampleItemId("Sourdough bread"), note: null },
        { itemId: sampleItemId("Butter"), note: null },
      ]).ok,
    ).toBe(true);
    await sync(doug, alex);

    const data = ready(alex).data;
    const tacos = data.meals.find((m) => m.name === "Tacos")?.id;
    if (tacos === undefined) throw new Error("no Tacos");
    const rows = mealChecklist(data, [breakfast, tacos]).flatMap((g) => g.rows);
    expect(rows.find((r) => r.item.name === "Eggs")).toMatchObject({
      uses: [{ meal: { name: "Breakfast" }, note: "6" }],
      entry: { itemId: sampleItemId("Eggs") },
    });

    // Eggs is already on the list, so it is skipped rather than refused.
    const added = alex.engine.addItemsToList([
      sampleItemId("Butter"),
      sampleItemId("Eggs"),
      sampleItemId("Salsa"),
    ]);
    expect(added.ok && added.value.length).toBe(2);
    await sync(doug, alex);
    expect(itemNames(ready(doug).data)).toEqual([
      "Bananas",
      "Butter",
      "Coffee",
      "Eggs",
      "Milk",
      "Salsa",
    ]);
    // The meal's note stays on the meal.
    expect(entryFor(ready(doug).data, "Butter").note).toBeNull();
  });

  it("removes a deleted item from meals on both phones", async () => {
    const { phone, sync } = household();
    const doug = phone("doug");
    const alex = phone("alex");
    await signIn(doug, "doug");
    await signIn(alex, "alex");

    expect(doug.engine.deleteItem(sampleItemId("Ground beef")).ok).toBe(true);
    await sync(doug, alex);
    const tacos = ready(alex).data.meals.find((m) => m.name === "Tacos");
    expect(tacos?.ingredients.map((i) => i.itemId)).not.toContain(sampleItemId("Ground beef"));
    expect(tacos?.ingredients).toHaveLength(4);
  });

  it("renames and deletes a meal", async () => {
    const { phone, sync } = household();
    const doug = phone("doug");
    const alex = phone("alex");
    await signIn(doug, "doug");
    await signIn(alex, "alex");
    const tacos = ready(doug).data.meals.find((m) => m.name === "Tacos")?.id;
    if (tacos === undefined) throw new Error("no Tacos");

    expect(doug.engine.renameMeal(tacos, "pasta NIGHT")).toEqual({
      ok: false,
      error: { kind: "duplicateMealName", existingMealId: expect.any(String) },
    });
    expect(doug.engine.renameMeal(tacos, "Taco Tuesday").ok).toBe(true);
    await sync(doug, alex);
    expect(
      ready(alex)
        .data.meals.map((m) => m.name)
        .toSorted(),
    ).toEqual(["Pasta night", "Taco Tuesday"]);

    expect(alex.engine.deleteMeal(tacos).ok).toBe(true);
    await sync(doug, alex);
    expect(ready(doug).data.meals.map((m) => m.name)).toEqual(["Pasta night"]);
  });
});
