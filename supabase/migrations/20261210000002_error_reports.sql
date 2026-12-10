-- Our own crash reports (hardening weeks 3-4, decided 10/12/2026: build our own rather than pay for a service).
--
-- One row per kind of error, counted each time it happens again, so a page failing a thousand times is one row with
-- a count, not a thousand. Filled only by the server (src/lib/ops/crash-report.ts) from three places: the server's
-- own request errors, the website's error pages and the phone app's error screens. Personal details are taken out
-- before a row is written (no names, emails, phone, ID, tax or card numbers), and only Givezy admins read it, through
-- the server. Rows not seen for 90 days are deleted by the nightly checks.

create table public.error_reports (
  id uuid primary key default gen_random_uuid(),
  fingerprint text not null unique check (char_length(fingerprint) between 8 and 64),
  source text not null check (source in ('server', 'website', 'app')),
  name text not null check (char_length(name) between 1 and 100),
  message text not null check (char_length(message) between 1 and 500),
  stack text check (char_length(stack) <= 4000),
  where_seen text check (char_length(where_seen) <= 300),
  release text check (char_length(release) <= 64),
  times integer not null default 1 check (times >= 1),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  alerted_at timestamptz
);

create index error_reports_last_seen on public.error_reports (last_seen_at desc);

alter table public.error_reports enable row level security;
-- No policies: browsers can't read or write it. The server uses the service role.
revoke all on public.error_reports from anon, authenticated;

-- Records one error: a new kind is added, a known one counted. Returns 'new' only when the team should be told
-- now: a kind never seen before, while fewer than 10 such emails went out in the last hour (so a bad deploy that
-- breaks many pages at once sends 10 emails, not hundreds; the rest still show in Admin and the daily email).
-- Stops adding new kinds past a cap (counting known ones carries on), so a flood of junk can't fill the table.
-- Reports from the server itself and those sent from browsers and the app (which anyone can make up) have separate caps
-- and separate email limits, so junk sent from outside can never hide a real server error (review 10/12/2026).
create or replace function public.record_error_report(
  p_fingerprint text,
  p_source text,
  p_name text,
  p_message text,
  p_stack text,
  p_where text,
  p_release text
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  found_id uuid;
  is_server boolean := p_source = 'server';
  cap integer := 500;
begin
  if is_server then
    cap := 2000;
  end if;
  update public.error_reports
     set times = least(times, 2000000000) + 1, last_seen_at = now()
   where fingerprint = p_fingerprint
  returning id into found_id;
  if found_id is not null then
    return 'seen';
  end if;
  if (select count(*) from public.error_reports where (source = 'server') = is_server) >= cap then
    return 'full';
  end if;
  insert into public.error_reports (fingerprint, source, name, message, stack, where_seen, release)
  values (p_fingerprint, p_source, p_name, p_message, p_stack, p_where, p_release)
  on conflict (fingerprint) do update set times = least(public.error_reports.times, 2000000000) + 1, last_seen_at = now()
  returning id into found_id;
  -- At most 10 "something new broke" emails an hour.
  if (select count(*) from public.error_reports
      where alerted_at > now() - interval '1 hour' and (source = 'server') = is_server) >= 10 then
    return 'quiet';
  end if;
  update public.error_reports set alerted_at = now() where id = found_id and alerted_at is null;
  if not found then
    return 'seen'; -- another server added it at the same moment and tells the team
  end if;
  return 'new';
end $$;

revoke execute on function public.record_error_report(text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_error_report(text, text, text, text, text, text, text) to service_role;
