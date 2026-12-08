-- Security check of 08/12/2026, findings 6 and 7 (Yehuda: "Go", 08/12/2026). Two database functions that anyone could
-- call answered more than they should. Nothing a person sees changes.

-- 6 ---------------------------------------------------------------------------------------------------------
-- campaign_progress took any number of campaign ids from a visitor, so one call could make the database add up every
-- campaign. Only the first 100 ids are read now; the website asks for at most 50 (campaign-queries.ts). Same rules as
-- before for which campaigns may be read.
create or replace function public.campaign_progress(p_campaign_ids uuid[])
returns table (campaign_id uuid, raised_cents bigint, gift_count bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id,
         coalesce(sum(d.amount_cents - d.refunded_cents) filter (where d.status = 'paid'), 0)::bigint,
         count(d.id) filter (where d.status = 'paid' and d.amount_cents > d.refunded_cents)
    from public.campaigns c
    join public.charities ch on ch.id = c.charity_id
    left join public.donations d on d.campaign_id = c.id
   where c.id = any (p_campaign_ids[1:100])
     and ((c.status <> 'draft' and ch.status = 'approved') or public.is_charity_admin(c.charity_id) or public.is_platform_admin())
   group by c.id
$$;

-- 7 ---------------------------------------------------------------------------------------------------------
-- document_is_bank_letter answered "is this file a bank letter?" for any charity's file path, to anyone signed in. It is
-- only used by the charity-documents file rule (20261207000021), where "yes" means "needs bank access". Now only a
-- Givezy admin or that charity's own team (the folder is the charity's id) gets a real answer; anyone else always
-- gets "yes", which in the rule means no access, so nothing is revealed and nothing is opened. CASE keeps the id
-- check before the uuid cast, so an odd path never errors.
create or replace function public.document_is_bank_letter(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when p_path ~ '^[^/]+/bank_confirmation-' then true
           when public.is_platform_admin() then
             exists (select 1 from public.charity_documents d where d.storage_path = p_path and d.document_type = 'bank_confirmation')
           when split_part(p_path, '/', 1) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then true
           when not public.is_charity_admin(split_part(p_path, '/', 1)::uuid) then true
           else exists (select 1 from public.charity_documents d where d.storage_path = p_path and d.document_type = 'bank_confirmation')
         end
$$;

-- Who may call them is unchanged (create or replace keeps the grants); restated so a fresh database matches.
revoke all on function public.campaign_progress(uuid[]) from public;
grant execute on function public.campaign_progress(uuid[]) to anon, authenticated, service_role;
revoke all on function public.document_is_bank_letter(text) from public, anon;
grant execute on function public.document_is_bank_letter(text) to authenticated, service_role;
