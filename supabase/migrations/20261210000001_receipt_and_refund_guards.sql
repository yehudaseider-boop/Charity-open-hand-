-- Database guards from the data audit (10/12/2026). The app already does each of these; the database now refuses a
-- mistake too, so a bug or a hand-run script can't produce a wrong s18A receipt or a refund with no record.
--
-- 1. A gift can only be linked to an s18A receipt that it belongs on: paid, asked for a receipt, the same charity,
--    donor and tax year as the receipt, and not already on another issued receipt.
-- 2. When a receipt is issued, its amount must equal what is left of its gifts (amount less part refunds). Checked
--    at the end of the issuing step, after all its gifts are linked.
-- 3. A gift moved to refunded or charged back must say when.
-- 4. The part-refunded total of a gift changes only through record_partial_refund, which keeps the record of each
--    refund.
-- 5. Changing a charity's bank account and the audit entry for it happen together or not at all.
--
-- Not done here, on purpose: withdrawing a receipt when its gift is refunded stays in the app (reverse.ts), because
-- the app also emails the donor once and logs it; the nightly checks catch a receipt left live by a crash.
--
-- Before applying to a database with real data, this should list nothing (gifts on issued receipts that the new
-- link rule would refuse; the rule applies to new links only, so these would stay, but they need a person):
--   select r.id, l.donation_id from public.s18a_receipts r
--   join public.s18a_receipt_donations l on l.receipt_id = r.id join public.donations d on d.id = l.donation_id
--   where r.status = 'issued' and (d.status <> 'paid' or not d.wants_18a
--     or (d.charity_id, d.donor_id, d.tax_year) is distinct from (r.charity_id, r.donor_id, r.tax_year));

-- 1. Which gifts may go on a receipt.
create or replace function public.guard_receipt_link_eligible()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  r public.s18a_receipts;
  d public.donations;
begin
  select * into r from public.s18a_receipts where id = new.receipt_id;
  select * into d from public.donations where id = new.donation_id;
  if r.id is null or d.id is null then
    return new; -- the foreign keys refuse it
  end if;
  if d.status <> 'paid' then
    raise exception 'Only a paid donation can go on an s18A receipt';
  end if;
  if not d.wants_18a then
    raise exception 'This donation did not ask for an s18A receipt';
  end if;
  if (d.charity_id, d.donor_id, d.tax_year) is distinct from (r.charity_id, r.donor_id, r.tax_year) then
    raise exception 'A donation can only go on a receipt for the same charity, donor and tax year';
  end if;
  if exists (
    select 1 from public.s18a_receipt_donations l
    join public.s18a_receipts o on o.id = l.receipt_id
    where l.donation_id = new.donation_id and o.status = 'issued' and o.id <> new.receipt_id
  ) then
    raise exception 'This donation is already on another s18A receipt';
  end if;
  return new;
end $$;

drop trigger if exists s18a_receipt_donations_eligible on public.s18a_receipt_donations;
create trigger s18a_receipt_donations_eligible before insert on public.s18a_receipt_donations
  for each row execute function public.guard_receipt_link_eligible();

-- 2. A new receipt's amount matches its gifts, checked when the issuing step finishes.
create or replace function public.check_receipt_total()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  -- The same check for both tables: a new receipt, and each gift linked to one.
  rid uuid := (to_jsonb(new) ->> case when tg_table_name = 's18a_receipts' then 'id' else 'receipt_id' end)::uuid;
  r public.s18a_receipts;
  total bigint;
begin
  select * into r from public.s18a_receipts where id = rid;
  if r.id is null or r.status <> 'issued' then
    return null;
  end if;
  select coalesce(sum(d.amount_cents - d.refunded_cents), 0) into total
  from public.s18a_receipt_donations l
  join public.donations d on d.id = l.donation_id
  where l.receipt_id = rid;
  if total <> r.amount_cents then
    raise exception 'The s18A receipt amount (% cents) does not match its donations (% cents)', r.amount_cents, total;
  end if;
  return null;
end $$;

