-- Givezy: the card charge a monthly donor agreed to is saved, and collected every month (Yehuda, 07/12/2026).
--
-- A donor who covers the card charge agrees to an amount such as "R196 a month": the gift plus the card charge of
-- that day. Until now the charge was worked out again from today's rates every month, so a change of rates in
-- src/config/platform.ts would silently change what they pay. Now the charge (in cents) is saved when they agree, and
-- each month collects that same amount. If the rates later give another charge, the saved amount is still collected
-- and the monthly donation is flagged (card_charge_changed_at, set by the monthly collection), so the donor can be
-- asked to agree again. Their account page says so plainly.
--
-- Monthly donations set up before this (and any set up by code that didn't save it yet) are filled in below from what
-- the donor actually agreed and paid: the card charge on their first payment. Any left without one (no first payment
-- that matches) is collected as before, with today's charge.
-- Order: code first, then this. The code reads and writes these columns only when they are there, and before this runs
-- it works as before (today's charge each month, nothing saved, no flag). Run after the code, the fill below also
-- covers every monthly donation set up in between. Safe to run again.

alter table public.recurring_donations
  add column if not exists card_charge_cents bigint check (card_charge_cents is null or card_charge_cents >= 0),
  add column if not exists card_charge_changed_at timestamptz;

comment on column public.recurring_donations.card_charge_cents is
  'The card charge the donor agreed to when setting this up (covers_card_charge), in cents: collected every month. Null: none saved (set up before 07/12/2026, or not covered): today''s charge is collected.';
comment on column public.recurring_donations.card_charge_changed_at is
  'Set by the monthly collection while today''s rates give another card charge than the one agreed (the agreed one is still collected); cleared when they match again. The donor is to be asked to agree again.';

-- The donor's own pages (website and app) show the agreed amount and say when the rates have changed. Reading is still
-- limited to the donor's own rows by recurring_read. Writes stay server-only (service role).
grant select (card_charge_cents, card_charge_changed_at) on public.recurring_donations to authenticated;

-- The fill (backfill:start). The source is the monthly donation's own first payment (first_donation_id, set once at
-- checkout and never changed, also not by "Update my card", which makes new payments of its own):
-- donations.processing_charge_cents there is the card charge cover the donor was shown and paid, worked out at
-- checkout and checked against the total they saw (src/lib/donations/checkout.ts), not the provider's actual fee, and
-- it cannot change once the payment is processed (the donations guard trigger). It is only taken when that payment
-- belongs to this monthly donation and has the same gift and contribution, and the cover is more than R0. Only rows
-- still without a saved charge are touched, so running it again changes nothing.
update public.recurring_donations r
   set card_charge_cents = d.processing_charge_cents
  from public.donations d
 where r.card_charge_cents is null
   and r.covers_card_charge
   and d.id = r.first_donation_id
   and d.recurring_id = r.id
   and d.amount_cents = r.amount_cents
   and d.contribution_cents = r.contribution_cents
   and d.processing_charge_cents > 0;
-- (backfill:end)

-- How many covered monthly donations still running are left without a saved charge (collected as before).
do $$
declare left_without int;
begin
  select count(*) into left_without from public.recurring_donations
   where covers_card_charge and card_charge_cents is null and status in ('active', 'paused', 'failed');
  raise notice 'Monthly donations covering the card charge with no saved charge (collected with today''s charge): %', left_without;
end $$;
