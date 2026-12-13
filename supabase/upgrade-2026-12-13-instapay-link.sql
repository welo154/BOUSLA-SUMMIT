-- =============================================================================
-- Bousla Summit — one-time upgrade: InstaPay payment link.
--
-- Supabase Dashboard → SQL Editor → New query → paste this whole file → Run.
-- Adds a "Pay with InstaPay" link to the payment settings and saves the
-- organisers' InstaPay details (bousla.tajan@instapay). Runs in one
-- transaction: if anything fails, nothing is applied.
--
-- Safe to run before or after deploying the matching website version.
-- (Fresh projects: use supabase/setup.sql instead, which already includes it.)
-- =============================================================================

begin;

-- Bousla Summit — InstaPay payment link
--
-- payment_settings.payment_link: an InstaPay "pay me" link (https://ipn.eg/…).
-- Students get a "Pay with InstaPay" button (opens the InstaPay app on a
-- phone) and a QR code of the link to scan from a computer. Editable in
-- /admin/payments. The organisers' InstaPay details are set here too.

alter table public.payment_settings
  add column if not exists payment_link text
    check (payment_link is null or (char_length(payment_link) <= 300 and payment_link ~ '^https://[^\s]+$'));

create or replace function public.save_payment_settings(p_admin_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  insert into public.payment_settings (id) values (true) on conflict do nothing;
  update public.payment_settings set
    instapay_address = nullif(btrim(coalesce(p_data ->> 'instapay_address', '')), ''),
    account_name     = nullif(btrim(coalesce(p_data ->> 'account_name', '')), ''),
    phone            = nullif(btrim(coalesce(p_data ->> 'phone', '')), ''),
    notes_en         = nullif(btrim(coalesce(p_data ->> 'notes_en', '')), ''),
    notes_ar         = nullif(btrim(coalesce(p_data ->> 'notes_ar', '')), ''),
    hold_hours       = coalesce((p_data ->> 'hold_hours')::integer, 48),
    -- Older admin pages don't send the link: keep it then.
    payment_link     = case when p_data ? 'payment_link'
                            then nullif(btrim(coalesce(p_data ->> 'payment_link', '')), '')
                            else payment_link end
  where id;
  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'payments.update_settings', 'payment_settings', null,
          jsonb_build_object('hold_hours', coalesce((p_data ->> 'hold_hours')::integer, 48)));
  return jsonb_build_object('outcome', 'updated');
end;
$$;

revoke all on function public.save_payment_settings(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_payment_settings(uuid, jsonb) to service_role;

-- The organisers' InstaPay account (Dec 2026). Change it any time in /admin/payments.
insert into public.payment_settings (id) values (true) on conflict do nothing;
update public.payment_settings set
  instapay_address = 'bousla.tajan@instapay',
  payment_link     = 'https://ipn.eg/S/bousla.tajan/instapay/65XG5c'
where id;

commit;

-- Verify: should show bousla.tajan@instapay and the ipn.eg link.
select instapay_address, payment_link from public.payment_settings;
