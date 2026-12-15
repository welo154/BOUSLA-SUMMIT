-- =============================================================================
-- Bousla Summit — one-time upgrade: InstaPay payment checks (15 Dec 2026).
--
-- Supabase Dashboard → SQL Editor → New query → paste this whole file → Run.
-- Students give the InstaPay reference number, amount and sender name with
-- their screenshot; a reference can pay for one booking only; every
-- screenshot is kept; approving needs the reviewer's own check from the
-- account; sending back needs a reason. Runs in one transaction: if anything
-- fails, nothing is applied.
--
-- Run it right before deploying the matching website version.
-- (Fresh projects: use supabase/setup.sql instead, which already includes it.)
-- =============================================================================

begin;

-- Bousla Summit — InstaPay payment checks (phase 1)
--
-- A screenshot can be edited, so it is never the proof of payment on its own:
-- the proof is the incoming transfer in the organisers' InstaPay account. This
-- migration gives reviewers what they need to find that transfer and makes a
-- single transfer usable for one booking only.
--
-- * orders: the student now types the InstaPay reference number, the amount
--   they sent and the sender's name (often a parent), plus an optional sender
--   InstaPay address or phone.
-- * A reference number can be on one live booking only (unique, case- and
--   space-insensitive). Expired and cancelled bookings free it.
-- * payment_receipts: every screenshot ever uploaded, with its SHA-256, so a
--   replaced or sent-back screenshot is kept as evidence and the same image on
--   two bookings is flagged.
-- * submit_payment_proof replaces submit_payment_receipt for new uploads.
-- * review_payment replaces review_order: approving needs the reviewer to type
--   the amount and the last 4 characters of the reference as they appear in
--   the account (not copied from the student); sending back needs a reason
--   code (with student-facing text) instead of free text only.
-- * order_payment_checks: details, warnings and upload history for the admin
--   review cards.
--
-- The previous functions stay in place so the site keeps working between
-- running this file and deploying the matching version.

-- ---------------------------------------------------------------------------
-- orders: payment details and review outcome
-- ---------------------------------------------------------------------------
alter table public.orders
  add column if not exists instapay_reference text
    check (instapay_reference is null or instapay_reference ~ '^[A-Z0-9]{6,30}$'),
  add column if not exists paid_amount_egp integer
    check (paid_amount_egp is null or paid_amount_egp between 1 and 100000),
  add column if not exists payer_name text
    check (payer_name is null or char_length(btrim(payer_name)) between 2 and 120),
  add column if not exists payer_account text
    check (payer_account is null or char_length(payer_account) <= 120),
  add column if not exists review_reason text
    check (review_reason is null or review_reason in
      ('not_found', 'amount_short', 'unreadable', 'wrong_account', 'duplicate', 'other')),
  -- What the reviewer saw in the account when approving (or the amount found
  -- when sending back a short payment).
  add column if not exists verified_amount_egp integer
    check (verified_amount_egp is null or verified_amount_egp between 0 and 100000),
  add column if not exists verified_reference_tail text
    check (verified_reference_tail is null or verified_reference_tail ~ '^[A-Z0-9]{4}$');

-- One live booking per InstaPay transfer.
create unique index if not exists orders_instapay_reference_live
  on public.orders (instapay_reference)
  where instapay_reference is not null and status in ('awaiting_payment', 'in_review', 'paid');
create index if not exists orders_instapay_reference_idx
  on public.orders (instapay_reference) where instapay_reference is not null;

grant select (instapay_reference, paid_amount_egp, payer_name, payer_account, review_reason, verified_amount_egp)
  on public.orders to authenticated;

-- ---------------------------------------------------------------------------
-- payment_receipts: every upload, kept as evidence
-- ---------------------------------------------------------------------------
create table if not exists public.payment_receipts (
  id                  uuid primary key default gen_random_uuid(),
  order_id            uuid not null references public.orders (id) on delete cascade,
  user_id             uuid not null references auth.users (id) on delete cascade,
  storage_path        text not null unique check (char_length(storage_path) <= 300),
  sha256              text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  instapay_reference  text check (instapay_reference is null or instapay_reference ~ '^[A-Z0-9]{6,30}$'),
  paid_amount_egp     integer check (paid_amount_egp is null or paid_amount_egp between 1 and 100000),
  payer_name          text check (payer_name is null or char_length(payer_name) <= 120),
  payer_account       text check (payer_account is null or char_length(payer_account) <= 120),
  created_at          timestamptz not null default now()
);

