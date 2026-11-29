# Milestones

Each milestone is small and ends with something you can check. The core comes first and is proven to work without any UI (M1–M4). Supabase comes next (M6–M7), and the real UI is last (M8–M9).

See [planning.md](./planning.md) for decisions and [data-model.md](./data-model.md) for the schema.

M6 onwards use a hosted Supabase project, so nothing needs Docker.

## Target layout

```
packages/
  core/              plain TS: domain, ports, engine, offline queue. No React, no Supabase
  adapter-memory/    in-memory backend for tests and the harness. Several clients can share one
  adapter-supabase/  implements the ports with Supabase (database functions + Broadcast)
  scenarios/         headless end-to-end tests: real engines against the in-memory backend
  web/               React + Vite PWA. Starts as the harness (M5), becomes the real app (M8)
supabase/            migrations, access rules, complete_trip function, seed
docs/                overview, planning, data model, milestones, mockup
```

Dependency rule, checked by lint: `core` imports nothing from the other packages. Adapters import `core`. `web` imports `core`, and touches adapters only in one composition file (`web/src/main.tsx`), which picks the adapter.

---

## M0: Reset the repo and set up tooling ✅

- Delete v1 (`packages/*` and the built site in `docs/`). v1's 85 items and 17 departments are kept in [reference/v1-catalog.json](./reference/v1-catalog.json) as seed input for M6.
- Move `v2/*` into `docs/`.
- npm workspaces, TypeScript `strict` (plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), oxlint (type-aware) with `switch-exhaustiveness-check` and the import rule above, oxfmt, Vitest.
- One root `npm run check` that runs typecheck + lint + tests.
- GitHub Actions runs `check` on every push and PR.

**Done when:** a placeholder test passes and `check` is green locally and in CI.

## M1: Core domain (pure functions) ✅

