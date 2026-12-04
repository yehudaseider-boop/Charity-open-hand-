# Live database guide (written 04/12/2026)

How to make Givezy's **live** Supabase database and fill it, step by step. For Yehuda at his laptop, with a Claude
session doing the technical steps. It sits beside `docs/live-setup-brief.md` (the whole live week: database, Vercel,
domains) and `docs/vercel-settings.md` (every website setting). Where they overlap, they say the same thing; if they
ever disagree, stop and ask.

**Rules for every step**
- Say which database you are on every time: **TEST** (`bodfyjskiwrwxhagtkxt`) or **LIVE**, and how you know.
- Nothing runs on LIVE that hasn't run on TEST first.
- Yehuda's yes before: any cost (Rand first, from a price checked on the day), every database change, anything that
  can't be undone. Do it at the laptop: approval prompts time out on a phone.
- No secrets in chat. Yehuda pastes keys into Supabase, Vercel or GitHub himself.
- Log each step in the team file's Team log, and tick the checklist item it closes with the date.

---

## 1. Before you start

**1.1 Cost and plan** (closes Path to launch (a) 1; "Supabase Pro"; `docs/live-setup-brief.md` step 0)
1. Claude looks up the price of a second Supabase project on the day and gives the Rand cost first (USD in
   brackets, with the rate, date and source). No number is written here on purpose.
2. Yehuda says yes or no.
3. You should see: a clear yes in chat before anything is created.

**1.2 Where it lives**
1. Region: the same as TEST, eu-central-1 (Frankfurt), next to the website's Vercel region (fra1).
2. Organisation: "givezy". Name: "Givezy live".
3. Postgres version: the default offered on the day. TEST is on Postgres 17 (checked 04/12/2026). If the new
   project offers a different major version, stop and ask before going on.

**1.3 The database's language setting must match TEST** (closes part of "Recorded gifts without an email")
TEST: `en_US.UTF-8`, provider ICU, time zone UTC (checked 04/12/2026). The repeat check for gifts recorded without
an email compares names in lower case; a different setting could treat a name like "Şahin" differently from the
website. Right after creating LIVE, Claude runs (read-only):
```
select datcollate, datctype, datlocprovider, current_setting('TimeZone')
from pg_database where datname = current_database();
```
You should see: `en_US.UTF-8`, `en_US.UTF-8`, `i`, `UTC`. Anything else: stop and ask before any migration.

**1.4 Backups** ("Site-down alerts"; decisions.md 19/11/2026)
1. On the Pro plan, daily backups are kept for 7 days (as on TEST; confirm on the day in Database, Backups).
2. Decide whether to add point-in-time recovery (an extra cost: Rand first). To confirm.
3. One practice restore on LIVE before launch is still owed (go-live list).

**1.5 Who has access** (Path to launch (a) 7; "Who holds the keys")
1. Supabase organisation members: Yehuda, plus one second trusted person. Nobody else.
2. Two-step sign-in on every Supabase, Vercel, GitHub and email account.
3. The database password goes into Yehuda's password manager only. Never in chat or in the repository.

**1.6 Signing keys** (`docs/live-setup-brief.md` 1.2)
Keep the new asymmetric signing key (ES256) Supabase makes. The website's token check needs it.

---

## 2. The database changes (migrations)

**2.1 What goes in**
Every file in `supabase/migrations`, in file-name order, from the first (`20261006000001_core_schema.sql`) to the
newest (133 files on 04/12/2026, the newest `20261204000001_recorded_gifts_without_email.sql`). Count them on the
day: `ls supabase/migrations | wc -l`.

**2.2 They work from an empty database: how this is known**
Every push to GitHub runs "Checks", which starts a brand-new local Supabase database (`npm run db:start` in
`.github/workflows/checks.yml`), applies every migration in order from empty, loads the local test data and runs
all the tests. The push of 451970fa (04/12/2026), which includes the newest migration, passed. Check the latest
push is green on the day before starting.

**2.3 Use the repository's files, not TEST's history**
TEST's own list (114 entries on 04/12/2026) does not match the folder (133 files):
- some were applied in parts (for example `recorded_gifts_20261021000002_part1` and `..._part2_guard`), because the
  database tool timed out on long ones;
- some were pasted into the SQL editor and never recorded (`docs/test-site/2026-10-22-no-truncate.sql`,
  `docs/test-site/2026-10-23-paste-once.sql`, the erasure function in `20261020000001`, the removal in
  `20261016000016`);