create index if not exists payment_receipts_order_idx on public.payment_receipts (order_id, created_at desc);
create index if not exists payment_receipts_sha_idx on public.payment_receipts (sha256);
create index if not exists payment_receipts_reference_idx on public.payment_receipts (instapay_reference)
  where instapay_reference is not null;

alter table public.payment_receipts enable row level security;
revoke all on table public.payment_receipts from anon, authenticated;
grant all on table public.payment_receipts to service_role;

-- Uploads made before this version become the first history entry.
insert into public.payment_receipts (order_id, user_id, storage_path, sha256, created_at)
select o.id, o.user_id, o.receipt_path, repeat('0', 64), coalesce(o.receipt_uploaded_at, o.updated_at)
  from public.orders o
 where o.receipt_path is not null
on conflict (storage_path) do nothing;

-- ---------------------------------------------------------------------------
-- submit_payment_proof: screenshot + transfer details from the order's owner.
-- Outcomes: submitted | not_found | expired | invalid_state | reference_used
-- ---------------------------------------------------------------------------
create or replace function public.submit_payment_proof(
  p_user_id        uuid,
  p_order_id       uuid,
  p_receipt_path   text,
  p_sha256         text,
  p_reference      text,
  p_paid_amount    integer,
  p_payer_name     text,
  p_payer_account  text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_ref   text := upper(regexp_replace(coalesce(p_reference, ''), '[\s-]', '', 'g'));
  v_name  text := nullif(btrim(coalesce(p_payer_name, '')), '');
  v_acct  text := nullif(btrim(coalesce(p_payer_account, '')), '');
begin
  if p_receipt_path is null or p_receipt_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}$' then
    raise exception 'invalid receipt path' using errcode = '22023';
  end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid receipt hash' using errcode = '22023';
  end if;
  if v_ref !~ '^[A-Z0-9]{6,30}$' then
    raise exception 'invalid reference' using errcode = '22023';
  end if;
  if p_paid_amount is null or p_paid_amount not between 1 and 100000 then
    raise exception 'invalid amount' using errcode = '22023';
  end if;
  if v_name is null or char_length(v_name) not between 2 and 120 then
    raise exception 'invalid payer name' using errcode = '22023';
  end if;
  if v_acct is not null and char_length(v_acct) > 120 then
    raise exception 'invalid payer account' using errcode = '22023';
  end if;

  perform private.expire_order_holds();

  select * into v_order from public.orders o where o.id = p_order_id and o.user_id = p_user_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  -- Receipts are stored under <user id>/<order id>/.
  if split_part(p_receipt_path, '/', 1) <> p_user_id::text or split_part(p_receipt_path, '/', 2) <> p_order_id::text then
    raise exception 'receipt path does not belong to this order' using errcode = '22023';
  end if;
  if v_order.status = 'expired' then
    return jsonb_build_object('outcome', 'expired');
  end if;
  if v_order.status not in ('awaiting_payment', 'in_review') then
    return jsonb_build_object('outcome', 'invalid_state', 'order_status', v_order.status);
  end if;

  -- The same transfer can't pay for two bookings.
  if exists (
    select 1 from public.orders o
     where o.instapay_reference = v_ref and o.id <> v_order.id
       and o.status in ('awaiting_payment', 'in_review', 'paid')
  ) then
    insert into public.audit_logs (actor_id, action, target_type, target_id, details)
    values (p_user_id, 'order.reference_reused', 'order', v_order.id::text, jsonb_build_object('reference', v_ref));
    return jsonb_build_object('outcome', 'reference_used');
  end if;

  insert into public.payment_receipts (order_id, user_id, storage_path, sha256, instapay_reference,
                                       paid_amount_egp, payer_name, payer_account)
  values (v_order.id, p_user_id, p_receipt_path, p_sha256, v_ref, p_paid_amount, v_name, v_acct);

  update public.orders
     set status = 'in_review',
         receipt_path = p_receipt_path,
         receipt_uploaded_at = now(),
         instapay_reference = v_ref,
         paid_amount_egp = p_paid_amount,
         payer_name = v_name,
         payer_account = v_acct,
         payer_note = null,
         -- The seat stays held while an organiser checks the transfer.
         hold_expires_at = null
   where id = v_order.id;

  return jsonb_build_object('outcome', 'submitted');