drop trigger if exists s18a_receipts_total_matches on public.s18a_receipts;
create constraint trigger s18a_receipts_total_matches after insert on public.s18a_receipts
  deferrable initially deferred
  for each row execute function public.check_receipt_total();

drop trigger if exists s18a_receipt_donations_total_matches on public.s18a_receipt_donations;
create constraint trigger s18a_receipt_donations_total_matches after insert on public.s18a_receipt_donations
  deferrable initially deferred
  for each row execute function public.check_receipt_total();

-- 3. A refund or chargeback says when: a paid gift moved to refunded or charged back must carry the date. (Checked on
-- the move itself, which is the only way the app sets these; older rows are not touched.)
create or replace function public.guard_reversal_date()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'refunded' and old.status <> 'refunded' and new.refunded_at is null then
    raise exception 'A refunded donation must say when it was refunded';
  end if;
  if new.status = 'charged_back' and old.status <> 'charged_back' and new.charged_back_at is null then
    raise exception 'A charged-back donation must say when it was charged back';
  end if;
  return new;
end $$;

drop trigger if exists donations_status_has_date on public.donations;
-- Named to run after donations_status_guard (triggers run in name order), so a forbidden move is refused as that first.
create trigger donations_status_has_date before update of status on public.donations
  for each row execute function public.guard_reversal_date();

-- 4. The part-refunded total changes only through record_partial_refund.
create or replace function public.guard_refunded_cents()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.refunded_cents is distinct from old.refunded_cents
     and coalesce(current_setting('givezy.refund_write', true), '') <> 'on' then
    raise exception 'A part refund can only be recorded with record_partial_refund';
  end if;
  return new;
end $$;

drop trigger if exists donations_refunded_cents_guard on public.donations;
create trigger donations_refunded_cents_guard before update of refunded_cents on public.donations
  for each row execute function public.guard_refunded_cents();

