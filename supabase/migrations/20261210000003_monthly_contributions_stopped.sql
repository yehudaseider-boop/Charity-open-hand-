-- Contributions to Givezy are off (Yehuda, 09/12/2026, `contributionsOpen: false` in src/config/platform.ts), and
-- monthly donations set up before then stop carrying one from their next collection (Yehuda, 10/12/2026: "I approve").
-- New gifts already can't carry one (the server refuses it). If contributions come back, they apply to new gifts only.
--
-- Done in the data rather than in the code, so the monthly run, "Update my card", the account page, the app, the admin
-- totals and the emails all read the same amount with no new rule to keep in step. The donor is only ever charged
-- less. Each change is in the audit log with the amount it had, so it can be put back by hand if ever needed.
--
-- A monthly donation that also covers the card charge keeps the card charge it agreed to: that is never more than
-- agreed, and the card charge goes to the charity. Every saved card charge was worked out on the gift alone (each side
-- has paid its own card charge since 09/11/2026), so a contribution of 0 leaves today's charge equal to the agreed one
-- and the hourly card charge check emails nobody. (When this was written there were none open on the TEST database
-- and no real donors at all.)
--
-- Every monthly donation that can still be collected: active, paused (also when held for a dispute), failed ("Update
-- my card" brings it back), pending (not started yet), and one cancelled because its first payment failed, which
-- recurring.ts starts after all if that payment comes in late. Other cancelled ones are left as a record.
--
-- Run it away from the hourly monthly run (on the hour, UTC): a run that read a donation just before would still
-- collect that one payment as agreed, contribution included (review 10/12/2026). Between 15 and 45 minutes past.
--
-- Safe to run again: a second run finds nothing left to change. Prints how many it changed.

do $$
declare
  changed integer;
begin
  with was as (
    select id, contribution_cents from public.recurring_donations
     where contribution_cents > 0
       and (status <> 'cancelled' or ended_reason = 'the first payment failed')
     for update
  ), stopped as (
    update public.recurring_donations r
       set contribution_cents = 0
      from was
     where r.id = was.id
    returning r.id, was.contribution_cents as was_cents
  ), logged as (
    insert into public.audit_log (actor_user_id, action, entity_type, entity_id, details)
    select null, 'recurring.contribution_stopped', 'recurring_donation', id::text,
           jsonb_build_object('from_cents', was_cents, 'reason', 'contributions to Givezy are off (09/12/2026)')
      from stopped
    returning 1
  )
  select count(*) into changed from logged;
  raise notice 'Monthly donations whose contribution to Givezy was stopped: %', changed;
end $$;
