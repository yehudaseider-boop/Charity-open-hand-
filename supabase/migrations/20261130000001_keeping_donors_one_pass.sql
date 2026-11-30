-- Keeping donors, read in one pass (30/11/2026; the end-to-end size check took 8.5 s and 12 s on 3 000 donors, limit 6).
--
-- charity_keeping_donors_full read the charity's gifts and their checkout details three times (totals, the latest
-- details, whether any address was erased) and joined the three. When the planner misjudged how many gifts a charity
-- has (it guessed 1 for 18 900 on a local copy), it re-ran the "erased" step once per donor: 36 s locally, against
-- 0.14 s once the statistics were fresh, which is why the size check passed and failed from run to run.
-- Now every figure comes from ONE grouped read of the gifts joined to their details, so no step can be repeated per
-- donor whatever the planner guesses. Same name, arguments, columns, rows, order, refusal, security definer, search
-- path and grants (create or replace keeps them; it stays closed to browsers). The wrapper charity_keeping_donors
-- and charity_keeping_summary read it unchanged.

create or replace function public.charity_keeping_donors_full(p_charity_id uuid, p_last_from timestamptz, p_this_from timestamptz, p_this_to timestamptz, p_now timestamptz)
returns table (
  donor_id uuid, this_cents bigint, last_cents bigint, earlier_cents bigint, after_cents bigint, last_paid_at timestamptz,
  recorded_only boolean, erased boolean, donor_type text, display_name text, email text, phone text
)
language plpgsql stable security definer set search_path = '' as $$
begin
  -- is_charity_admin includes the second step, and refuses a session started with a password.
  if not (public.is_charity_admin(p_charity_id) or public.is_platform_admin()) then
    raise exception 'Not allowed';
  end if;
  if p_last_from is null or p_this_from is null or p_this_to is null or p_now is null
     or not (p_last_from < p_this_from and p_this_from < p_this_to and p_this_from < p_now) then
    raise exception 'A period is needed';
  end if;
  return query
    with per as (
      -- One read: each paid gift with what is left of it, and its checkout details, grouped by donor.
      select d.donor_id as did,
             coalesce(sum(d.amount_cents - d.refunded_cents) filter (where d.paid_at >= p_this_from and d.paid_at < p_this_to), 0)::bigint as this_c,
             coalesce(sum(d.amount_cents - d.refunded_cents) filter (where d.paid_at >= p_last_from and d.paid_at < p_this_from), 0)::bigint as last_c,
             coalesce(sum(d.amount_cents - d.refunded_cents) filter (where d.paid_at < p_last_from), 0)::bigint as earlier_c,
             coalesce(sum(d.amount_cents - d.refunded_cents) filter (where d.paid_at >= p_this_to), 0)::bigint as after_c,
             max(d.paid_at) as last_at,
             bool_and(d.gateway = 'recorded') as rec_only,
             -- Erased if any of their gifts here carries the erased address (their donor record is checked below).
             bool_or(coalesce(c.email::text, '') ilike '%@erased.invalid') as any_erased,
             -- The details on their latest gift (latest paid first, then by gift id, as before).
             (array_agg(c.donor_type::text order by d.paid_at desc, d.id))[1] as dt,
             (array_agg(c.first_name order by d.paid_at desc, d.id))[1] as first_name,
             (array_agg(c.last_name order by d.paid_at desc, d.id))[1] as last_name,
             (array_agg(c.organisation_name order by d.paid_at desc, d.id))[1] as organisation_name,
             (array_agg(c.email::text order by d.paid_at desc, d.id))[1] as em,
             (array_agg(c.phone order by d.paid_at desc, d.id))[1] as ph
      from public.donations d
      left join public.donation_checkout_details c on c.donation_id = d.id
      where d.charity_id = p_charity_id and d.status = 'paid' and d.donor_id is not null
        and d.amount_cents > d.refunded_cents
        and d.paid_at is not null and d.paid_at < greatest(p_this_to, p_now)
      group by d.donor_id
    ), kept as (
      select p.*, (p.any_erased or coalesce(dn.email::text, '') ilike '%@erased.invalid') as er
      from per p
      left join public.donors dn on dn.id = p.did
      where p.last_c > 0 or p.earlier_c > 0
    )
    select case when r.er then null else r.did end,
           r.this_c, r.last_c, r.earlier_c, r.after_c,
           case when r.er then null else r.last_at end,
           r.rec_only,
           r.er,
           case when r.er then null else r.dt end,
           case when r.er then null
                when coalesce(r.dt, 'individual') = 'individual'
                then nullif(trim(coalesce(r.first_name, '') || ' ' || coalesce(r.last_name, '')), '')
                else nullif(trim(coalesce(r.organisation_name, '')), '') end,
           case when r.er then null else r.em end,
           case when r.er then null else r.ph end
    from kept r
    order by r.last_c desc, r.earlier_c desc, r.last_at desc, r.did;
end $$;