- Branded ids, `EntryStatus`, `ShopState`, `ListEntry`, `Item`, `Category`, `Trip`.
- Pure functions, each taking state and returning new state or a typed error (a `Result` union, no exceptions):
  - Catalog: create/rename/delete item, set categories (keeping order), and reject duplicate names ignoring case.
  - List: add entry (the same item can't be added twice), remove, set note.
  - Grouping: entries grouped by primary category in category order, sorted by name inside each group, with "Other" last.
  - Trips: start (rejected if one is in progress), set entry status, complete (split into bought/left, keep the left ones).

**Done when:** unit tests cover every function, including the error cases.

## M2: Ports and in-memory adapter ✅

- Interfaces in `core/ports`:
  - `AuthPort`: sign in, sign out, current session.
  - `BackendPort`: list and load households, `apply(mutation)`, and `subscribe` to live changes. Every write is one `Mutation` union (`createItem | addEntry | startTrip | setEntryStatus | completeTrip | …`), the same shape the M4 offline queue stores and replays.
  - `LocalStore`, `NetworkStatus`, `Clock`, `IdGenerator`.
- Server rules every backend follows: the signed-in user is recorded as author; repeated, stale or orphaned mutations return `ignored`; real conflicts return `rejected` with the domain error.
- `adapter-memory`: one shared server that several connections can use, each with its own session and an online/offline switch. Changes are delivered asynchronously, like a real change feed.
- **Contract tests** in `@quickshop/core/contract`: one shared suite any backend must pass. M7 runs the same suite against Supabase.

**Done when:** the contract suite passes against the in-memory adapter.

## M3: Engine ✅

- `createEngine(deps)` returns the only object the UI uses: `getState()`, `subscribe()`, and commands (`addToList`, `toggleInCart`, `completeTrip`, …).
- State as a union: `starting | signedOut | loading | noHousehold | loadFailed | ready`. Signing in loads the first household.
- Commands are checked locally first: an invalid one returns a typed error and sends nothing. A valid one shows at once and is sent in order. The screen shows the server's data with this device's unconfirmed changes applied on top, so a change the server refuses simply drops out and becomes a `notice`.
- Live changes from the other person are merged in. Subscribing happens before loading, so nothing is missed in between.
- `applyMutation` moved into core so the device and every backend apply changes with the same rules.
- Scenario tests live in `packages/scenarios`, which may import both core and the in-memory adapter.

**Done when:** a headless scenario test, with two engines on one in-memory backend, has Doug add Milk and Alex's state show it, then has Alex start a trip and Doug's state show "Alex is shopping".

## M4: Offline queue ✅

- Shopping changes (`startTrip`, `setEntryStatus`, `completeTrip`) work offline. Everything else is refused with a typed `offline` error, after any local mistake is reported.
- The engine keeps a device copy (`LocalStore`): the household as last confirmed plus the queue of unsent changes. The app opens from it when offline, and the queue survives a reload.
- On reconnect the queue is sent in order, then the household reloads to pick up anything missed. A shopping change that fails mid-request (the phone thinks it is online but the server can't be reached) stays queued and is retried on the next change or reconnect. There is no retry timer yet.
- Ops set values, the newest `at` wins, and ops for rows that no longer exist are ignored, so replaying a queue is safe.
- `ready` state shows `online` and `pendingCount`, for the "Offline · 3 changes waiting to sync" banner.
- Signing out forgets the device copy, including unsent changes.

**Done when** scenario tests cover:

1. Start, check items and complete a trip fully offline, then reconnect. The server ends up correct.
2. Alex adds an item mid-trip while Doug is offline. It survives Doug's offline complete.
3. Replaying the same queue twice gives the same result.
4. Reloading the app while offline (a new engine on the same `LocalStore`) keeps the queue.

## M5: Bare-bones harness UI ✅

- `web` with React + Vite and an unstyled page: sign in, list with quick add, catalog, shop/check/complete. Plus controls that copy the mockup's panel: switch user, go offline, reset.
- Runs on the in-memory adapter. Components only read engine state and call commands. One hook (`useEngine`, built on `useSyncExternalStore`) connects them.

Run it with `npm run dev`. Two phones (Doug and Alex) sit side by side, each with Online, Server reachable and Relaunch app controls. `npm run check` now also builds the web app.

**Done when:** you can do the whole loop in the browser, including an offline trip. No component contains business logic. Anything that isn't a render or a command call is a sign logic is leaking from `core`.

## M6: Supabase schema ✅

- One hosted Supabase project (no local Supabase, no Docker), managed through the Supabase MCP. See [supabase/README.md](../supabase/README.md).
- Migration for every table in the data model, the indexes (case-insensitive unique name, one entry per item, one trip in progress per household), composite keys so rows can't cross households, `private.is_member()`, access rules on every table, grants to `authenticated` only, and the `complete_trip` function.
- Seed: the "Home" household with the v1 catalog (17 categories, 85 items). Accounts are created in the dashboard and added as members.

**Done when:** SQL checks show a member can read and write their household, a non-member can't see anything, and `complete_trip` is all-or-nothing (`supabase/tests/access.sql`, 18 checks), and both accounts see the seeded household.

## M7: Supabase adapter ✅

- `adapter-supabase` implements the ports with `supabase-js`. The app calls three database functions and never touches tables directly: `my_households`, `load_household` (one consistent snapshot) and `apply_mutation` (one request per change, atomic, serialized per household). The SQL returns core's JSON shapes, and the adapter only checks them and brands the ids (`decode.ts`).
- `apply_mutation` mirrors core's `applyMutation` rules. The contract suite is what keeps the two in step.
- Live updates use Broadcast from database triggers to a private channel per household, with a `realtime.messages` policy that only lets members join. Postgres Changes was dropped because it sends deletes to every subscriber.
- `BackendPort.subscribe` now promises that changes committed after a following `loadHousehold` are delivered. The adapter makes a load wait for a channel that is still joining, so the engine's "subscribe, then load" holds on a real network.
- `npm run test:live` runs the contract against the hosted project with throwaway accounts (service key from `.env.local`). `npm run check` stays offline.
- `npm run dev:supabase`: the harness with one phone per window on the hosted project. Online and Server reachable are simulated by the adapter.

Known gaps, for M9: the device copy is in memory (a reload loses the offline queue), and if the live channel drops and rejoins without the browser going offline, changes in between show up only on the next reload.

**Done when:** the M2 contract suite passes against the hosted project (26 of 26), and the harness, pointed at Supabase through an env flag, does a real trip between two browser windows.

## M8: Real UI (one screen per step) ✅

Built to match the mockup, still against the engine only:

- **8a** Sign in + account sheet ✅. `npm run dev` now opens the real app (in-memory sample household, prefilled as Doug); `npm run dev:supabase` the real app on the hosted project; `?harness` opens the old harness on either. The session user now carries their email. Figtree is bundled (no font CDN), and screens are tested with Testing Library on happy-dom (`src/composition/app.test.tsx`).
- **8b** List + quick add + create item + notes ✅. Quick add suggests matches (Enter adds an exact match or offers to create it), the new-item sheet picks categories in order, notes and remove on each row, the other person's additions flash briefly, a banner shows who is shopping, and a toast explains a change that didn't stick (`describeNotice` in core). Adding and editing are off while offline. Screen tests: `src/composition/list.test.tsx`.
- **8c** Catalog + item editor (categories in order) ✅. List/Catalog tabs. The catalog shows each item under every one of its categories (with "Also in …"), searches by name, and has an Add / On list pill per item. The item sheet edits name and ordered categories and deletes on a second tap (warning when the item is on the list). Screen tests: `src/composition/catalog.test.tsx`.
- **8d** Shopping + complete + summary + offline banner ✅. "Start shopping" opens the shopping screen: what's left by aisle, an "In cart" section, a progress bar, and "Complete trip" with a confirm sheet that says what stays on the list. The summary shows what was bought and what's still needed. The list's banner offers Resume (your trip) or Follow (theirs), and the shopping screen falls back to the list when the trip ends on the other phone. Works fully offline, with the bar counting changes waiting to sync. Screen tests: `src/composition/shop.test.tsx`.

**Done when:** each screen matches the mockup and works on the in-memory and Supabase adapters.

## M9: PWA and deploy (shipped, in field testing)

- Installable PWA (`vite-plugin-pwa`): manifest, icons generated from `packages/web/public/icon.svg` (`npm run icons -w @quickshop/web`), and a service worker that saves the whole app so it opens with no connection. Updates download in the background and take over on the next launch, never mid-trip.
- The device copy (household + unsent changes) lives in localStorage, so closing the app offline loses nothing.
- Opening offline keeps you signed in even after the access token expires (the adapter falls back to the saved session; at most a 3 second wait when the signal is bad).
- `BackendPort.subscribe` takes an `onReconnect`: when the live channel rejoins after a drop (a phone waking up), the engine reloads to pick up what it missed. Closes the M7 gap.
- `npm run build` is the production build: the hosted project, base path `/quickshop/`, no sample data or harness in the bundle.
- CI deploys to GitHub Pages on every push to `main` that passes `check`.

**Done when:** it's installed on both phones and you complete one real shopping trip with it.

**Status (2026-11-27):** live at https://dougflip.github.io/quickshop/ and replacing v1, which nobody uses any more. It's installed on Doug's phone and is being tested from the installed app on real trips, not from local dev servers. M9 gets its ✅ after the first real trip.

### Field testing

- Feedback from each trip turns into small fixes, each on its own branch with a PR to `main`. Merging deploys, so a fix doesn't count as tested until it's been used from the installed app.
- `main` doesn't have to be finished or fully tested before merging: the installed app is the only user.
- The installed app picks up a new version on the next launch after a deploy. On iPhone that means swiping the app away and opening it again.
- When reporting a problem, note roughly when it happened and whether there was signal.

## M10: Meals

A meal is a name and a set of catalog items ("Tacos": ground beef, tortillas, salsa, …). Choosing one or more meals shows their ingredients as a checklist, and you tick which ones go on the list. See `meals` and `meal_items` in [data-model.md](./data-model.md).

Decisions:

- Ingredients are catalog items, not copies. Typing an ingredient matches an existing item the same way quick add does, or creates a new one.
- Each ingredient can have a note ("2 lb"). It shows on the meal and the checklist but is **not** copied to the list entry, since you may already have some at home.
- **Nothing starts ticked.** A meal is a reminder of what you _might_ need. A "Select all" button covers the empty-fridge case.
- Choosing meals is one-time: nothing about the choice is saved. Entries don't record which meal they came from (additive later, see "Later, not MVP").
- Any household member can create and edit meals. Like other non-shopping changes, meal edits and adding from the checklist are refused offline.

Steps:

- **10a** Core ✅: `Meal` and `MealItem` types; pure functions to create/rename/delete a meal (duplicate names rejected ignoring case), add/remove an ingredient (an item at most once per meal), set its note; deleting an item removes it from every meal. New `Mutation` kinds, applied by `applyMutation`, with contract tests. A pure `mealChecklist(meals, list)` that merges the chosen meals' ingredients: one row per item, the meals that use it, their notes, and whether it's already on the list. Engine commands, including adding the ticked items (one `addEntry` each).
- **10b** Supabase ✅: migration for `meals` and `meal_items` (composite keys, case-insensitive unique name, access rules, grants, broadcast triggers), `load_household` returns meals, `apply_mutation` handles the new kinds. `supabase/tests/access.sql` covers the new tables, and `npm run test:live` passes.
- **10c** UI ✅ (screen tests: `src/composition/meals.test.tsx`): a Meals tab with the meal list and a meal editor (ingredients in order, a note on each, delete on a second tap). Choose meals → the checklist: grouped by category like the list, shared ingredients shown once with "Tacos · Chili", notes shown, items already on the list greyed out, nothing ticked, Select all, and "Add N to list". Screen tests.

**Done when:** you can make two meals that share an ingredient, choose both, see that ingredient once, tick a few items and find exactly those on the list, on the in-memory adapter and the installed app.

Notes from building it: creating an ingredient that isn't in the catalog makes the item with no category (it shows under "Other" until it gets one in the Catalog). After "Add N to list" the app switches to the List tab.

## M11: Editable categories

Categories were fixed in the seed. Now any household member can add, rename, reorder and delete them from the app: Catalog → **Categories**.

Decisions:

- Names are unique per household ignoring case, like items and meals.
- A new category goes after all the others. Reordering sends the whole order; any category it leaves out (one just added on the other phone, say) keeps its relative place after the listed ones.
- Deleting a category keeps its items. Each item just loses that category, and one left with none shows under "Other" on the list ("No category" in the Catalog). Delete needs a second tap, which says how many items use it.
- Changes save as they're made (no Save button), so the other phone sees them at once. Like other non-shopping changes, they're refused offline.

Steps:

- **11a** Core ✅: `createCategory`, `renameCategory`, `reorderCategories`, `deleteCategory` (pure functions in `domain/categories.ts`), four `Mutation` kinds, `categorySaved`/`categoryDeleted` changes, a `duplicateCategoryName` error, engine commands, contract tests.
- **11b** Supabase ✅: migration `20261129023519_m11_categories` (applied): case-insensitive unique name, members may write `categories`, `apply_mutation` handles the four kinds, a broadcast trigger for categories (deleted categories' items go out through the existing item triggers). `supabase/tests/access.sql` covers category writes (27 of 27 pass), and `npm run test:live` passes (42 of 42).
- **11c** UI ✅ (screen tests: `src/composition/categories.test.tsx`): a Categories sheet from the Catalog header with the categories in shelf order, item counts, rename by tapping a name, up/down to move, delete on a second tap, and a field to add one.

**Done when:** you can reorder categories on one phone and see the list regroup on the other, on the in-memory adapter and the installed app.
