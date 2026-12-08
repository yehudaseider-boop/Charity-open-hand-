-- Givezy: each journey email's log row says which picture the email carried (07/12/2026).
--
-- The nightly sweep of unused journey pictures (src/lib/charity/journey-picture-sweep.ts) keeps any picture that may
-- be in a donor's inbox. The send log (charity_journey_sends, 20261110000007_donor_journey.sql) didn't say which
-- picture an email had, so the sweep kept every picture older than the charity's latest journey email, and a busy
-- charity's old pictures were never cleaned. From now the daily run writes the picture on the log row when it logs the
-- email, just before it goes:
--
-- - image_path: the picture's file (charity-public/<charity id>/journey-<uuid>.<ext>, the same file the email loads);
-- - '' (empty): the email had no picture;
-- - null: not recorded (emails logged before this ran, or by older website code). The sweep treats these as before:
--   any picture uploaded before such an email may be in it, and is kept.
--
-- The file name must be one the website made, in this charity's own folder, as on charity_journey_steps
-- (20261123000008_journey_pictures.sql), which is where the run copies it from.
--
-- Nothing else changes: row-level security stays on with no policies, nothing is granted to anon or authenticated
-- (the table's grants were revoked when it was made, and a new column adds none), and the account export reads its
-- own named columns only. Service role only, as before.
--
-- Safe before or after the website code that uses it: the older code never writes the column (its rows stay null),
-- and the newer code logs the email without the column, as before, until this has run.

alter table public.charity_journey_sends add column if not exists image_path text;

alter table public.charity_journey_sends drop constraint if exists journey_send_picture;
alter table public.charity_journey_sends
  add constraint journey_send_picture check (
    image_path is null
    or image_path = ''
    or image_path ~ ('^' || charity_id::text || '/journey-[0-9a-f-]{36}\.(jpg|png|webp)$')
  );

comment on column public.charity_journey_sends.image_path is
  'The picture this journey email carried (charity-public path); empty when it had none; null when not recorded (logged before 07/12/2026).';
