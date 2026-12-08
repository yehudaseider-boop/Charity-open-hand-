-- This tax year's total counts the same gifts as the all-time total (review 07/12/2026).
--
-- charity_donor_list_full (all time) only counts paid gifts that have their checkout details (an inner join on
-- donation_checkout_details); charity_donor_tax_year_totals (migration 20261207000001) counted every paid gift. A paid
-- gift without its details was then in "this tax year" but not in "all time", so this tax year could show more than
-- all time. Now both read the same gifts. The app also never shows this tax year above all time (taxYearWithinTotal in
-- src/lib/charity/donor-view.ts), so the list is right before and after this runs.
--
-- Same signature, caller check, search path and grants as before; only the join is new.

create or replace function public.charity_donor_tax_year_totals(p_charity_id uuid, p_from date)
returns table (donor_id uuid, tax_year_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  -- The caller filter: only someone who manages this charity (or Givezy's platform admin), as charity_donor_list_full.
  if not (public.is_charity_admin(p_charity_id) or public.is_platform_admin()) then
    raise exception 'Not allowed';
  end if;
  return query
    select d.donor_id, sum(d.amount_cents - d.refunded_cents)::bigint
    from public.donations d
    -- The same gifts as charity_donor_list_full's all-time total: only those with their checkout details.
    join public.donation_checkout_details c on c.donation_id = d.id
    where d.charity_id = p_charity_id
      and d.status = 'paid'
      and d.amount_cents > d.refunded_cents
      and d.paid_at >= (p_from::timestamp at time zone 'Africa/Johannesburg')
      and d.paid_at < ((p_from + interval '1 year')::timestamp at time zone 'Africa/Johannesburg')
    group by d.donor_id;
end $$;

revoke execute on function public.charity_donor_tax_year_totals(uuid, date) from public, anon;
grant execute on function public.charity_donor_tax_year_totals(uuid, date) to authenticated;
