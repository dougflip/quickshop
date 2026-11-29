import {
  normalizeName,
  type Category,
  type CategoryId,
  type Engine,
  type ReadyState,
} from "@quickshop/core";
import { useState, type FormEvent, type KeyboardEvent } from "react";
import { useCommandFeedback } from "../hooks.ts";
import { orderedCategories } from "./categories.ts";
import { plural } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Sheet } from "./Sheet.tsx";

/**
 * The household's categories in shelf order: add, rename, move up or down, delete. Each change
 * is saved as it is made, so the other phone sees it straight away.
 */
export function CategoriesSheet({
  engine,
  state,
  onClose,
}: {
  engine: Engine;
  state: ReadyState;
  onClose: () => void;
}) {
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<{ id: CategoryId; name: string } | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<CategoryId | null>(null);
  const feedback = useCommandFeedback();
  const { data, online } = state;
  const categories = orderedCategories(data);
  const itemCount = (id: CategoryId) =>
    data.items.filter((item) => item.categoryIds.includes(id)).length;

  const reset = () => {
    setConfirmingDelete(null);
    feedback.clear();
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    reset();
    if (feedback.run(engine.createCategory(newName))) setNewName("");
  };

  const move = (index: number, by: -1 | 1) => {
    reset();
    const ids = categories.map((c) => c.id);
    const [moved] = ids.splice(index, 1);
    if (moved === undefined) return;
    ids.splice(index + by, 0, moved);
    feedback.run(engine.reorderCategories(ids));
  };

  const saveRename = () => {
    if (renaming === null) return;
    const current = categories.find((c) => c.id === renaming.id);
    if (current === undefined || normalizeName(renaming.name) === current.name) {
      setRenaming(null);
      return;
    }
    if (feedback.run(engine.renameCategory(renaming.id, renaming.name))) setRenaming(null);
  };

  const onRenameKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      saveRename();
    } else if (event.key === "Escape") {
      // Leave the rename, not the whole sheet.
      event.preventDefault();
      event.stopPropagation();
      setRenaming(null);
      feedback.clear();
    }
  };

  const remove = (category: Category) => {
    feedback.clear();
    if (confirmingDelete !== category.id) {
      setConfirmingDelete(category.id);
      return;
    }
    setConfirmingDelete(null);
    feedback.run(engine.deleteCategory(category.id));
  };

  return (
    <Sheet label="Categories" onClose={onClose}>
      <div className="stack">
        <h2>Categories</h2>
        <p className="lab" id="categories-order">
          Shelf order
          <small>The list and shopping screens follow this order. Tap a name to rename it.</small>
        </p>
        {!online && <p className="hint">Editing categories needs a connection.</p>}
        {categories.length > 0 && (
          <ul className="cats" aria-labelledby="categories-order">
            {categories.map((category, index) => {
              const count = itemCount(category.id);
              const confirming = confirmingDelete === category.id;
              return (
                <li className="cat" key={category.id}>
                  {renaming?.id === category.id ? (
                    <input
                      className="field small grow"
                      aria-label={`New name for ${category.name}`}
                      value={renaming.name}
                      onChange={(e) => {
                        setRenaming({ id: category.id, name: e.target.value });
                        feedback.clear();
                      }}
                      onKeyDown={onRenameKey}
                      onBlur={saveRename}
                      autoFocus
                      autoComplete="off"
                      enterKeyHint="done"
                    />
                  ) : (
                    <button
                      className="main"
                      type="button"
                      aria-label={`Rename ${category.name}`}
                      disabled={!online}
                      onClick={() => {
                        reset();
                        setRenaming({ id: category.id, name: category.name });
                      }}
                    >
                      <span className="nm">{category.name}</span>
                      <span className="tags">
                        {confirming
                          ? count === 0
                            ? "No items use it"
                            : `${plural(count, "item")} will lose this category`
                          : plural(count, "item")}
                      </span>
                    </button>
                  )}
                  <button
                    className="icon"
                    type="button"
                    aria-label={`Move ${category.name} up`}
                    disabled={!online || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <Icon name="up" />
                  </button>
                  <button
                    className="icon"
                    type="button"
                    aria-label={`Move ${category.name} down`}
                    disabled={!online || index === categories.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <Icon name="down" />
                  </button>
                  {confirming ? (
                    <button
                      className="edit danger"
                      type="button"
                      aria-label={`Confirm deleting ${category.name}`}
                      disabled={!online}
                      onClick={() => remove(category)}
                    >
                      Delete
                    </button>
                  ) : (
                    <button
                      className="icon"
                      type="button"
                      aria-label={`Delete ${category.name}`}
                      disabled={!online}
                      onClick={() => remove(category)}
                    >
                      <Icon name="x" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <form className="bar" onSubmit={add}>
          <input
            className="field"
            aria-label="New category"
            placeholder="New category"
            value={newName}
            disabled={!online}
            onChange={(e) => {
              setNewName(e.target.value);
              reset();
            }}
            autoComplete="off"
            enterKeyHint="done"
          />
          <button className="ghost" type="submit" disabled={!online || newName.trim() === ""}>
            Add
          </button>
        </form>
        {feedback.error !== null && (
          <p className="error" role="alert">
            {feedback.error}
          </p>
        )}
        <div className="acts">
          <button className="primary" type="button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Sheet>
  );
}
