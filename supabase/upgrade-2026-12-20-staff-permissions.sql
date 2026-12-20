-- =============================================================================
-- Bousla Summit — one-time upgrade: staff permissions (20 Dec 2026).
--
-- Supabase Dashboard → SQL Editor → New query → paste this whole file → Run.
-- Adds the "Approve payments" permission ('approver'), lets an admin set a
-- team member's permissions in one step (set_staff_access), and lets
-- approvers approve / send back InstaPay receipts (cancelling stays admin-only).
-- Runs in one transaction: if anything fails, nothing is applied. Safe to run
-- again. Run it BEFORE deploying the matching website version (the new team
-- screen calls set_staff_access).
-- (Fresh projects: use supabase/setup.sql instead, which already includes it.)
-- =============================================================================

begin;

-- Bousla Summit — staff permissions
--
-- Organisers give each team member only the jobs they do:
--   'staff'    → Scan tickets at the door (the entry scanner)
--   'approver' → Check InstaPay receipts: approve, or send back for a new one
--   'admin'    → Everything (settings, students, buses, staff, cancel bookings)
-- A person may hold several (for example scan + approve). 'bus_moderator'
-- stays managed per bus in /admin/buses.
--
-- * user_roles accepts 'approver'.
-- * set_staff_access(admin, email, roles[]) sets a person's whole set of
--   permissions in one step (adds the missing ones, removes the rest).
-- * set_user_role accepts 'approver' too.
-- * review_order: approvers may approve and send back; cancelling a booking
--   stays with admins.

alter table public.user_roles drop constraint if exists user_roles_role_check;
alter table public.user_roles add constraint user_roles_role_check
  check (role in ('staff', 'admin', 'bus_moderator', 'approver'));

-- ---------------------------------------------------------------------------
-- set_staff_access (admin)
-- Outcomes: updated | unchanged | forbidden | user_not_found | cannot_demote_self
-- ---------------------------------------------------------------------------
create or replace function public.set_staff_access(
  p_admin_id  uuid,
  p_email     text,
  p_roles     text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id  uuid;
  v_roles    text[] := coalesce(p_roles, array[]::text[]);
  v_before   text[];
  v_added    text[];
  v_removed  text[];
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  if exists (select 1 from unnest(v_roles) r where r not in ('staff', 'approver', 'admin')) then
    raise exception 'invalid role' using errcode = '22023';
  end if;

  select u.id into v_user_id from auth.users u
  where lower(u.email) = lower(btrim(p_email))
  limit 1;
  if v_user_id is null then
    return jsonb_build_object('outcome', 'user_not_found');
  end if;

  if v_user_id = p_admin_id and not ('admin' = any (v_roles)) then
    return jsonb_build_object('outcome', 'cannot_demote_self');
  end if;

  select coalesce(array_agg(r.role order by r.role), array[]::text[]) into v_before
    from public.user_roles r
   where r.user_id = v_user_id and r.role in ('staff', 'approver', 'admin');

  select coalesce(array_agg(x order by x), array[]::text[]) into v_added
    from (select distinct unnest(v_roles) x) s where not (x = any (v_before));
  select coalesce(array_agg(x order by x), array[]::text[]) into v_removed
    from unnest(v_before) x where not (x = any (v_roles));

  if cardinality(v_added) = 0 and cardinality(v_removed) = 0 then
    return jsonb_build_object('outcome', 'unchanged', 'user_id', v_user_id);
  end if;

  insert into public.user_roles (user_id, role, granted_by)
  select v_user_id, x, p_admin_id from unnest(v_added) x
  on conflict do nothing;
  delete from public.user_roles
   where user_id = v_user_id and role = any (v_removed);

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'staff.set_access', 'user', v_user_id::text,
          jsonb_build_object('added', to_jsonb(v_added), 'removed', to_jsonb(v_removed)));

  return jsonb_build_object('outcome', 'updated', 'user_id', v_user_id);
end;
$$;

-- set_user_role: also accepts 'approver'.
create or replace function public.set_user_role(
  p_admin_id  uuid,
  p_email     text,
  p_role      text,
  p_grant     boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id  uuid;
  v_rows     integer;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  if p_role not in ('staff', 'admin', 'approver') then
    raise exception 'invalid role' using errcode = '22023';
  end if;

  select u.id into v_user_id from auth.users u
  where lower(u.email) = lower(btrim(p_email))
  limit 1;
  if v_user_id is null then
    return jsonb_build_object('outcome', 'user_not_found');
  end if;

  if not p_grant and p_role = 'admin' and v_user_id = p_admin_id then
    return jsonb_build_object('outcome', 'cannot_demote_self');
  end if;

  if p_grant then
    insert into public.user_roles (user_id, role, granted_by)
    values (v_user_id, p_role, p_admin_id)
    on conflict do nothing;
  else
    delete from public.user_roles where user_id = v_user_id and role = p_role;
  end if;
  get diagnostics v_rows = row_count;

  if v_rows = 0 then
    return jsonb_build_object('outcome', 'unchanged', 'user_id', v_user_id);
  end if;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, case when p_grant then 'role.grant' else 'role.revoke' end,
          'user', v_user_id::text, jsonb_build_object('role', p_role));

  return jsonb_build_object('outcome', 'updated', 'user_id', v_user_id);