end;
$$;

-- ---------------------------------------------------------------------------
-- review_payment (admin): approve | reject | cancel
--  approve: the reviewer types the amount received and the last 4 characters
--           of the reference as shown in the account. The tail must match the
--           reference the student gave and the amount must cover the order.
--           Without a reference on file (paid in person, older uploads) a note
--           explaining how it was checked is required instead.
--  reject:  back to awaiting_payment with a fresh hold and a reason code; for
--           'amount_short' the amount found is stored so the student sees what
--           is left to pay. 'other' needs a note.
--  cancel:  seats released; optional reason ('duplicate' for fraud).
-- Outcomes: updated | forbidden | not_found | invalid_state | note_required |
--           reason_required | check_required | reference_mismatch | amount_short
-- ---------------------------------------------------------------------------
create or replace function public.review_payment(
  p_admin_id      uuid,
  p_order_id      uuid,
  p_action        text,
  p_reason        text,
  p_note          text,
  p_check_amount  integer,
  p_check_tail    text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order   public.orders%rowtype;
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
  v_reason  text := nullif(btrim(coalesce(p_reason, '')), '');
  v_tail    text := nullif(upper(regexp_replace(coalesce(p_check_tail, ''), '\s', '', 'g')), '');
  v_hold    integer;
  v_status  text;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  if p_action not in ('approve', 'reject', 'cancel') then
    raise exception 'invalid action' using errcode = '22023';
  end if;
  if v_reason is not null and v_reason not in ('not_found', 'amount_short', 'unreadable', 'wrong_account', 'duplicate', 'other') then
    raise exception 'invalid reason' using errcode = '22023';
  end if;
  if p_check_amount is not null and p_check_amount not between 0 and 100000 then
    raise exception 'invalid amount' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 300 then
    raise exception 'note too long' using errcode = '22023';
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
    if p_check_amount is null then
      return jsonb_build_object('outcome', 'check_required');
    end if;
    if v_order.instapay_reference is not null then
      if v_tail is null or v_tail !~ '^[A-Z0-9]{4}$' then
        return jsonb_build_object('outcome', 'check_required');
      end if;
      if v_tail <> right(v_order.instapay_reference, 4) then
        insert into public.audit_logs (actor_id, action, target_type, target_id, details)
        values (p_admin_id, 'order.check_mismatch', 'order', v_order.id::text,
                jsonb_build_object('field', 'reference', 'typed', v_tail));
        return jsonb_build_object('outcome', 'reference_mismatch');
      end if;
    elsif v_note is null then
      -- Nothing to match against: say how the payment was checked.
      return jsonb_build_object('outcome', 'note_required');
    end if;
    if p_check_amount < v_order.amount_egp then
      return jsonb_build_object('outcome', 'amount_short', 'amount_egp', v_order.amount_egp);
    end if;

    update public.orders
       set status = 'paid', paid_at = now(), hold_expires_at = null,
           reviewed_by = p_admin_id, reviewed_at = now(), review_note = v_note, review_reason = null,
           verified_amount_egp = p_check_amount, verified_reference_tail = v_tail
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
    if v_reason is null or v_reason = 'duplicate' then
      return jsonb_build_object('outcome', 'reason_required');
    end if;
    if v_reason = 'other' and v_note is null then
      return jsonb_build_object('outcome', 'note_required');
    end if;
    if v_reason = 'amount_short' and (p_check_amount is null or p_check_amount >= v_order.amount_egp) then
      return jsonb_build_object('outcome', 'check_required');
    end if;
    select ps.hold_hours into v_hold from public.payment_settings ps where ps.id;
    update public.orders
       set status = 'awaiting_payment', receipt_path = null, receipt_uploaded_at = null,
           hold_expires_at = now() + make_interval(hours => coalesce(v_hold, 48)),
           reviewed_by = p_admin_id, reviewed_at = now(), review_note = v_note, review_reason = v_reason,
           verified_amount_egp = case when v_reason = 'amount_short' then p_check_amount end,
           verified_reference_tail = null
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
           reviewed_by = p_admin_id, reviewed_at = now(), review_note = v_note, review_reason = v_reason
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
                             'reason', v_reason, 'note', v_note, 'reference', v_order.instapay_reference,
                             'checked_amount', p_check_amount, 'receipt_path', v_order.receipt_path));

  return jsonb_build_object('outcome', 'updated', 'order_status', v_status);
