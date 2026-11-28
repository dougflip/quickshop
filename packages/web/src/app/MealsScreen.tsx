import {
  findItem,
  sortedMeals,
  type Engine,
  type Meal,
  type MealId,
  type ReadyState,
} from "@quickshop/core";
import { useState } from "react";
import { plural } from "./format.ts";
import { Icon } from "./icons.tsx";
import { MealChecklist } from "./MealChecklist.tsx";
import { MealSheet, type MealSheetMode } from "./MealSheet.tsx";

/**
 * The household's meals. Tick one or more and choose ingredients: a checklist of everything they
 * use, from which the person picks what goes on the list. Tap Edit to change a meal.
 */
export function MealsScreen({
  engine,
  state,
  onAdded,
}: {
  engine: Engine;
  state: ReadyState;
  /** Called after items from the checklist went on the list. */
  onAdded: () => void;
}) {
  const [chosen, setChosen] = useState<readonly MealId[]>([]);
  const [choosing, setChoosing] = useState(false);
  const [sheet, setSheet] = useState<MealSheetMode | null>(null);
  const { data, online } = state;
  const meals = sortedMeals(data);
  // Meals deleted on the other phone drop out of the choice.
  const picked = chosen.filter((id) => meals.some((m) => m.id === id));

  const toggle = (mealId: MealId) =>
    setChosen((ids) =>
      ids.includes(mealId) ? ids.filter((id) => id !== mealId) : [...ids, mealId],
    );

  if (choosing && picked.length > 0) {
    return (
      <MealChecklist
        engine={engine}
        state={state}
        mealIds={picked}
        onBack={() => setChoosing(false)}
        onAdded={() => {
          setChoosing(false);
          setChosen([]);
          onAdded();
        }}
      />
    );
  }

  return (
    <>
      <header className="top">
        <div>
          <p className="sub">{plural(meals.length, "meal")}</p>
          <h1>Meals</h1>
        </div>
        <button className="ghost" disabled={!online} onClick={() => setSheet({ kind: "new" })}>
          New meal
        </button>
      </header>
      {!online && <p className="hint inset">Adding and editing need a connection.</p>}
      <div className="scroll">
        {meals.length === 0 ? (
          <div className="empty">
            <b>No meals yet</b>Group the items you buy for a dish, then add them all in one go.
          </div>
        ) : (
          <ul aria-label="Meals">
            {meals.map((meal) => {
              const on = picked.includes(meal.id);
              return (
                <li className="mealrow" key={meal.id}>
                  <button className="shoprow" aria-pressed={on} onClick={() => toggle(meal.id)}>
                    <span className="ck">{on && <Icon name="check" weight={3} />}</span>
                    <span className="main">
                      <span className="nm">{meal.name}</span>
                      <span className="sn">{summary(state, meal)}</span>
                    </span>
                  </button>
                  <button
                    className="edit"
                    aria-label={`Edit ${meal.name}`}
                    disabled={!online}
                    onClick={() => setSheet({ kind: "edit", mealId: meal.id })}
                  >
                    Edit
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {meals.length > 0 && (
        <div className="dock">
          <button
            className="primary"
            disabled={picked.length === 0}
            onClick={() => setChoosing(true)}
          >
            {picked.length === 0
              ? "Tick meals to shop for"
              : `Choose ingredients · ${plural(picked.length, "meal")}`}
          </button>
        </div>
      )}
      {sheet !== null && (
        <MealSheet engine={engine} state={state} mode={sheet} onClose={() => setSheet(null)} />
      )}
    </>
  );
}

/** "Ground beef, Tortillas, Salsa +2", or a nudge when the meal has no ingredients yet. */
function summary(state: ReadyState, meal: Meal): string {
  const names = meal.ingredients.flatMap((i) => findItem(state.data, i.itemId)?.name ?? []);
  if (names.length === 0) return "No ingredients yet";
  const shown = names.slice(0, 3).join(", ");
  return names.length > 3 ? `${shown} +${String(names.length - 3)}` : shown;
}
