-- M10: meals. A meal is a name and an ordered set of the household's items, each with an optional
-- note ("2 lb"). It reaches the app as one core `Meal`, the way an item and its categories do.
-- See docs/data-model.md.

-- ---------------------------------------------------------------------------------------------
-- Tables

create table public.meals (
  id uuid primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  name text not null check (name = btrim(name) and name <> ''),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, household_id)
);
-- "Tacos" and "tacos" cannot both exist in one household.
create unique index meals_household_name_idx on public.meals (household_id, lower(name));

create table public.meal_items (
  meal_id uuid not null,
  item_id uuid not null,
  household_id uuid not null,
  -- Shown with the meal, never copied to the list.
  note text check (note is null or (note = btrim(note) and note <> '')),
  -- Ingredients show in the order they were added.
  position integer not null,
  primary key (meal_id, item_id),
  -- The composite keys stop a meal using another household's item. Deleting the meal or the
  -- item deletes the row.
  foreign key (meal_id, household_id) references public.meals (id, household_id) on delete cascade,
  foreign key (item_id, household_id) references public.items (id, household_id) on delete cascade
);
create index meal_items_household_id_idx on public.meal_items (household_id);
create index meal_items_item_id_idx on public.meal_items (item_id);

alter table public.meals enable row level security;
alter table public.meal_items enable row level security;

create policy "meals: members read and write" on public.meals
  for all to authenticated
  using ((select private.is_member(household_id)))
  with check ((select private.is_member(household_id)));

create policy "meal_items: members read and write" on public.meal_items
  for all to authenticated
  using ((select private.is_member(household_id)))
  with check ((select private.is_member(household_id)));

grant select, insert, update, delete on public.meals, public.meal_items to authenticated;
grant all on public.meals, public.meal_items to service_role;

-- ---------------------------------------------------------------------------------------------
-- Rows as core's JSON shapes

create function private.meal_json(m public.meals)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', m.id,
    'name', m.name,
    'ingredients', coalesce(
      (select jsonb_agg(jsonb_build_object('itemId', mi.item_id, 'note', mi.note)
         order by mi.position)
       from public.meal_items mi where mi.meal_id = m.id),
      '[]'::jsonb));
$$;

-- ---------------------------------------------------------------------------------------------
-- Reading: load_household now includes meals

create or replace function public.load_household(household uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'household', jsonb_build_object('id', h.id, 'name', h.name),
    'members', coalesce(
      (select jsonb_agg(
         jsonb_build_object('userId', m.user_id, 'displayName', p.display_name)
         order by m.created_at, m.user_id)
       from public.household_members m
       join public.profiles p on p.user_id = m.user_id
       where m.household_id = h.id),
      '[]'::jsonb),
    'data', jsonb_build_object(
      'categories', coalesce(
        (select jsonb_agg(
           jsonb_build_object('id', c.id, 'name', c.name, 'position', c.position)
           order by c.position, c.name)
         from public.categories c where c.household_id = h.id),
        '[]'::jsonb),
      'items', coalesce(
        (select jsonb_agg(private.item_json(i) order by i.name)
         from public.items i where i.household_id = h.id),
        '[]'::jsonb),
      'entries', coalesce(
        (select jsonb_agg(private.entry_json(e) order by e.created_at, e.id)
         from public.list_entries e where e.household_id = h.id),
        '[]'::jsonb),
      'meals', coalesce(
        (select jsonb_agg(private.meal_json(m) order by m.name)
         from public.meals m where m.household_id = h.id),
        '[]'::jsonb),
      'shop', private.shop_json(h.id)))
  from public.households h
  where h.id = load_household.household;
$$;

-- ---------------------------------------------------------------------------------------------
-- Writing

-- The first ingredient whose item isn't one of the household's, or null if they all are.
create function private.unknown_item(household uuid, ingredients jsonb)
returns uuid
language sql
stable
set search_path = ''
as $$
  select (x.e ->> 'itemId')::uuid
  from jsonb_array_elements(ingredients) with ordinality as x (e, n)
  where not exists (
    select 1 from public.items i
    where i.id = (x.e ->> 'itemId')::uuid and i.household_id = household)
  order by x.n
  limit 1;
