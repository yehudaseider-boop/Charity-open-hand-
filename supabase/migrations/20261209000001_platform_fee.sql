-- Givezy's cut of each gift (Yehuda, 09/12/2026), built switched off (src/config/platform.ts, platformFee.on).
--
-- 1. charities.is_founding: the first 10 founding charities pay no cut, for life. Set only by a Givezy admin
--    (Admin, the charity's page, audited): charities' own column grants for updates don't include it.
-- 2. donations.givezy_cut_cents: Givezy's cut, taken OUT of amount_cents (the gift), never added on top. So the
--    total is unchanged (split_adds_up still holds) and the charity's line is amount - cut + card charge cover.
--    Fixed once the gift is written: a later change of rate or founding mark never changes a gift already started.
--    platform_fee_cents (a fee added on top of the gift, from the first design) stays 0.
-- Safe to run again (live may get it after a part-run).

alter table public.charities add column if not exists is_founding boolean not null default false;

alter table public.donations add column if not exists givezy_cut_cents bigint not null default 0;
alter table public.donations drop constraint if exists givezy_cut_within_gift;
alter table public.donations add constraint givezy_cut_within_gift
  check (givezy_cut_cents >= 0 and givezy_cut_cents < amount_cents);

create or replace function public.donations_cut_is_fixed()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.givezy_cut_cents is distinct from old.givezy_cut_cents then
    raise exception 'Givezy''s cut on a donation cannot change once it is written';
  end if;
  return new;
end;
$$;

drop trigger if exists donations_cut_is_fixed on public.donations;
create trigger donations_cut_is_fixed before update of givezy_cut_cents on public.donations
  for each row execute function public.donations_cut_is_fixed();

revoke execute on function public.donations_cut_is_fixed() from public, anon, authenticated;
