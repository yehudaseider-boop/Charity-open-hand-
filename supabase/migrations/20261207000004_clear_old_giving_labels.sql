-- Clear the old giving labels (Yehuda, 07/12/2026: "clear them"; see docs/go-live-checklist.md, "Old giving labels on
-- the test database"). The 16/10/2026 migration (20261016000008_giving_labels.sql) copied each older row's fixed kind
-- into its label, in both tables:
--   label = case kind when 'maaser' then 'Maaser' when 'chomesh' then 'Chomesh' else 'Tzedaka' end
-- (donation_giving_kinds: every row then; external_giving_entries: every row with a kind). Those words still show as
-- the donor's own label. No religious wording anywhere (30/10/2026), so they go. Data only: no table, column or rule
-- changes.
--
-- Only that copied value is cleared: the row still has its old kind, and its label is exactly the word the migration
-- wrote for that kind. A label a donor typed is theirs and stays, whatever it says: since 16/10/2026 the website and
-- the app write a label only, never a kind (a donate link's ?label= included), so a typed label has no kind beside it.
-- A row keeps its old kind (never shown, kept for history), so donation_giving_label_present still holds.
-- Running it again finds nothing more. There are no live donors, so this matters on the test database; on live it
-- should find nothing.

do $$
declare
  n_gifts int;
  n_entries int;
begin
  update public.donation_giving_kinds
     set label = null
   where kind is not null
     and label = case kind when 'maaser' then 'Maaser' when 'chomesh' then 'Chomesh' else 'Tzedaka' end;
  get diagnostics n_gifts = row_count;

  update public.external_giving_entries
     set label = null
   where kind is not null
     and label = case kind when 'maaser' then 'Maaser' when 'chomesh' then 'Chomesh' else 'Tzedaka' end;
  get diagnostics n_entries = row_count;

  raise notice 'Old giving labels cleared: % gift labels, % logged-giving labels', n_gifts, n_entries;
end
$$;
