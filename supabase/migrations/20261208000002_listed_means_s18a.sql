-- Givezy lists only charities that can issue s18A receipts (Yehuda, 08/12/2026: "We only taking with 18A", "hide them
-- at once", then "go" for this change). The website's rules stop new ones (apply, approve, remove s18A, reinstate);
-- this hides the ones listed before, and makes the database itself refuse a listed charity that can't issue s18A
-- receipts, whatever path a write takes.
--
-- "Can issue s18A receipts" is is_s18a with a signed mandate, as public.charity_can_issue_18a and canIssue18a
-- (src/lib/charities.ts). Suspended is what Suspend does: the page is hidden, new gifts are refused and monthly
-- donations are skipped; Reinstate brings it back once s18A and the mandate are set up.

-- 1. Charities listed today without s18A and a signed mandate: suspended, with the reason kept, and a line in the
--    audit trail for each (no person did it: actor_user_id is null).
with hidden as (
  update public.charities
     set status = 'suspended',
         rejection_reason = 'Givezy now lists only charities that can issue s18A receipts. Send us your SARS s18A approval and your signed mandate, and we''ll list you again.'
   where status = 'approved'
     and not (is_s18a and mandate_signed_at is not null)
  returning id
)
insert into public.audit_log (actor_user_id, action, entity_type, entity_id, details)
select null, 'charity.suspended', 'charity', hidden.id::text, jsonb_build_object('because', 'listed_without_s18a', 'reason', 'Givezy lists only charities that can issue s18A receipts', 'by', 'migration 20261208000002')
  from hidden;

-- 2. From now on the database refuses it: listed means able to issue s18A receipts.
alter table public.charities
  add constraint charities_listed_can_issue_18a
  check (status <> 'approved' or (is_s18a and mandate_signed_at is not null));

comment on constraint charities_listed_can_issue_18a on public.charities is
  'Givezy lists only charities that can issue s18A receipts (Yehuda, 08/12/2026): approved needs is_s18a and a signed mandate.';
