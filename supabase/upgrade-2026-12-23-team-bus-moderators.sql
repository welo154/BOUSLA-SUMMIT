-- =============================================================================
-- Bousla Summit — one-time upgrade: bus moderators from the team screen (23 Dec 2026).
--
-- Supabase Dashboard → SQL Editor → New query → paste this whole file → Run.
-- Adds set_moderator_buses, used by Admin → Staff to put a bus moderator on
-- their bus. Runs in one transaction. Safe to run again. Run it BEFORE
-- deploying the matching website version.
-- (Fresh projects: use supabase/setup.sql instead, which already includes it.)
-- =============================================================================

begin;

-- Bousla Summit — bus moderators from the team screen
--
-- Organisers can now add a bus moderator in /admin/staff together with the
-- other team permissions: tick "Bus moderator" and pick their bus for each
-- day. The 'bus_moderator' role itself still follows buses.moderator_id
-- (trigger buses_moderator_role), so /admin/buses and the team screen always
-- agree.
--
-- set_moderator_buses(admin, email, bus_ids[]) makes the person the moderator
-- of exactly these buses (at most one per day) and takes them off any other
-- bus. A bus that had someone else now has this person instead.
-- Outcomes: updated | unchanged | forbidden | user_not_found | not_found |
--           one_bus_per_day

create or replace function public.set_moderator_buses(
  p_admin_id  uuid,
  p_email     text,
  p_bus_ids   uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id  uuid;
  v_ids      uuid[] := coalesce(p_bus_ids, array[]::uuid[]);
  v_before   uuid[];
  v_added    uuid[];
  v_removed  uuid[];
  v_replaced jsonb;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;

  select u.id into v_user_id from auth.users u
  where lower(u.email) = lower(btrim(p_email))
  limit 1;
  if v_user_id is null then
    return jsonb_build_object('outcome', 'user_not_found');
  end if;

  select coalesce(array_agg(distinct x), array[]::uuid[]) into v_ids from unnest(v_ids) x;
  if (select count(*) from public.buses b where b.id = any (v_ids)) <> cardinality(v_ids) then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if exists (
    select 1 from public.buses b where b.id = any (v_ids)
    group by b.event_id having count(*) > 1
  ) then
    return jsonb_build_object('outcome', 'one_bus_per_day');
  end if;

  select coalesce(array_agg(b.id), array[]::uuid[]) into v_before
    from public.buses b where b.moderator_id = v_user_id;
  select coalesce(array_agg(x), array[]::uuid[]) into v_added
    from unnest(v_ids) x where not (x = any (v_before));
  select coalesce(array_agg(x), array[]::uuid[]) into v_removed
    from unnest(v_before) x where not (x = any (v_ids));

  if cardinality(v_added) = 0 and cardinality(v_removed) = 0 then
    return jsonb_build_object('outcome', 'unchanged', 'user_id', v_user_id);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('bus_id', b.id, 'moderator_id', b.moderator_id)), '[]'::jsonb)
    into v_replaced
    from public.buses b
   where b.id = any (v_added) and b.moderator_id is not null and b.moderator_id <> v_user_id;

  -- Off the old buses first (one bus per moderator per day is a constraint).
  update public.buses set moderator_id = null
   where id = any (v_removed);
  update public.buses set moderator_id = v_user_id
   where id = any (v_added);

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'staff.set_buses', 'user', v_user_id::text,
          jsonb_build_object('added', to_jsonb(v_added), 'removed', to_jsonb(v_removed), 'replaced', v_replaced));

  return jsonb_build_object('outcome', 'updated', 'user_id', v_user_id);
end;
$$;

revoke all on function public.set_moderator_buses(uuid, text, uuid[]) from public, anon, authenticated;
grant execute on function public.set_moderator_buses(uuid, text, uuid[]) to service_role;

commit;

-- Verify: should return 1 row (set_moderator_buses).
select proname from pg_proc where proname = 'set_moderator_buses';
