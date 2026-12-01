-- The Donors list in one trip (01/12/2026, Yehuda: every dashboard page under 2.5 s; "Go").
--
-- The database's API answers at most 1 000 rows a request, so the Donors page read a charity's list in up to three
-- trips, one waiting on another (2 000 to 3 000 donors: the first 1 000 with a count, then the rest, then a check
-- for more when the last batch was full), and each trip worked the whole list out again. Across four end-to-end runs
-- Donors was the one page over 2.5 s (2.78 s once, 3 000 donors). This gives the same rows as one value, in the order
-- the page uses, so the page needs one trip.
--
-- It only reads charity_donor_list, so it is exactly as private: that function checks the person may manage the
-- charity (else "Not allowed") and leaves out email and phone for roles that may not see them. Security invoker
-- (runs as the signed-in person, with no powers of its own), signed-in people only, as charity_donor_list.

create or replace function public.charity_donor_list_all(p_charity_id uuid)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(l) order by l.total_cents desc, l.last_paid_at desc, l.donor_id), '[]'::jsonb)
  from public.charity_donor_list(p_charity_id) l
$$;

revoke execute on function public.charity_donor_list_all(uuid) from public, anon;
grant execute on function public.charity_donor_list_all(uuid) to authenticated;
