-- This tax year's total for each donor on the Donors list (07/12/2026, Yehuda approved the Donors list mockup: a
-- "This tax year" column, "Most this tax year" sort and "Gave over R… this tax year" filter).
--
-- 1. public.charity_donor_tax_year_totals(charity, first day of the tax year): what each donor gave the charity in that
--    tax year (paid gifts, less what was refunded), by Johannesburg time. The tax year's first day comes from the
--    app (src/config/platform.ts: the SA tax year starts 1 March), so the start month lives in one place; the year
--    runs to the day before the same date a year later. It checks the caller manages the charity, exactly as
--    charity_donor_list_full does (else "Not allowed"), and gives amounts only, never contact details.
-- 2. public.charity_donor_list_all gains an optional second argument, p_tax_year_from. With it, each row also has
--    tax_year_cents; without it (or as before, with one argument) the rows are exactly as they were, with
--    tax_year_cents null. It stays security invoker and only reads charity_donor_list and the function above, so it
--    is exactly as private as before: charity_donor_list checks the caller and leaves out contact details for roles
--    that may not see them.
--
-- Until this runs on a database, the app calls the one-argument version and shows "—" for this tax year.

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
    where d.charity_id = p_charity_id
      and d.status = 'paid'
      and d.amount_cents > d.refunded_cents
      and d.paid_at >= (p_from::timestamp at time zone 'Africa/Johannesburg')
      and d.paid_at < ((p_from + interval '1 year')::timestamp at time zone 'Africa/Johannesburg')
    group by d.donor_id;
end $$;

revoke execute on function public.charity_donor_tax_year_totals(uuid, date) from public, anon;
grant execute on function public.charity_donor_tax_year_totals(uuid, date) to authenticated;

-- The one-argument version is replaced by one with an optional second argument (two versions side by side would make
-- a one-argument call ambiguous).
drop function if exists public.charity_donor_list_all(uuid);

create function public.charity_donor_list_all(p_charity_id uuid, p_tax_year_from date default null)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(
    jsonb_agg(
      to_jsonb(l) || jsonb_build_object('tax_year_cents', case when p_tax_year_from is null then null else coalesce(t.tax_year_cents, 0) end)
      order by l.total_cents desc, l.last_paid_at desc, l.donor_id
    ),
    '[]'::jsonb)
  from public.charity_donor_list(p_charity_id) l
  -- Read only when a tax year is asked for (the condition is checked once, before the totals are worked out).
  left join (
    select x.donor_id, x.tax_year_cents from public.charity_donor_tax_year_totals(p_charity_id, p_tax_year_from) x
    where p_tax_year_from is not null
  ) t on t.donor_id = l.donor_id
$$;

revoke execute on function public.charity_donor_list_all(uuid, date) from public, anon;
grant execute on function public.charity_donor_list_all(uuid, date) to authenticated;
