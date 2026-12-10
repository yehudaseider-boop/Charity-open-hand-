-- Givezy: the Overview's "where gifts came from" is counted in the database (10/12/2026).
--
-- The charity Overview shows where this tax year's paid gifts came from (website, app, shared link and so on). It read
-- one row per paid gift of the tax year, 1 000 at a time, on every view: about 19 000 rows for the load-test charity
-- (docs/load-test.md). This function gives one count per source instead.
--
-- It runs as the person asking (security invoker) and reads public.charity_donations, the very rows the page read, so
-- it can never see more than they could: the view only shows a charity's gifts to someone on its team with the second
-- step done, or a Givezy admin. No new access rule.
--
-- The counting is the page's (loadGiftSources): a paid gift, paid in [p_from, p_to), with something left after part
-- refunds. A gift refunded in full in parts is not one. came_from is given as stored (null when not recorded); the
-- website turns unknown or missing ones into "Not known" (giftSourceCounts).
--
-- The page falls back to reading the gifts when this function is not there yet (isMissingFunctionNamed), so the code
-- works before and after this migration.

create or replace function public.charity_gift_sources(p_charity_id uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('came_from', s.came_from, 'count', s.n) order by s.came_from nulls last), '[]'::jsonb)
  from (
    select d.came_from::text as came_from, count(*) as n
    from public.charity_donations d
    where d.charity_id = p_charity_id
      and d.status = 'paid'
      and d.paid_at >= p_from
      and d.paid_at < p_to
      and d.amount_cents - coalesce(d.refunded_cents, 0) > 0
    group by d.came_from
  ) s;
$$;

revoke execute on function public.charity_gift_sources(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.charity_gift_sources(uuid, timestamptz, timestamptz) to authenticated;