$$;

-- Replaces a meal's ingredients, keeping their order. A repeated item keeps its first place and
-- note. Notes are cleaned like list notes.
create function private.save_meal_items(household uuid, target uuid, ingredients jsonb)
returns void
language sql
set search_path = ''
as $$
  delete from public.meal_items mi where mi.meal_id = target;
  insert into public.meal_items (meal_id, item_id, household_id, note, position)
  select target, f.item_id, household, f.note, (row_number() over (order by f.n) - 1)::integer
  from (
    select distinct on ((x.e ->> 'itemId')::uuid)
      (x.e ->> 'itemId')::uuid as item_id, private.clean_note(x.e ->> 'note') as note, x.n
    from jsonb_array_elements(ingredients) with ordinality as x (e, n)
    order by (x.e ->> 'itemId')::uuid, x.n
  ) f;
$$;

-- apply_mutation, as in M7 plus the four meal mutations.
create or replace function public.apply_mutation(household uuid, mutation jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_id uuid;
  v_name text;
  v_existing uuid;
  v_categories uuid[];
  v_missing uuid;
  v_at timestamptz;
  v_trip public.shopping_trips;
  v_ingredients jsonb;
  applied constant jsonb := '{"kind": "applied"}';
  ignored constant jsonb := '{"kind": "ignored"}';
begin
  if v_actor is null or not private.is_member(household) then
    return '{"kind": "unauthorized"}';
  end if;
  -- One change at a time per household, so each check below still holds when the write lands.
  perform pg_advisory_xact_lock(hashtextextended('quickshop:' || household::text, 0));

  case mutation ->> 'kind'

  when 'createItem' then
    v_id := (mutation #>> '{item,id}')::uuid;
    if exists (select 1 from public.items i where i.id = v_id) then return ignored; end if;
    v_name := private.normalize_name(mutation #>> '{item,name}');
    if v_name = '' then
      return jsonb_build_object('kind', 'rejected', 'reason', jsonb_build_object('kind', 'emptyName'));
    end if;
    select i.id into v_existing from public.items i
    where i.household_id = household and lower(i.name) = lower(v_name);
    if found then
      return jsonb_build_object('kind', 'rejected', 'reason',
        jsonb_build_object('kind', 'duplicateItemName', 'existingItemId', v_existing));
    end if;
    v_categories := private.uuids(mutation #> '{item,categoryIds}');
    v_missing := private.unknown_category(household, v_categories);
    if v_missing is not null then
      return jsonb_build_object('kind', 'rejected', 'reason',
        jsonb_build_object('kind', 'categoryNotFound', 'categoryId', v_missing));
    end if;
    insert into public.items (id, household_id, name) values (v_id, household, v_name);
    perform private.save_item_categories(household, v_id, v_categories);
    return applied;

  when 'renameItem' then
    v_id := (mutation ->> 'itemId')::uuid;
    if not exists (select 1 from public.items i where i.id = v_id and i.household_id = household) then
      return ignored;
    end if;
    v_name := private.normalize_name(mutation ->> 'name');
    if v_name = '' then
      return jsonb_build_object('kind', 'rejected', 'reason', jsonb_build_object('kind', 'emptyName'));
    end if;
    select i.id into v_existing from public.items i
    where i.household_id = household and lower(i.name) = lower(v_name) and i.id <> v_id;
    if found then
      return jsonb_build_object('kind', 'rejected', 'reason',
        jsonb_build_object('kind', 'duplicateItemName', 'existingItemId', v_existing));
    end if;
    update public.items i set name = v_name, updated_at = now() where i.id = v_id;
    return applied;

  when 'setItemCategories' then
    v_id := (mutation ->> 'itemId')::uuid;
    if not exists (select 1 from public.items i where i.id = v_id and i.household_id = household) then
      return ignored;
    end if;
    v_categories := private.uuids(mutation -> 'categoryIds');
    v_missing := private.unknown_category(household, v_categories);
    if v_missing is not null then
      return jsonb_build_object('kind', 'rejected', 'reason',
        jsonb_build_object('kind', 'categoryNotFound', 'categoryId', v_missing));
    end if;
    perform private.save_item_categories(household, v_id, v_categories);
    update public.items i set updated_at = now() where i.id = v_id;
    return applied;

  when 'deleteItem' then
    -- The item's list entry and category links go with it (foreign keys cascade).
    delete from public.items i
    where i.id = (mutation ->> 'itemId')::uuid and i.household_id = household;
    return case when found then applied else ignored end;

  when 'addEntry' then
    v_id := (mutation #>> '{entry,id}')::uuid;
    if exists (select 1 from public.list_entries e where e.id = v_id) then return ignored; end if;
    if not exists (
      select 1 from public.items i
      where i.id = (mutation #>> '{entry,itemId}')::uuid and i.household_id = household
    ) then
      return ignored;
    end if;
    select e.id into v_existing from public.list_entries e
    where e.item_id = (mutation #>> '{entry,itemId}')::uuid;
    if found then
      return jsonb_build_object('kind', 'rejected', 'reason',
        jsonb_build_object('kind', 'alreadyOnList', 'entryId', v_existing));
    end if;
    -- Whatever the mutation says, the entry starts as needed and is added by the caller.
    insert into public.list_entries (id, household_id, item_id, note, status, added_by, updated_at)
    values (
      v_id,
      household,
      (mutation #>> '{entry,itemId}')::uuid,
      private.clean_note(mutation #>> '{entry,note}'),
      'needed',
      v_actor,
      private.from_instant((mutation #>> '{entry,updatedAt}')::bigint));
    return applied;

  when 'removeEntry' then
    delete from public.list_entries e
    where e.id = (mutation ->> 'entryId')::uuid and e.household_id = household;
    return case when found then applied else ignored end;

  when 'setNote' then
    update public.list_entries e
    set note = private.clean_note(mutation ->> 'note'),
        updated_at = private.from_instant((mutation ->> 'at')::bigint)
    where e.id = (mutation ->> 'entryId')::uuid and e.household_id = household;
    return case when found then applied else ignored end;

  when 'startTrip' then
    v_id := (mutation #>> '{trip,id}')::uuid;
    -- Already started, or started and finished: a replay either way.
    if exists (select 1 from public.shopping_trips t where t.id = v_id) then return ignored; end if;
    select * into v_trip from public.shopping_trips t
    where t.household_id = household and t.completed_at is null;
    if found then
      return jsonb_build_object('kind', 'rejected', 'reason',
        jsonb_build_object('kind', 'tripAlreadyInProgress', 'trip', private.trip_json(v_trip)));
    end if;
    insert into public.shopping_trips (id, household_id, started_by, started_at)
    values (v_id, household, v_actor,
      private.from_instant((mutation #>> '{trip,startedAt}')::bigint));
    return applied;

  when 'setEntryStatus' then
    if not exists (
      select 1 from public.shopping_trips t
      where t.household_id = household and t.completed_at is null
    ) then
      return ignored;
    end if;
    v_at := private.from_instant((mutation ->> 'at')::bigint);
    -- The newest change wins: anything older than the entry's last change is ignored.
    update public.list_entries e
    set status = mutation ->> 'status', updated_at = v_at
    where e.id = (mutation ->> 'entryId')::uuid and e.household_id = household
      and e.updated_at <= v_at;
    return case when found then applied else ignored end;

  when 'completeTrip' then
    v_id := (mutation ->> 'tripId')::uuid;
    if not exists (
      select 1 from public.shopping_trips t where t.id = v_id and t.household_id = household
    ) then
      return ignored;
    end if;
    return jsonb_build_object('kind', public.complete_trip(
      v_id,
      private.from_instant((mutation ->> 'completedAt')::bigint),
      private.uuids(mutation -> 'boughtEntryIds'),
      mutation -> 'items'));

  when 'createMeal' then
    v_id := (mutation #>> '{meal,id}')::uuid;
    if exists (select 1 from public.meals m where m.id = v_id) then return ignored; end if;
    v_name := private.normalize_name(mutation #>> '{meal,name}');
    if v_name = '' then
      return jsonb_build_object('kind', 'rejected', 'reason', jsonb_build_object('kind', 'emptyName'));
    end if;
    select m.id into v_existing from public.meals m
    where m.household_id = household and lower(m.name) = lower(v_name);
    if found then
      return jsonb_build_object('kind', 'rejected', 'reason',
        jsonb_build_object('kind', 'duplicateMealName', 'existingMealId', v_existing));
    end if;
    v_ingredients := coalesce(mutation #> '{meal,ingredients}', '[]');
    -- An ingredient whose item is gone means the change is stale, as in core.
    if private.unknown_item(household, v_ingredients) is not null then return ignored; end if;
    insert into public.meals (id, household_id, name) values (v_id, household, v_name);
    perform private.save_meal_items(household, v_id, v_ingredients);
    return applied;

  when 'renameMeal' then
    v_id := (mutation ->> 'mealId')::uuid;
    if not exists (select 1 from public.meals m where m.id = v_id and m.household_id = household) then
      return ignored;
    end if;
    v_name := private.normalize_name(mutation ->> 'name');
    if v_name = '' then
      return jsonb_build_object('kind', 'rejected', 'reason', jsonb_build_object('kind', 'emptyName'));
    end if;
    select m.id into v_existing from public.meals m
    where m.household_id = household and lower(m.name) = lower(v_name) and m.id <> v_id;
    if found then
      return jsonb_build_object('kind', 'rejected', 'reason',
        jsonb_build_object('kind', 'duplicateMealName', 'existingMealId', v_existing));
    end if;
    update public.meals m set name = v_name, updated_at = now() where m.id = v_id;
    return applied;

  when 'setMealIngredients' then
    v_id := (mutation ->> 'mealId')::uuid;
    if not exists (select 1 from public.meals m where m.id = v_id and m.household_id = household) then
      return ignored;
    end if;
    v_ingredients := coalesce(mutation -> 'ingredients', '[]');
    if private.unknown_item(household, v_ingredients) is not null then return ignored; end if;
    perform private.save_meal_items(household, v_id, v_ingredients);
    update public.meals m set updated_at = now() where m.id = v_id;
    return applied;

  when 'deleteMeal' then
    -- Its ingredient rows go with it; the items stay in the catalog.
    delete from public.meals m
    where m.id = (mutation ->> 'mealId')::uuid and m.household_id = household;
    return case when found then applied else ignored end;

  else
    raise exception 'unknown mutation kind: %', mutation ->> 'kind' using errcode = '22023';
  end case;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Live updates

create function private.broadcast_meal_deleted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.broadcast(old.household_id,
    jsonb_build_object('kind', 'mealDeleted', 'mealId', old.id));
  return null;
end;
$$;

create trigger broadcast_meal_deleted
after delete on public.meals
for each row execute function private.broadcast_meal_deleted();

-- A meal and its ingredients are one `Meal`, so these wait until commit and send the meal as it
-- ended up. Nothing is sent if the meal was deleted by then. Deleting an item removes its
-- ingredient rows, so every meal that used it is sent again.
create function private.broadcast_meal(target uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_meal public.meals;
begin
  select * into v_meal from public.meals m where m.id = target;
  if found then
    perform private.broadcast(v_meal.household_id,
      jsonb_build_object('kind', 'mealSaved', 'meal', private.meal_json(v_meal)));
  end if;
end;
$$;

create function private.broadcast_meal_saved()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.broadcast_meal(new.id);
  return null;
end;
$$;

create function private.broadcast_meal_items_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.broadcast_meal(old.meal_id);
  else
    perform private.broadcast_meal(new.meal_id);
  end if;
  return null;
end;
$$;

create constraint trigger broadcast_meal_saved
after insert or update on public.meals
deferrable initially deferred
for each row execute function private.broadcast_meal_saved();

create constraint trigger broadcast_meal_items_changed
after insert or update or delete on public.meal_items
deferrable initially deferred
for each row execute function private.broadcast_meal_items_changed();

-- Trigger functions are only for triggers. The helpers above run under apply_mutation and
-- load_household with the caller's rights, so they keep the default execute grant, as in M7.
revoke execute on function private.broadcast_meal(uuid) from public;
revoke execute on function private.broadcast_meal_deleted() from public;
revoke execute on function private.broadcast_meal_saved() from public;
revoke execute on function private.broadcast_meal_items_changed() from public;
