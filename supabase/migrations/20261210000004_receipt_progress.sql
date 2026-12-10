-- Givezy: s18A receipt progress is counted in the database (10/12/2026).
--
-- The charity's s18A receipts page ("Who has a receipt") and Givy's receipts answer read every paid gift that asked for
-- an s18A receipt (about 33 000 on the load-test charity, 1 000 at a time) and every gift on an issued receipt, on
-- every view, and counted them in JavaScript (src/lib/charity/insights.ts receiptProgress; the assistant's receipts()).
-- Two views a second of one very large charity ran the website out of database connections (docs/load-test.md, local
-- runs of 03/12 and 10/12/2026). This function gives the same figures, one row per tax year, as one small answer.
--
-- The rules are the JavaScript's:
--   * a gift counts when it is paid, asked for an s18A receipt, has a tax year, and has something left after part
--     refunds (countsAsGift), for what is left (leftCents: amount less part refunds, never below 0);
--   * it is on a receipt when an issued s18A receipt of this charity lists it;
--   * per tax year: donors who asked; of those, donors with every such gift on an issued receipt; the cents not on an
--     issued receipt yet; and, for Givy, the number of such gifts, how many are on an issued receipt, and their cents.
-- Newest year first. Which year is still running is worked out on the website (src/config/platform.ts), not here.
--
-- Who may ask: exactly who may read the charity's gifts through charity_donations (20261119000001) and the annual
-- report (charity_report_summary, 20261124000011): someone on the charity's team, or a Givezy admin, each with the
-- second step done. Same security definer, search_path, refusal and grants.
--
-- The page and Givy fall back to reading the gifts when this function is not there yet (isMissingFunctionNamed), so
-- the code works before and after this migration.

create or replace function public.charity_receipt_progress(p_charity_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  if not (public.is_charity_admin(p_charity_id) or public.is_platform_admin()) then
    raise exception 'Not allowed';
  end if;

  -- The gifts on this charity's issued receipts, found once and joined, not looked up gift by gift (review, 10/12/2026).
  with on_issued as materialized (
    select distinct rd.donation_id
    from public.s18a_receipts r join public.s18a_receipt_donations rd on rd.receipt_id = r.id
    where r.charity_id = p_charity_id and r.status = 'issued'
  ), g as materialized (
    select d.id, d.donor_id, d.tax_year as ty,
           greatest(d.amount_cents - coalesce(d.refunded_cents, 0), 0) as kept,
           (oi.donation_id is not null) as issued
    from public.donations d
    left join on_issued oi on oi.donation_id = d.id
    where d.charity_id = p_charity_id and d.status = 'paid' and d.wants_18a is true and d.tax_year is not null
  ), counted as (
    select * from g where g.kept > 0
  ), per_year as (
    select c.ty,
           count(distinct c.donor_id) as donors,
           count(distinct c.donor_id) filter (where not c.issued) as donors_waiting,
           coalesce(sum(c.kept) filter (where not c.issued), 0)::bigint as waiting_cents,
           count(*) as gifts,
           count(*) filter (where c.issued) as gifts_on_issued,
           sum(c.kept)::bigint as cents
    from counted c
    group by c.ty
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'tax_year', p.ty,
           'donors', p.donors,
           'receipted', p.donors - p.donors_waiting,
           'waiting_cents', p.waiting_cents,
           'gifts', p.gifts,
           'gifts_on_issued', p.gifts_on_issued,
           'cents', p.cents
         ) order by p.ty desc), '[]'::jsonb)
    into v_result
    from per_year p;
  return v_result;
end;
$$;

revoke execute on function public.charity_receipt_progress(uuid) from public, anon;
grant execute on function public.charity_receipt_progress(uuid) to authenticated;
