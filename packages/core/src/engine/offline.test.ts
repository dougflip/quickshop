import { describe, expect, it } from "vitest";
import { asHouseholdId, asUserId } from "../domain/ids.ts";
import { sampleHousehold } from "../domain/fixtures.test-support.ts";
import type { LocalStore } from "../ports/device.ts";
import { readSaved, writeSaved, type SavedHousehold } from "./offline.ts";

function memoryStore(): LocalStore {
  const values = new Map<string, string>();
  return {
    get: (key) => Promise.resolve(values.get(key) ?? null),
    set: (key, value) => Promise.resolve(void values.set(key, value)),
    remove: (key) => Promise.resolve(void values.delete(key)),
  };
}

const user = asUserId("doug");
const saved: SavedHousehold = {
  version: 1,
  household: { id: asHouseholdId("home"), name: "Home" },
  members: [],
  confirmed: sampleHousehold(),
  pending: [],
};

describe("the device copy", () => {
  it("reads back what was written", async () => {
    const store = memoryStore();
    await writeSaved(store, user, saved);
    expect(await readSaved(store, user)).toEqual(saved);
  });

  it("gives a copy saved before meals existed no meals, keeping its queue", async () => {
    const store = memoryStore();
    const { meals: _, ...withoutMeals } = saved.confirmed;
    const pending = [{ kind: "startTrip", trip: { id: "t", startedBy: "doug", startedAt: 1 } }];
    await store.set(
      "quickshop/v1/household/doug",
      JSON.stringify({ ...saved, confirmed: withoutMeals, pending }),
    );
    const read = await readSaved(store, user);
    expect(read?.confirmed.meals).toEqual([]);
    expect(read?.pending).toEqual(pending);
  });
});
