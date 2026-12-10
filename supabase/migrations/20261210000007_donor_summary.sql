-- Givezy: the Overview's donor figures worked out in the database (10/12/2026).
--
-- The charity Overview showed the number of donors and gifts, the donor groups (new, coming back, gave once, lapsed),
-- the top five donors and the new donors still to thank. It read the whole donor list for that on every view
-- (charity_donor_list_all: 2 948 donors for the load-test charity, up to 20 000 for a very large one) and worked the
-- figures out on the website. This function gives just the figures and the few donors shown.
--
-- It runs as the person asking (security invoker) and reads public.charity_donor_list, the same function the donor list
-- comes from: that function checks the person may see this charity's donors and hides emails and phone numbers from a
-- team member whose role may not see them. So nothing here can show more, or other, than the list did. No new access
-- rule.
--
-- The rules are the website's (src/lib/charity/insights.ts donorGroup and topDonors, this-week-store newDonorsToThank):
--   lapsed:  more than p_lapsed_days days since the last gift;
--   new:     otherwise, the first gift within p_new_days days;
--   repeat:  otherwise, two gifts or more; once: otherwise.
--   top:     the most given in total, then the most gifts, then the latest gift (then the donor id, the list's own last
--            tie-break), p_top of them, as full rows.
--   recent:  donors whose first gift is on or after p_recent_since (the "new donors to thank" window, 7 days), as full
--            rows; the website still checks each one's email and whether they were thanked or asked to stop.
-- Time differences are counted in seconds, as the website counts them in milliseconds.
--
-- The page falls back to reading the whole list when this function is not there yet (isMissingFunctionNamed), so the
-- code works before and after this migration.

create or replace function public.charity_donor_summary(
  p_charity_id uuid,
  p_now timestamptz,
  p_lapsed_days integer,
  p_new_days integer,
  p_recent_since timestamptz,
  p_top integer default 5
)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  with l as materialized (
    select x.*,
      case
        when extract(epoch from (p_now - x.last_paid_at)) > p_lapsed_days::numeric * 86400 then 'lapsed'
        when extract(epoch from (p_now - x.first_paid_at)) <= p_new_days::numeric * 86400 then 'new'
        when x.donation_count >= 2 then 'repeat'
        else 'once'
      end as grp
    from public.charity_donor_list(p_charity_id) x
  )
  select jsonb_build_object(
    'donor_count', (select count(*) from l),
    'gift_count', (select coalesce(sum(l.donation_count), 0) from l),
    'groups', jsonb_build_object(
      'new', (select count(*) from l where l.grp = 'new'),
      'repeat', (select count(*) from l where l.grp = 'repeat'),
      'once', (select count(*) from l where l.grp = 'once'),
      'lapsed', (select count(*) from l where l.grp = 'lapsed')
    ),
    'top', (
      select coalesce(jsonb_agg(to_jsonb(t) - 'grp' order by t.total_cents desc, t.donation_count desc, t.last_paid_at desc, t.donor_id), '[]'::jsonb)
      from (select * from l order by l.total_cents desc, l.donation_count desc, l.last_paid_at desc, l.donor_id limit greatest(p_top, 0)) t
    ),
    'recent', (
      select coalesce(jsonb_agg(to_jsonb(r) - 'grp' order by r.first_paid_at desc, r.donor_id), '[]'::jsonb)
      from l r where r.first_paid_at >= p_recent_since
    )
  );
$$;

revoke execute on function public.charity_donor_summary(uuid, timestamptz, integer, integer, timestamptz, integer) from public, anon;
grant execute on function public.charity_donor_summary(uuid, timestamptz, integer, integer, timestamptz, integer) to authenticated;