- TEST's names carry the time they were applied, not the file's number.
TEST's tables and functions are right; only its history is untidy. LIVE starts clean: each file, whole, in order.

**2.4 How to apply them**
1. Claude applies one file at a time with the Supabase database tool, named exactly as the file without `.sql`
   (for example `20261006000001_core_schema`), so LIVE's history matches the folder.
2. Batches of about ten, with Yehuda's yes for each batch (closes Path to launch (a) 2).
3. After each file: it says success. Stop at the first error, change nothing else, and report the file and the
   message.
4. If the tool times out or asks for an approval it can't show (it did on TEST for long files and for files that
   delete something), Yehuda pastes that one file into Supabase, SQL Editor, New query, and presses Run. Then
   Claude checks the objects it makes exist, and notes in the log that this file was pasted.
5. Another way, to confirm with Yehuda first: the Supabase command-line tool on his laptop (`supabase link`, then
   `supabase db push`) applies the folder in one go and records exact names. It needs the CLI installed and the
   database password typed on his screen.
6. Don't use `docs/test-site/setup-database.sql` for LIVE: it stops at `20261106000001` and is for a new TEST
   project. If it is ever wanted, rebuild it first with `bash scripts/build-setup-sql.sh`.
7. At the end, compare: LIVE's list of applied migrations against the folder, one for one.

**2.5 Files with something to know**
- **No migration loads sample or test data.** Sample charities, donors and gifts come only from `scripts/seed.ts`,
  which refuses any database that isn't local. Never run it against LIVE. Causes and charities are added through
  Admin once the live site works.
- Some migrations correct rows that existed on TEST at the time (for example `20261016000008_giving_labels`,
  `20261102000003_profile_email_backfill...`, `20261110000011_more_journeys`, `20261123000001_s18a_approval_periods`).
  On an empty LIVE they change nothing. That is expected.
- `20261016000015_group_challenges` and `20261016000016_remove_group_challenges`: run both, in order (added, then
  removed).
- `20261006000002_row_level_security` and `20261202000002_gift_proofs` make the four storage buckets
  (`charity-public`, `charity-documents`, `receipts`, `gift-proofs`) with their size and file-type limits. No bucket
  is made by hand.
- `20261124000012_refuse_password_sessions` adds the password guard function. It only works once switched on in
  the dashboard (step 3.1).