end;
$$;

-- review_order: approvers may approve and send back; cancel stays admin-only.
create or replace function public.review_order(
  p_admin_id  uuid,
  p_order_id  uuid,
  p_action    text,
  p_note      text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order   public.orders%rowtype;
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
  v_hold    integer;
  v_status  text;
begin
  if p_action not in ('approve', 'reject', 'cancel') then
    raise exception 'invalid action' using errcode = '22023';
  end if;
  if not private.has_role(p_admin_id, case when p_action = 'cancel' then array['admin'] else array['admin', 'approver'] end) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;

  perform private.expire_order_holds();

  select * into v_order from public.orders o where o.id = p_order_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if p_action = 'approve' then
    if v_order.status not in ('awaiting_payment', 'in_review') then
      return jsonb_build_object('outcome', 'invalid_state', 'order_status', v_order.status);
    end if;
    update public.orders
       set status = 'paid', paid_at = now(), hold_expires_at = null,
           reviewed_by = p_admin_id, reviewed_at = now(), review_note = v_note
     where id = v_order.id;
    update public.tickets t
       set status = 'active', status_changed_at = now(), status_changed_by = p_admin_id
      from public.registrations r
     where t.registration_id = r.id and r.order_id = v_order.id and t.status = 'pending_payment';
    perform private.enqueue_order_confirmations(v_order.id);
    v_status := 'paid';

  elsif p_action = 'reject' then
    if v_order.status <> 'in_review' then
      return jsonb_build_object('outcome', 'invalid_state', 'order_status', v_order.status);
    end if;
    if v_note is null then
      return jsonb_build_object('outcome', 'note_required');
    end if;
    select ps.hold_hours into v_hold from public.payment_settings ps where ps.id;
    update public.orders
       set status = 'awaiting_payment', receipt_path = null, receipt_uploaded_at = null,
           hold_expires_at = now() + make_interval(hours => coalesce(v_hold, 48)),
           reviewed_by = p_admin_id, reviewed_at = now(), review_note = v_note
     where id = v_order.id;
    insert into public.email_outbox (kind, user_id, ticket_id, to_email, locale, idempotency_key, requested_by)
    select 'payment_rejected', p.id, private.order_primary_ticket(v_order.id), p.email, p.preferred_locale,
           'payment_rejected:' || v_order.id::text || ':' || gen_random_uuid()::text, p_admin_id
      from public.profiles p where p.id = v_order.user_id;
    v_status := 'awaiting_payment';

  else
    if v_order.status not in ('awaiting_payment', 'in_review') then
      return jsonb_build_object('outcome', 'invalid_state', 'order_status', v_order.status);
    end if;
    update public.orders
       set status = 'cancelled', hold_expires_at = null,
           reviewed_by = p_admin_id, reviewed_at = now(), review_note = v_note
     where id = v_order.id;
    update public.tickets t
       set status = 'cancelled', status_reason = coalesce(v_note, 'Booking cancelled'),
           status_changed_at = now(), status_changed_by = p_admin_id
      from public.registrations r
     where t.registration_id = r.id and r.order_id = v_order.id and t.status = 'pending_payment';
    update public.registrations set status = 'cancelled' where order_id = v_order.id;
    v_status := 'cancelled';
  end if;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'order.' || p_action, 'order', v_order.id::text,
          jsonb_build_object('from', v_order.status, 'to', v_status, 'amount_egp', v_order.amount_egp,
                             'note', v_note, 'receipt_path', v_order.receipt_path));

  return jsonb_build_object('outcome', 'updated', 'order_status', v_status, 'receipt_path', v_order.receipt_path);
end;
$$;

revoke all on function public.set_staff_access(uuid, text, text[]) from public, anon, authenticated;
grant execute on function public.set_staff_access(uuid, text, text[]) to service_role;
revoke all on function public.set_user_role(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.set_user_role(uuid, text, text, boolean) to service_role;
revoke all on function public.review_order(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.review_order(uuid, uuid, text, text) to service_role;

commit;

-- Verify: should return 1 row (set_staff_access).
select proname from pg_proc where proname = 'set_staff_access';
