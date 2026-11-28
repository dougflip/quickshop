import {
  findItem,
  findItemByName,
  findMeal,
  nameKey,
  normalizeName,
  searchItems,
  type Engine,
  type ItemId,
  type Meal,
  type MealId,
  type MealIngredient,
  type ReadyState,
} from "@quickshop/core";
import { useState, type FormEvent, type KeyboardEvent } from "react";
import { useCommandFeedback } from "../hooks.ts";
import { categoryNames } from "./categories.ts";
import { Icon } from "./icons.tsx";
import { Sheet } from "./Sheet.tsx";

export type MealSheetMode =
  | { readonly kind: "new" }
  | { readonly kind: "edit"; readonly mealId: MealId };

/** Creating or editing a meal: its name, and its ingredients in order, each with a note. */
export function MealSheet({
  engine,
  state,
  mode,
  onClose,
}: {
  engine: Engine;
  state: ReadyState;
  mode: MealSheetMode;
  onClose: () => void;
}) {
  if (mode.kind === "new") {
    return <MealForm engine={engine} state={state} existing={null} onClose={onClose} />;
  }
  // Someone may delete it while the sheet is open; then there is nothing left to edit.
  const existing = findMeal(state.data, mode.mealId);
  if (existing === undefined) return null;
  return <MealForm engine={engine} state={state} existing={existing} onClose={onClose} />;
}

function MealForm({
  engine,
  state,
  existing,
  onClose,
}: {
  engine: Engine;
  state: ReadyState;
  existing: Meal | null;
  onClose: () => void;
}) {
  const [name, setName] = useState(existing?.name ?? "");
  const [ingredients, setIngredients] = useState<readonly MealIngredient[]>(
    existing?.ingredients ?? [],
  );
  const [query, setQuery] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const feedback = useCommandFeedback();
  const { data } = state;
  const title = existing === null ? "New meal" : "Edit meal";

  // Ingredients whose item was deleted meanwhile are dropped.
  const rows = ingredients.flatMap((ingredient) => {
    const item = findItem(data, ingredient.itemId);
    return item === undefined ? [] : [{ ingredient, item }];
  });
  const used = new Set(rows.map((r) => r.item.id));
  const typed = nameKey(query) !== "";
  const matches = typed ? searchItems(data, query).filter((i) => !used.has(i.id)) : [];
  const exact = typed ? findItemByName(data, query) : undefined;

  const include = (itemId: ItemId) => {
    if (!used.has(itemId)) setIngredients((list) => [...list, { itemId, note: null }]);
    setQuery("");
    feedback.clear();
  };
  const createAndInclude = () => {
    const created = engine.createItem({ name: query, categoryIds: [] });
    if (feedback.run(created) && created.ok) include(created.value);
  };
  const pick = () => {
    if (!typed) return;
    if (exact === undefined) createAndInclude();
    else include(exact.id);
  };
  const setNote = (itemId: ItemId, note: string) =>
    setIngredients((list) => list.map((i) => (i.itemId === itemId ? { ...i, note } : i)));
  const remove = (itemId: ItemId) =>
    setIngredients((list) => list.filter((i) => i.itemId !== itemId));

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (saveChanges()) onClose();
  };

  function saveChanges(): boolean {
    const kept = rows.map((r) => r.ingredient);
    if (existing === null) {
      return feedback.run(engine.createMeal({ name, ingredients: kept }));
    }
    if (
      normalizeName(name) !== existing.name &&
      !feedback.run(engine.renameMeal(existing.id, name))
    ) {
      return false;
    }
    const changed =
      kept.length !== existing.ingredients.length ||
      kept.some((i, n) => {
        const before = existing.ingredients[n];
        return before?.itemId !== i.itemId || (before.note ?? "") !== (i.note ?? "").trim();
      });
    return !changed || feedback.run(engine.setMealIngredients(existing.id, kept));
  }

  const deleteMeal = () => {
    if (existing === null) return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    if (feedback.run(engine.deleteMeal(existing.id))) onClose();
  };

  // Enter in the ingredient box picks an ingredient instead of saving the meal.
  const onIngredientKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      pick();
    } else if (event.key === "Escape" && typed) {
      event.preventDefault();
      setQuery("");
    }
  };

  return (
    <Sheet label={title} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <h2>{title}</h2>
        <label htmlFor="meal-name">Name</label>
        <input
          className="field"
          id="meal-name"
          placeholder="Tacos, chili, pancakes…"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            feedback.clear();
          }}
          autoComplete="off"
        />
        <p className="lab" id="meal-ingredients">
          Ingredients
          <small>Notes like “1 lb” stay with the meal; they don't go on the list.</small>
        </p>
        {rows.length > 0 && (
          <ul className="ings" aria-labelledby="meal-ingredients">
            {rows.map(({ ingredient, item }) => (
              <li className="ing" key={item.id}>
                <span className="nm">{item.name}</span>
                <input
                  className="field small"
                  aria-label={`Note for ${item.name}`}
                  placeholder="Note"
                  value={ingredient.note ?? ""}
                  onChange={(e) => setNote(item.id, e.target.value)}
                  autoComplete="off"
                />
                <button
                  className="icon"
                  type="button"
                  aria-label={`Remove ${item.name}`}
                  onClick={() => remove(item.id)}
                >
                  <Icon name="x" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="addbox flush">
          <input
            className="field"
            aria-label="Add an ingredient"
            placeholder="Add an ingredient"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              feedback.clear();
            }}
            onKeyDown={onIngredientKey}
            autoComplete="off"
            enterKeyHint="enter"
          />
          {typed && (
            <ul className="sugg" aria-label="Matching items">
              {matches.map((item) => (
                <li key={item.id}>
                  <button type="button" onClick={() => include(item.id)}>
                    <span>{item.name}</span>
                    <small>{categoryNames(data, item)}</small>
                  </button>
                </li>
              ))}
              {exact === undefined ? (
                <li>
                  <button type="button" onClick={createAndInclude}>
                    <span>Create “{normalizeName(query)}”</span>
                    <small>New item</small>
                  </button>
                </li>
              ) : (
                used.has(exact.id) && (
                  <li>
                    <button type="button" disabled>
                      <span>{exact.name}</span>
                      <small>Already in this meal</small>
                    </button>
                  </li>
                )
              )}
            </ul>
          )}
        </div>
        {feedback.error !== null && (
          <p className="error" role="alert">
            {feedback.error}
          </p>
        )}
        <div className="acts">
          <button className="primary" type="submit" disabled={name.trim() === ""}>
            {existing === null ? "Create meal" : "Save"}
          </button>
          {existing !== null && (
            <button className="ghost danger" type="button" onClick={deleteMeal}>
              {confirmingDelete ? `Tap again to delete ${existing.name}` : "Delete meal"}
            </button>
          )}
          <button className="ghost" type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Sheet>
  );
}
