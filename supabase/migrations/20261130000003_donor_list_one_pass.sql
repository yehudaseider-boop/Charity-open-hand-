-- Donors, read in one pass (30/11/2026, Yehuda: "Go"; the end-to-end size check took 11.8 s for Donors and 7.2 s for a
-- surname search on 3 000 donors, limit 6, after 2.2 s earlier the same day).
--
-- charity_donor_list_full (latest: 20261123000007_donor_list_fast.sql) built the donor's latest details and their totals
-- as two separate steps over the same gifts, then matched the two. When the planner misjudged how many gifts a charity
-- has (it guessed 1 for 18 900 on a local copy, as after a bulk of new gifts, before its statistics catch up), it matched
-- them one against the other in a loop: 1.39 s a call locally, and the page calls it once per 1 000 donors plus a count.
-- Now one grouped read gives both, so there is nothing to match: 0.06 s in the same case. Same results (3 000 rows,
-- checked row by row and in order on a local copy, with part refunds, a refunded gift and organisations among them).
-- The latest details now break a tie between two gifts paid at the same moment by gift id; before, either could be
-- picked. Same name, arguments, columns, order, refusal, security definer, search path and grants (create or replace
-- keeps them; it stays closed to browsers). The wrapper charity_donor_list reads it unchanged.

create or replace function public.charity_donor_list_full(p_charity_id uuid)
returns table (
  donor_id uuid, donor_type public.donor_type, display_name text, email text, phone text,
  donation_count bigint, total_cents bigint, first_paid_at timestamptz, last_paid_at timestamptz,
  wants_18a boolean, is_anonymous boolean
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.is_charity_admin(p_charity_id) or public.is_platform_admin()) then
    raise exception 'Not allowed';
  end if;
  return query
    with per as (
      -- One read: each paid gift with what is left of it, and its checkout details, grouped by donor.
      select d.donor_id as did, count(*) as n, sum(d.amount_cents - d.refunded_cents)::bigint as total,
             min(d.paid_at) as first_at, max(d.paid_at) as last_at,
             bool_or(d.wants_18a) as w18, bool_or(d.is_anonymous) as anon,
             -- The details on their latest gift (latest paid first, then by gift id).
             (array_agg(c.donor_type order by d.paid_at desc, d.id))[1] as dt,
             (array_agg(c.first_name order by d.paid_at desc, d.id))[1] as first_name,
             (array_agg(c.last_name order by d.paid_at desc, d.id))[1] as last_name,
             (array_agg(c.organisation_name order by d.paid_at desc, d.id))[1] as organisation_name,
             (array_agg(c.email order by d.paid_at desc, d.id))[1] as em,
             (array_agg(c.phone order by d.paid_at desc, d.id))[1] as ph
      from public.donations d
      join public.donation_checkout_details c on c.donation_id = d.id
      where d.charity_id = p_charity_id and d.status = 'paid' and d.amount_cents > d.refunded_cents
      group by d.donor_id
    )
    select p.did, p.dt,
           case when p.dt = 'individual' then trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, ''))
                else coalesce(p.organisation_name, '') end,
           p.em::text, p.ph, p.n, p.total, p.first_at, p.last_at, p.w18, p.anon
    from per p
    order by p.total desc, p.last_at desc;
end $$;
