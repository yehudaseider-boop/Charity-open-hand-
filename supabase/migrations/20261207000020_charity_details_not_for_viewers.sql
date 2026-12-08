-- Givezy: a team viewer no longer sees the charity's own contact details, tax reference and registration number
-- (Yehuda, 07/12/2026, decision 10b on docs/decisions-waiting.md; "Security check of 18/11/2026", point 2).
--
-- charity_private holds the charity's contact person, email and phone, its income tax reference, SARS legal form and
-- registration number (its bank columns were already closed to every browser: 20261110000009). Its read policy let
-- every member of the team read the row, a viewer too. Now: everyone on the team but a viewer (owner, admin, finance
-- and fundraiser), and Givezy. Fundraisers' emails show the reply address, finance needs the tax details for s18A
-- receipts and the IT3(d), admins the application.
--
-- 1. public.charity_can() gains 'details', so the database's copy of the permission table stays in step with
--    src/lib/charity/permissions.ts. Every other line is as in 20261110000009 ('winback' is checked by the server only:
--    journey places are written with the service role).
-- 2. charity_private's read policy uses it.
--
-- The website already reads this row with the service role after its own role check, and leaves the contact columns
-- out for a viewer (src/lib/charity/queries.ts), so it works the same before and after this runs. Writes are unchanged
-- (charity_private_update, and the owner-only guards on the contact and SARS columns).
-- The NPO and PBO numbers and the s18A reference stay on public.charities: they are on the charity's public page.
--
-- To undo: run 20261110000009's charity_can() again (without 'details'), and put back the old policy:
--   using (public.is_charity_admin(charity_id) or public.is_platform_admin())

-- 1 ---------------------------------------------------------------------------------------------------------
create or replace function public.charity_can(target uuid, perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(case perm
    when 'view'        then r in ('owner', 'admin', 'finance', 'fundraiser', 'viewer')
    when 'contact'     then r in ('owner', 'admin', 'finance', 'fundraiser')
    when 'details'     then r in ('owner', 'admin', 'finance', 'fundraiser')
    when 'message'     then r in ('owner', 'admin', 'fundraiser')
    when 'profile'     then r in ('owner', 'admin', 'fundraiser')
    when 'receipts'    then r in ('owner', 'admin', 'finance')
    when 'export'      then r in ('owner', 'admin', 'finance')
    when 'gifts'       then r in ('owner', 'admin', 'finance')
    when 'application' then r in ('owner', 'admin')
    when 'bank_view'   then r in ('owner', 'finance')
    when 'bank_edit'   then r = 'owner'
    when 'owner'       then r = 'owner'
    else false
  end, false)
  from (select public.charity_role(target) as r) x
$$;
revoke all on function public.charity_can(uuid, text) from public, anon;
grant execute on function public.charity_can(uuid, text) to authenticated, service_role;

-- 2 ---------------------------------------------------------------------------------------------------------
-- charity_can gives a Givezy platform admin 'owner' (charity_role), so Givezy keeps reading the row.
drop policy if exists charity_private_read on public.charity_private;
create policy charity_private_read on public.charity_private for select to authenticated
  using (public.charity_can(charity_id, 'details'));