create or replace function public.record_partial_refund(p_donation_id uuid, p_amount_cents bigint, p_source text, p_actor uuid DEFAULT NULL::uuid, p_same_amount text DEFAULT 'refuse'::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  d public.donations;
begin
  if p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'A refund must be more than R0';
  end if;
  if p_source is null or length(p_source) not between 1 and 200 then
    raise exception 'A refund needs to say where it came from';
  end if;
  if p_same_amount is null or p_same_amount not in ('refuse', 'allow', 'hold_if_by_hand') then
    raise exception 'Unknown rule for a refund of the same amount';
  end if;
  -- Hold the gift, so a receipt being issued at the same moment waits for the refund (or the refund for it), and so
  -- two refunds of the same amount arriving together are decided one after the other.
  select * into d from public.donations where id = p_donation_id for update;
  if not found then return 'not_found'; end if;
  if exists (select 1 from public.donation_refunds where source = p_source) then return 'already'; end if;
  if d.status <> 'paid' then return 'not_paid'; end if;
  if p_same_amount = 'refuse' and exists (select 1 from public.donation_refunds where donation_id = p_donation_id) then
    return case when exists (select 1 from public.donation_refunds where donation_id = p_donation_id and amount_cents = p_amount_cents)
                then 'same_amount' else 'other_amount' end;
  end if;
  if p_same_amount = 'hold_if_by_hand' and exists (
       select 1 from public.donation_refunds where donation_id = p_donation_id and source like 'admin:%') then
    return case when exists (select 1 from public.donation_refunds where donation_id = p_donation_id and amount_cents = p_amount_cents and source like 'admin:%')
                then 'same_amount' else 'other_amount' end;
  end if;
  if d.refunded_cents + p_amount_cents > d.amount_cents then return 'too_much'; end if;
  -- The time is taken now, while the gift is held (never the transaction's start): a receipt issued before this
  -- refund always has an earlier time, and one issued after it a later one (review 20/11/2026).
  insert into public.donation_refunds (donation_id, amount_cents, source, recorded_by, created_at)
  values (p_donation_id, p_amount_cents, p_source, p_actor, clock_timestamp());
  -- The guard on refunded_cents lets this one update through (10/12/2026), then closes again.
  perform set_config('givezy.refund_write', 'on', true);
  update public.donations set refunded_cents = refunded_cents + p_amount_cents where id = p_donation_id;
  perform set_config('givezy.refund_write', '', true);
  return 'done';
end $function$;

-- 5. The bank change writes its own audit entry, in the same step. The old six-value version is replaced.
drop function if exists public.change_charity_bank(uuid, text, text, text, text, text);

create function public.change_charity_bank(
  p_charity_id uuid,
  p_bank_name text,
  p_account_holder text,
  p_account_number_encrypted text,
  p_account_last4 text,
  p_branch_code text,
  -- Defaults to none, so the website from before this change still works while the two are deployed (review
  -- 10/12/2026): apply this first, then the website that passes who made the change.
  p_actor uuid default null
)
returns table(was_connected boolean, before_bank_name text, before_last4 text, contact_email text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  c public.charities;
  p public.charity_private;
begin
  -- Hold the charity, so connecting it to the payment provider at the same moment waits for this.
  select * into c from public.charities where id = p_charity_id for update;
  if not found then raise exception 'Charity not found'; end if;
  select * into p from public.charity_private where charity_id = p_charity_id for update;
  if not found then raise exception 'Charity details not found'; end if;

  update public.charity_private set
    bank_name = p_bank_name,
    bank_account_holder = p_account_holder,
    bank_account_number_encrypted = p_account_number_encrypted,
    bank_account_last4 = p_account_last4,
    bank_branch_code = p_branch_code,
    -- Givezy checked the bank confirmation letter for this account before saving it.
    bank_verified_at = now()
  where charity_id = p_charity_id;

  -- The old account is still registered with the payment provider: no payments until it is connected again.
  if c.gateway_subaccount_ref is not null then
    update public.charities set gateway = null, gateway_subaccount_ref = null where id = p_charity_id;
  end if;

  -- Who changed it and from what to what, in the same step (data audit 10/12/2026): a dropped connection can no
  -- longer leave a changed account with no record of the change. Only the last 4 digits are kept.
  insert into public.audit_log (actor_user_id, action, entity_type, entity_id, details)
  values (p_actor, 'charity.bank_details_changed', 'charity', p_charity_id::text, jsonb_build_object(
    'from', jsonb_build_object('bank_name', p.bank_name, 'last4', p.bank_account_last4),
    'to', jsonb_build_object('bank_name', p_bank_name, 'last4', p_account_last4),
    'gateway_disconnected', c.gateway_subaccount_ref is not null));

  return query select c.gateway_subaccount_ref is not null, p.bank_name, p.bank_account_last4, p.contact_email::text;
end $function$;

revoke execute on function public.change_charity_bank(uuid, text, text, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.change_charity_bank(uuid, text, text, text, text, text, uuid) to service_role;

-- 6. For the nightly checks: issued receipts that no longer match their gifts (a gift refunded, charged back or part
-- refunded, and the receipt not withdrawn, for example after a crash between the two steps). The app withdraws
-- these within seconds, so any found more than an hour after the change need a person. A count only.
create or replace function public.receipts_out_of_step()
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::integer from public.s18a_receipts r
  where r.status = 'issued'
    and r.issued_at < now() - interval '1 hour'
    and (
      exists (
        select 1 from public.s18a_receipt_donations l join public.donations d on d.id = l.donation_id
        where l.receipt_id = r.id and d.status <> 'paid'
          and coalesce(d.refunded_at, d.charged_back_at, now() - interval '2 hours') < now() - interval '1 hour')
      or (
        r.amount_cents <> (
          select coalesce(sum(d.amount_cents - d.refunded_cents), 0)
          from public.s18a_receipt_donations l join public.donations d on d.id = l.donation_id
          where l.receipt_id = r.id)
        and not exists (
          select 1 from public.s18a_receipt_donations l join public.donation_refunds f on f.donation_id = l.donation_id
          where l.receipt_id = r.id and f.created_at > now() - interval '1 hour'))
    )
$$;

revoke execute on function public.receipts_out_of_step() from public, anon, authenticated;
grant execute on function public.receipts_out_of_step() to service_role;