- `20261124000001_email_fingerprints_keyed`: needs the live site's `ENCRYPTION_KEY` in Vercel before the site points
  at LIVE (step 3.4). Nothing to convert on an empty database; leave `FINGERPRINT_CONVERT` unset at first (to
  confirm with the checklist's "Keyed email fingerprints" items).
- `20261204000001_recorded_gifts_without_email`: needs the language setting from step 1.3.

---

## 3. Everything outside the migrations

**3.1 Sign-in settings** (Path to launch (a) 6; the two "BLOCKING" items in B; "Session token lifetime";
"Supabase's own sign-in limits"). Read TEST's settings first; `supabase/config.toml` shows the intended values.
1. Authentication, Sign In / Providers, Email: email on, "Confirm email" on, "Secure email change" on.
2. Email code: 8 digits, lasts 10 minutes (`otp_length = 8`, `otp_expiry = 600`).
3. Authentication, Hooks, Customize Access Token: Postgres function `public.refuse_password_sessions`.
   Do it on TEST first and check (code sign-in works; a password sign-up is refused), then LIVE.
4. Authentication, Sessions, Access Tokens: 900 seconds (TEST has 900 since 23/11/2026).
5. Authentication, Rate Limits: emails sent, code checks and second-step checks as low as a real donor needs.
   Numbers to agree with Yehuda on the day (to confirm; `config.toml` has the local values).
6. Authentication, URL Configuration: Site URL `https://givezy.co.za`; redirect list with exact addresses only:
   `https://givezy.co.za/**` and `nedivlev://auth`. Never `https://*.vercel.app/**`.
7. Email templates: paste `supabase/templates/sign-in.html` into Magic Link and Confirm signup, subject "Your
   Givezy sign-in code" (the code, not only a link).
8. Custom email sending (SMTP) through Givezy's email service, so codes reach anyone. Blocked until the email
   service and the domain's SPF, DKIM and DMARC records are ready.
9. Two-step sign-in (authenticator app) on, as on TEST.
You should see: each setting matching TEST, except the addresses.

**3.2 Scheduled jobs** (none are in the database)
Vercel runs them (`vercel.json`): `/api/jobs/daily`, `/api/jobs/monthly-giving` (every hour), `/api/jobs/nightly`.
They need `CRON_SECRET` on the live Vercel project. Known risk: with the coming-soon page on, `/api/...` may answer
"not found" on the live address ("Daily job while the coming-soon page is on"). Run the daily job once from Vercel,
Cron Jobs, and check it answers 200.

**3.3 Payment provider webhook**
One route serves every provider: `/api/webhooks/<provider>` (for Stitch, `https://givezy.co.za/api/webhooks/stitch`).
Set up only when Stitch has passed testing and Yehuda says go. Its secret goes into Vercel by Yehuda. Not before.

**3.4 Website settings for LIVE (names only)** (`docs/vercel-settings.md`, "The live site later")
Set on the live Vercel project before it points at LIVE:
- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`: LIVE's.
- `ENCRYPTION_KEY`: **new**, never TEST's. Yehuda keeps a backup copy: losing or changing it makes bank, ID and tax
  numbers and every opt-out unreadable.
- `CRON_SECRET` (new), `SITE_URL=https://givezy.co.za`, `CLIENT_IP_HEADER=x-real-ip`,
  `COMING_SOON_HOSTS=givezy.co.za` (until launch day).
- Not on LIVE: `TEST_GATEWAY_SECRET`, `ALLOW_TEST_GATEWAY`, `EMAIL_ALLOWLIST`, `PAYSTACK_SPLITS`.
- Leave unset until each is decided: payment settings, email settings, `APP_GIVING` (off: the app sends donors to
  the website, 04/12/2026), `SAVED_CARDS`, `RECEIPTS_ENABLED`, `RECEIPT_WORDING_CONFIRMED`, `CHARITY_SIGNUP`,
  `FINGERPRINT_CONVERT`, the Givy settings.

---

## 4. Checks after

1. **Security advisor** (Supabase, Advisors, Security). Only the items TEST has today (04/12/2026) may appear:
   - "RLS enabled, no policy" on `charity_bank_checks`, `charity_thank_you_recipients`, `donation_refunds`,
     `monthly_card_updates` (server-only tables, on purpose);
   - "Security definer view" on `charity_donations`, `charity_receipts`, `charity_receipt_donations`;
   - "Extension in public": `citext`;
   - security-definer functions callable by signed-in people (20 on TEST) and three by anyone
     (`campaign_progress`, `is_charity_admin`, `is_platform_admin`).
   Anything new: stop and report. Then the performance advisor, compared with TEST in the same way.
2. **Row-level security on every table.** Claude runs:
   ```
   select count(*) as tables, count(*) filter (where not rowsecurity) as without
   from pg_tables where schemaname = 'public';
   ```
   You should see: `without` = 0, and `tables` the same as TEST (75 on 04/12/2026).
3. **The same shape as TEST.** Storage buckets: `charity-documents, charity-public, gift-proofs, receipts`.
   Extensions include `citext`, `pgcrypto` and `unaccent`.
4. **Smoke run, nothing real** (while the coming-soon page is on, through the way into Admin agreed with Yehuda):
   `/api/health` says ok and reaches LIVE; sign in with an emailed code; add one cause in Admin; delete nothing.
   No test charities, donors or gifts on LIVE. Real payments wait for Stitch (section C of the go-live list).
5. **Log it**: the team log line names LIVE, the number of migrations applied, any file pasted by hand, the advisor
   result, and what's next.

---

## 5. Order against the website

1. LIVE project created and checked (1.3).
2. All migrations applied and compared (2.4).
3. Sign-in settings done (3.1), the password guard checked on TEST and then on LIVE.
4. Checks in section 4 green.
5. Only then: the live Vercel project's settings (3.4), with the coming-soon page still on.
6. Domains move with Yehuda watching (`docs/live-setup-brief.md` step 3).
7. From then on, every new migration goes on TEST, then LIVE, **before** the code that needs it is released (each
   with its own yes). A migration a change depends on says so in its header and in the go-live list.

**Unclear, to settle with Yehuda:** the launch day (only "January 2027"); point-in-time recovery or not; the exact
sign-in rate limits; how Admin is reached on LIVE while the coming-soon page is on.
