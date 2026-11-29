-- Editable categories: members can add, rename, reorder and delete their household's categories,
-- through apply_mutation like every other change. Categories go out on the live feed as core's
-- categorySaved / categoryDeleted. See docs/milestones.md (M11).

-- ---------------------------------------------------------------------------------------------
-- Table: names unique ignoring case (like items and meals), and members may write

alter table public.categories drop constraint categories_household_id_name_key;
-- "Dairy" and "dairy" cannot both exist in one household.
create unique index categories_household_name_idx on public.categories (household_id, lower(name));

drop policy "categories: members read" on public.categories;
create policy "categories: members read and write" on public.categories
  for all to authenticated
  using ((select private.is_member(household_id)))
  with check ((select private.is_member(household_id)));

grant insert, update, delete on public.categories to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Writing: apply_mutation, as in M10 plus the four category mutations.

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

  when 'createCategory' then
    v_id := (mutation ->> 'categoryId')::uuid;
    if exists (select 1 from public.categories c where c.id = v_id) then return ignored; end if;
    v_name := private.normalize_name(mutation ->> 'name');
    if v_name = '' then
      return jsonb_build_object('kind', 'rejected', 'reason', jsonb_build_object('kind', 'emptyName'));
    end if;
    select c.id into v_existing from public.categories c
    where c.household_id = household and lower(c.name) = lower(v_name);
    if found then
      return jsonb_build_object('kind', 'rejected', 'reason',
        jsonb_build_object('kind', 'duplicateCategoryName', 'existingCategoryId', v_existing));
    end if;
    -- After every other category, as in core.
    insert into public.categories (id, household_id, name, position)
    select v_id, household, v_name, coalesce(max(c.position) + 1, 0)
    from public.categories c where c.household_id = household;
    return applied;

  when 'renameCategory' then
    v_id := (mutation ->> 'categoryId')::uuid;
    if not exists (
      select 1 from public.categories c where c.id = v_id and c.household_id = household
    ) then
      return ignored;
    end if;
    v_name := private.normalize_name(mutation ->> 'name');
    if v_name = '' then
      return jsonb_build_object('kind', 'rejected', 'reason', jsonb_build_object('kind', 'emptyName'));
    end if;
    select c.id into v_existing from public.categories c
    where c.household_id = household and lower(c.name) = lower(v_name) and c.id <> v_id;
    if found then
      return jsonb_build_object('kind', 'rejected', 'reason',
        jsonb_build_object('kind', 'duplicateCategoryName', 'existingCategoryId', v_existing));
    end if;
    update public.categories c set name = v_name where c.id = v_id and c.name <> v_name;
    return case when found then applied else ignored end;

  when 'reorderCategories' then
    -- The listed categories first, in the given order (unknown ids skipped, repeats keep their
    -- first place), then the rest in their current order; numbered from 0. Only moved rows change.
    with listed as (
      select distinct on (u.id) u.id, u.n
      from unnest(private.uuids(mutation -> 'categoryIds')) with ordinality as u (id, n)
      order by u.id, u.n
    ),
    ranked as (
      select c.id,
        (row_number() over (order by l.n nulls last, c.position, c.name) - 1)::integer as pos
      from public.categories c
      left join listed l on l.id = c.id
      where c.household_id = household
    )
    update public.categories c set position = r.pos
    from ranked r
    where c.id = r.id and c.position <> r.pos;
    return case when found then applied else ignored end;

  when 'deleteCategory' then
    -- Its links to items go with it (foreign keys cascade); the items stay.
    delete from public.categories c
    where c.id = (mutation ->> 'categoryId')::uuid and c.household_id = household;
    if not found then return ignored; end if;
    -- Close the gaps, so each item's first remaining category is position 0 again.
    update public.item_categories ic set position = r.pos
    from (
      select k.item_id, k.category_id,
        (row_number() over (partition by k.item_id order by k.position) - 1)::integer as pos
      from public.item_categories k where k.household_id = household
    ) r
    where ic.item_id = r.item_id and ic.category_id = r.category_id and ic.position <> r.pos;
    return applied;

  else
    raise exception 'unknown mutation kind: %', mutation ->> 'kind' using errcode = '22023';
  end case;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Live updates

create function private.category_json(c public.categories)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('id', c.id, 'name', c.name, 'position', c.position);
$$;

-- A category is one row, so it goes out as it changes. Deleting one also removes its
-- item_categories rows, and the item triggers (M7) send each affected item again at commit.
create function private.broadcast_category()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.broadcast(old.household_id,
      jsonb_build_object('kind', 'categoryDeleted', 'categoryId', old.id));
  else
    perform private.broadcast(new.household_id,
      jsonb_build_object('kind', 'categorySaved', 'category', private.category_json(new)));
  end if;
  return null;
end;
$$;

create trigger broadcast_category
after insert or update or delete on public.categories
for each row execute function private.broadcast_category();

revoke execute on function private.broadcast_category() from public;
