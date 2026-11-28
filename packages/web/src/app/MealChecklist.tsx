import {
  findMeal,
  mealChecklist,
  type Engine,
  type ItemId,
  type MealId,
  type MealUse,
  type ReadyState,
} from "@quickshop/core";
import { useState } from "react";
import { useCommandFeedback } from "../hooks.ts";
import { plural } from "./format.ts";
import { Icon } from "./icons.tsx";

/**
 * Everything the chosen meals use, once each, grouped like the list. Nothing starts ticked: the
 * person ticks what they actually need. Items already on the list are shown but can't be ticked.
 * Meal notes ("1 lb") are shown here to help decide, and are not copied to the list.
 */
export function MealChecklist({
  engine,
  state,
  mealIds,
  onBack,
  onAdded,
}: {
  engine: Engine;
  state: ReadyState;
  mealIds: readonly MealId[];
  onBack: () => void;
  onAdded: () => void;
}) {
  const [ticked, setTicked] = useState<ReadonlySet<ItemId>>(new Set());
  const feedback = useCommandFeedback();
  const { data, online } = state;
  const groups = mealChecklist(data, mealIds);
  const available = groups.flatMap((g) => g.rows).filter((row) => row.entry === null);
  // An item that went on the list (or was deleted) since it was ticked no longer counts.
  const toAdd = available.filter((row) => ticked.has(row.item.id)).map((row) => row.item.id);
  const allTicked = available.length > 0 && toAdd.length === available.length;
  const names = mealIds.flatMap((id) => findMeal(data, id)?.name ?? []);

  const toggle = (itemId: ItemId) => {
    feedback.clear();
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  };

  return (
    <>
      <header className="top">
        <div>
          <p className="sub">{names.join(" · ")}</p>
          <h1>What do you need?</h1>
        </div>
        <button className="ghost" onClick={onBack}>
          Back
        </button>
      </header>
      <div className="inset bar">
        <span className="hint">Tick what you're out of.</span>
        {available.length > 0 && (
          <button
            className="link"
            onClick={() =>
              setTicked(allTicked ? new Set() : new Set(available.map((row) => row.item.id)))
            }
          >
            {allTicked ? "Clear" : "Select all"}
          </button>
        )}
      </div>
      {feedback.error !== null && (
        <p className="hint error inset" role="alert">
          {feedback.error}
        </p>
      )}
      {!online && <p className="hint inset">Adding to the list needs a connection.</p>}
      <div className="scroll">
        {groups.length === 0 ? (
          <div className="empty">
            <b>No ingredients</b>Add some to these meals first.
          </div>
        ) : (
          groups.map((group) => (
            <section
              className="grp"
              key={group.category?.id ?? "other"}
              aria-label={group.category?.name ?? "Other"}
            >
              <h3>
                {group.category?.name ?? "Other"}
                <span>{group.rows.length}</span>
              </h3>
              <ul>
                {group.rows.map(({ item, uses, entry }) => {
                  const onList = entry !== null;
                  const on = !onList && ticked.has(item.id);
                  return (
                    <li key={item.id}>
                      <button
                        className="shoprow"
                        aria-pressed={on}
                        disabled={onList}
                        onClick={() => toggle(item.id)}
                      >
                        <span className="ck">{on && <Icon name="check" weight={3} />}</span>
                        <span className="main">
                          <span className="nm">{item.name}</span>
                          <span className="sn">
                            {onList ? "On list" : describeUses(uses, mealIds.length)}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
      </div>
      <div className="dock">
        <button
          className="primary"
          disabled={toAdd.length === 0}
          onClick={() => {
            if (feedback.run(engine.addItemsToList(toAdd))) onAdded();
          }}
        >
          {toAdd.length === 0 ? "Tick items to add" : `Add ${plural(toAdd.length, "item")} to list`}
        </button>
      </div>
    </>
  );
}

/**
 * "Tacos (1 lb) · Pasta night". With one meal chosen, only its note is worth showing.
 */
function describeUses(uses: readonly MealUse[], mealCount: number): string {
  if (mealCount === 1) return uses[0]?.note ?? "";
  return uses
    .map((use) => (use.note === null ? use.meal.name : `${use.meal.name} (${use.note})`))
    .join(" · ");
}