end;
$$;

-- ---------------------------------------------------------------------------
-- order_payment_checks (admin): transfer details, warnings and upload history
-- for the given orders (one row each).
--   reference_used_by: other bookings that gave the same reference (any time)
--   same_image_orders: other bookings with a byte-identical screenshot
-- ---------------------------------------------------------------------------
create or replace function public.order_payment_checks(p_admin_id uuid, p_order_ids uuid[])
returns table (
  order_id            uuid,
  instapay_reference  text,
  paid_amount_egp     integer,
  payer_name          text,
  payer_account       text,
  review_reason       text,
  verified_amount_egp integer,
  reference_used_by   integer,
  same_image_orders   integer,
  receipts            jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return;
  end if;
  return query
  select
    o.id,
    o.instapay_reference,
    o.paid_amount_egp,
    o.payer_name,
    o.payer_account,
    o.review_reason,
    o.verified_amount_egp,
    (select count(distinct x.order_id)::integer from (
        select o2.id as order_id from public.orders o2
         where o.instapay_reference is not null and o2.instapay_reference = o.instapay_reference and o2.id <> o.id
        union
        select pr.order_id from public.payment_receipts pr
         where o.instapay_reference is not null and pr.instapay_reference = o.instapay_reference and pr.order_id <> o.id
      ) x),
    (select count(distinct pr2.order_id)::integer
       from public.payment_receipts pr
       join public.payment_receipts pr2 on pr2.sha256 = pr.sha256 and pr2.order_id <> pr.order_id
      where pr.order_id = o.id and pr.sha256 <> repeat('0', 64)),
    coalesce((select jsonb_agg(jsonb_build_object(
                'id', pr.id, 'created_at', pr.created_at, 'reference', pr.instapay_reference,
                'amount', pr.paid_amount_egp, 'payer_name', pr.payer_name,
                'current', pr.storage_path = o.receipt_path)
              order by pr.created_at desc)
       from public.payment_receipts pr where pr.order_id = o.id), '[]'::jsonb)
  from public.orders o
  where o.id = any (p_order_ids);
end;
$$;

-- Finds orders by an InstaPay reference (admin search), including references
-- given on earlier uploads.
create or replace function public.orders_by_instapay_reference(p_admin_id uuid, p_query text)
returns setof uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_q text := upper(regexp_replace(coalesce(p_query, ''), '[\s-]', '', 'g'));
begin
  if not private.has_role(p_admin_id, array['admin']) or v_q !~ '^[A-Z0-9]{4,30}$' then
    return;
  end if;
  return query
  select o.id from public.orders o where o.instapay_reference like '%' || v_q || '%'
  union
  select pr.order_id from public.payment_receipts pr where pr.instapay_reference like '%' || v_q || '%'
  limit 50;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: service_role only
-- ---------------------------------------------------------------------------
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.submit_payment_proof(uuid, uuid, text, text, text, integer, text, text)',
    'public.review_payment(uuid, uuid, text, text, text, integer, text)',
    'public.order_payment_checks(uuid, uuid[])',
    'public.orders_by_instapay_reference(uuid, text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;

commit;

-- Verify: should list submit_payment_proof, review_payment, order_payment_checks and orders_by_instapay_reference.
select proname from pg_proc where proname in ('submit_payment_proof', 'review_payment', 'order_payment_checks', 'orders_by_instapay_reference') order by proname;
