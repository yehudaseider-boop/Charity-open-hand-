-- Givezy: the Donations page's totals are added up in the database (10/12/2026).
--
-- The charity's Donations page shows totals for whatever the filters match (gifts and their Rand, refunds and
-- chargebacks, donors). It read every matching gift's status and amount, 1 000 at a time, on every view: about 100 000
-- rows for the load-test charity with no filter (docs/load-test.md, local runs of 03/12 and 10/12/2026). This function
-- gives the same five figures as one small answer.
--
-- It runs as the person asking (security invoker) and reads public.charity_donations, the very rows the page reads, so
-- it can never see more than they could: the view itself only shows a charity's gifts to someone on its team with the
-- second step done, or a Givezy admin, and only paid, refunded and charged-back gifts. No new access rule.
--
-- The filters are the page's (src/lib/charity/donation-filters.ts applyDonationFilters), given ready-made:
--   p_status   one status, or null for all;
--   p_from / p_before   paid on or after / before (the website turns the Johannesburg days into these moments);
--   p_campaign  a campaign id, 'none' for gifts to no campaign, or null for all;
--   p_source    where the gift came from, 'unknown' for none recorded, or null for all;
--   p_search    the cleaned search words (safeSearch); matched, as plain text, inside the first name, last name,
--               organisation name or email shown on the page.
-- The counting is the page's (loadTotals): a paid gift with something left counts what is left, and any part refunds
-- of it count as refunded; a paid gift refunded in full in parts, and a refunded or charged-back gift, is a refund.
--
-- The page falls back to reading the gifts when this function is not there yet (isMissingFunctionNamed), so the code
-- works before and after this migration.

create or replace function public.charity_donation_totals(
  p_charity_id uuid,
  p_status text default null,
  p_from timestamptz default null,
  p_before timestamptz default null,
  p_campaign text default null,
  p_source text default null,
  p_search text default null
)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  with g as (
    select d.donor_id, d.status::text as status, d.amount_cents::bigint as amount,
           coalesce(d.refunded_cents, 0)::bigint as part_refunded,
           greatest(d.amount_cents - coalesce(d.refunded_cents, 0), 0)::bigint as kept
    from public.charity_donations d
    where d.charity_id = p_charity_id
      and (p_status is null or d.status::text = p_status)
      and (p_from is null or d.paid_at >= p_from)
      and (p_before is null or d.paid_at < p_before)
      and (p_campaign is null
           or (p_campaign = 'none' and d.campaign_id is null)
           or (p_campaign <> 'none' and d.campaign_id::text = lower(p_campaign)))
      and (p_source is null
           or (p_source = 'unknown' and d.came_from is null)
           or (p_source <> 'unknown' and d.came_from::text = p_source))
      and (coalesce(p_search, '') = ''
           or d.first_name ilike '%' || regexp_replace(p_search, '([\\%_])', '\\\1', 'g') || '%'
           or d.last_name ilike '%' || regexp_replace(p_search, '([\\%_])', '\\\1', 'g') || '%'
           or d.organisation_name ilike '%' || regexp_replace(p_search, '([\\%_])', '\\\1', 'g') || '%'
           or d.email::text ilike '%' || regexp_replace(p_search, '([\\%_])', '\\\1', 'g') || '%')
  )
  select jsonb_build_object(
    'paid_cents', coalesce(sum(g.kept) filter (where g.status = 'paid' and g.kept > 0), 0),
    'paid_count', count(*) filter (where g.status = 'paid' and g.kept > 0),
    'reversed_cents',
      coalesce(sum(g.part_refunded) filter (where g.status = 'paid' and g.part_refunded > 0), 0)
      + coalesce(sum(g.amount) filter (where g.status in ('refunded', 'charged_back')), 0),
    'reversed_count', count(*) filter (where (g.status = 'paid' and g.part_refunded > 0 and g.kept = 0)
                                         or g.status in ('refunded', 'charged_back')),
    'donor_count', count(distinct g.donor_id) filter (where g.status = 'paid' and g.kept > 0)
  )
  from g;
$$;

revoke execute on function public.charity_donation_totals(uuid, text, timestamptz, timestamptz, text, text, text) from public, anon;
grant execute on function public.charity_donation_totals(uuid, text, timestamptz, timestamptz, text, text, text) to authenticated;
