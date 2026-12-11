# Load test for the busy times

Built 24/11/2026. **Not yet run.** It needs Yehuda's go (the cost and a target). The script is `scripts/loadtest/run.mjs`. It uses plain Node and no packages (k6 is not on npm and could not be downloaded here, so the script does the same job with Node 22).

It sends many pretend donors at a **test** site and reports how many requests failed and how slow they were. It never makes a real payment and refuses to run against givezy.co.za.

## Local run, 10/12/2026 evening (after the database counting)

The same machine, build, seed (20 000 made-up donors, 100 000 paid gifts, 33 333 asking for an s18A receipt) and
settings as the morning run below (dashboard scenario over the same six pages, 120 seconds, 10-second ramp), after
migrations `20261210000004` to `07` and the one-donor read. Local database only, reset afterwards; not the real site.

| | Morning | Evening |
|---|---|---|
| Overview, one person | 1.7 s | 1.2 to 1.3 s |
| Donations, one person | 2.9 s | 0.5 s |
| Donors, one person | 1.0 s | 1.0 to 1.2 s |
| s18A receipts, one person | 2.7 s | 2.2 to 3.0 s |
| Monthly / Report, one person | 0.1 s / 0.3 s | 0.1 to 0.2 s / 0.3 to 0.5 s |
| One page a second: failed | 4 of 115 (3.5%) | 0 of 115 |
| One page a second: middle / 95 in 100 within | 4.4 s / 20.8 s | 0.68 s / 3.4 s |
| Two pages a second: failed | 55% | 1 of 230 (0.4%) |
| Two pages a second: middle / 95 in 100 within | 18 s / 30 s (timeouts) | 0.79 s / 3.3 s |

- No "timed out acquiring connection" errors, and no page shown "not found" or sent to sign in. The one failure was
  this machine's small database shared memory (/dev/shm, 64 MB), as in the morning; the crash report recorded it once.
- **Still the slowest:** the s18A receipts page (about 2.5 s for one person) and the Donors page (about 1 s; its donor
  list read took about 0.8 s, up to 2.2 s under load). The Donors page filters and pages the whole list on the website;
  moving that into the database is a larger change, for later. Not tried: three pages a second or more.
- **Update 11/12/2026: the s18A receipts page now takes about 0.9 s** (0.84 to 1.17 s over several loads, was 2.3 s),
  same made-up charity, one person, local. It read the donors' names in a second pass, 200 gifts at a time one after
  another (about 60 reads for 12 000 gifts), and read each tax year's gifts 1 000 at a time one after another. Names now
  come with the gifts, and the pages are read four at a time. The page shows exactly the same as before (compared
  line for line). The Donors page stays at about 1 s on purpose: about half of that is the database building the donor
  list, and moving the filtering into the database is a bigger change than the gain is worth before launch. One more
  step if needed later: an index for paid gifts asking for an s18A receipt (a database change, needs Yehuda's go).

## Local run, 10/12/2026 (my own copy again, after fixes)

**Still not a measure of the real site:** the same small machine, a production build and the local database, with the
seed charity made as big as on 03/12 (20 000 made-up donors, 100 000 paid gifts over three tax years, a third asking for
an s18A receipt, the mandate dated 01/09/2025; every address at example.invalid; local database only, reset afterwards).

- **The script now counts broken pages.** A page that answers 200 but broke while it was sent, was cut off, or holds a
  redirect or "not found" inside it is a failure, by kind (`pageProblem` in `scripts/loadtest/lib.mjs`). Checked against
  real pages from this build: a page broken on purpose (a view renamed for a moment) was found; it showed only as
  `E{"digest":"..."}` in the page's data, not as React's `data-dgst`, so a check for `data-dgst` alone would have missed it.
  The 03/12 run also wasn't signed in properly: the Terms step redirects after the page has started, which answers 200.
- **s18A receipts page: 340 KB (was 20 MB).** The lists of gifts left off a receipt or missing details show the first
  100 by name; the counts and totals above them still cover every gift, and the line under the list points to the paid
  donations download for every gift.
- **One person at a time:** overview 1.7 s, Donations 2.9 s, Donors 1.0 s, s18A receipts 2.7 s, Monthly 0.1 s, Report 0.3 s.
- **One page a second:** 115 requests, 4 failed (3.5%), middle time 4.4 s, 95 in 100 within 20.8 s. The failures were the
  local database container's small shared memory ("No space left on device" on /dev/shm), a limit of this machine.
- **Two pages a second:** 230 requests, 55% failed, middle time 18 s: the website's database connections ran out ("Timed
  out acquiring connection from connection pool"), as on 03/12. The first run also showed 4 pages "not found" and 2 sent
  to sign in: a busy database was read as "not your charity" or "signed out". Fixed the same day (below); the re-run had
  no "not found" or sign-in pages, only the error screen with Try again and 30-second timeouts.
- **Fixed after this run:** the dashboard's access check, the sign-in check (Supabase's sign-in service busy, out of
  reach or asking us to slow down, or the token not checked in time), the two download checks, the Give button, adding
  s18A details after paying and Givy now say "try again" when the database or sign-in service doesn't answer, never
  "not found", "not available to you" or "sign in again" (the Give button: "nothing was charged", with what was typed
  kept); a check that couldn't finish still never lets anyone in.
- **Still slow, not fixed yet:** the overview, Donations and s18A receipts pages read every s18A gift (here 33 000) on
  every view to count progress. The fix is to count in the database (a new database function, so a migration on TEST
  with Yehuda's go). Until then, many people opening these pages at once for one very large charity will be slow.
  **Update 10/12/2026:** the s18A receipts page's "Who has a receipt" and Givy's receipts answer now count in the
  database (`charity_receipt_progress`, migration `20261210000004`; the page reads the gifts as before until it is
  applied). Locally it answers in about 60 ms for 100 000 made-up gifts (33 000 asking for a receipt). On a closer read, the overview and Donations pages don't count s18A gifts; their slowness comes from other
  whole-list reads (every gift's status and amount, and every monthly gift's donor). Those are the next to move into
  the database, and the local run should be repeated after both. **Update 10/12/2026 (later):** the Donations page's
  totals now add up in the database too (`charity_donation_totals`, migration `20261210000005`; about 140 ms locally
  for 100 000 made-up gifts), and so does the overview's "where gifts came from" (`charity_gift_sources`, migration
  `20261210000006`; about 63 ms locally for 100 000). The overview's donor figures now come from the database too (`charity_donor_summary`, migration `20261210000007`: an
  answer of about 1.8 KB instead of the whole list, about 1.1 MB for 3 000 donors). A single donor's page and its actions
  now ask for that one donor (one row instead of the list). The Overview's monthly donations stay as they are on purpose
  (one row per monthly donation: 400 for the load-test charity).
- **Our own crash reports worked under load:** each new kind of error was recorded once, counted after that, and an alert
  was written for it (printed on this machine, which sends no email).

## Local run, 03/12/2026 (my own copy, not the test site)

**Not a measure of the real site.** A production build of the website and the local database on one small machine (4
processors), with one made-up charity of 20 000 donors and 100 000 gifts over three tax years. The hosting and Supabase's
servers behave differently, so the times here only show which pages slow down first as gifts pile up.

- **One person at a time:** s18A receipts 4.5 to 5.5 s; Donations about 3 s; Overview about 2 s; Donors under 1 s;
  Monthly and Report under 0.4 s.
- **Two page views a second (dashboard scenario):** the site could not keep up: half the pages took over 19 s, and the
  database's connection pool ran out ("Timed out acquiring connection from connection pool" in the log).
- **The script said "0 failed" while pages were failing.** A page that hits a database error after it has started
  sending still answers 200, so the script counted it as a success. Count errors from the server log (or the hosting's
  logs) until the script reads the page itself.
- **The s18A receipts page was 20 MB.** It lists every gift left off a receipt, one line each (here 24 000 gifts paid
  before the charity's mandate was signed), with no limit. A charity that took gifts for a year before its s18A mandate
  would see this.
- **Why the receipts and Donations pages are slow:** to count progress they read every matching gift into the website,
  1 000 at a time (here about 33 000 gifts asking for an s18A receipt), on every page view.
- **Checkout and payment confirmations were not tested:** the stand-in payment gateway is refused in a production build
  (on purpose), so every checkout start was refused here. Test those on the test site.

## What each scenario tests

| Scenario | What it does | What it shows |
|---|---|---|
| `checkout` | Starts a gift through `/api/app/checkout` (a new pretend donor each time), then stops. It never opens the payment page. | Whether many donors can start a gift at once: the website, the database and the "too many attempts" limits. |
| `webhook` | Sends signed "payment succeeded" receipts to `/api/webhooks/test`, the way the stand-in gateway does, for gifts the run just started (a made-up reference if none is waiting). | Whether a burst of payment confirmations is stored once and marks gifts paid without errors. |
| `dashboard` | Signed-in charity user opens the dashboard, donations, donors, receipts, monthly and report pages. | The speed of the charity pages with many gifts in the database. |
| `receipts` | Opens the charity and Givezy admin s18A receipts pages. | The speed of the lists used on the receipt run. |
| `busy` | A mix: 30% checkout, 20% webhook, 50% dashboard. | Everything together, like a campaign day. |

**What this cannot test.** The s18A receipt run itself (approve, sign off, make the PDFs, email) is not a web address the script can call. It is a person's sign-off in Admin and `npm run receipts -- <year> --finish`. Time that by hand on the test site once the test database holds a realistic number of receipts, and write the time here. The `receipts` scenario only covers the pages around it.

## Before a run: what the test site needs

- The **test site** only: a copy with a **test** database holding no real donors, `PAYMENT_GATEWAY=test`, `APP_GIVING=yes` and `TEST_GATEWAY_SECRET` set. The script stops at once if checkout hands back anything other than the stand-in test payment page.
- The run **records real rows** (pending gifts, gateway events) in that test database. Clean it afterwards.
- A signed-in charity user on the test site and its session cookie, plus the charity's slug and id. Use the "Load test charity (made-up data)" already on the TEST project (`load-test-charity`, added 19/11/2026) so the pages have many gifts. (Updated 02/12/2026: this used to say `npm run db:seed`, which only fills a local database with a few test charities; never run it against the test site's database.)
- **The site's own limits will bite.** One email may start 5 gifts in 10 minutes and one address 30 in 10 minutes (`src/lib/donations/checkout.ts`). The script uses a new email each time, but one machine is one address. Expect `rate_limited` in the checkout results. Either run from several machines, or raise the address limit **on the test site only** for the run. Do not change the live limits.
- Secrets are read from the environment, never from a file: `TEST_GATEWAY_SECRET` and `LOADTEST_COOKIE`.
- `--base-url` must be exactly the test site's own `SITE_URL` (the stand-in payment page is built from it; any other address and every checkout stops the run, safely).
- `EMAIL_ALLOWLIST` set on the test site, so the pretend donors' thank-you and receipt emails are skipped rather than bounced.
- **Never** the live site's own Vercel addresses (`*.vercel.app` of the live project) either: they reach the live database just as givezy.co.za does. Only givezy.co.za is refused by the script itself; the rest rests on the allow list and the approval below.
- The receipts scenario reads the charity's own receipt page only (a charity user's cookie cannot open Givezy's admin pages).

## How to run

```
export TEST_GATEWAY_SECRET=...   # the test site's value
export LOADTEST_COOKIE='...'     # a signed-in test charity user's cookie
node scripts/loadtest/run.mjs --base-url https://<test-site> --allow-host <test-site-host> \
  --approved-by "Yehuda, dd/mm/yyyy" --scenario busy --rate 10 --duration 10m --ramp 2m \
  --charity-slug <slug> --charity-id <uuid> \
  --max-error-pct <n> --max-p95-ms <n> --json result.json
```

Add `--dry-run` first: it checks everything and sends nothing. The script refuses without `--base-url`, refuses any host not given with `--allow-host`, refuses givezy.co.za, and refuses a rate above `--max-rate` (50 unless raised on purpose). It ramps up over `--ramp`, holds the target, then prints the numbers.

## Numbers to watch

1. **Error rate** (failed requests as a percent, by scenario). The script prints it.
2. **p95 time** (95 of 100 requests were at least this fast, in milliseconds). The script prints it, with p50, p99 and the slowest.
3. **Database connections.** The script cannot see them. Watch the test project's database connections and CPU in the Supabase dashboard (Reports, Database) during the run, and write down the highest number against the plan's limit. A connection count near the limit is a fail even if every request succeeded.
4. **The hosting dashboard** for the same window: function errors, timeouts (the daily job is allowed 60 seconds), and usage.
5. The script also says if it had to **drop requests** because over 1000 were waiting (the site is not keeping up).

## Pass and fail (placeholders: Yehuda to confirm)

These are starting points to talk about, **not decisions and not facts about what Givezy can handle**. Nothing passes or fails until Yehuda sets them: the script says "not set" for any limit not given. The verdict (on screen and in the saved file) is "pass" only when both the error-rate and the p95 limits were given and met; with one missing it is "partial", with none "not judged" (exit code 2 for both), and a stopped or failed run is "fail".

| Measure | Proposed placeholder | Status |
|---|---|---|
| Error rate, checkout and webhook | no more than 1% (excluding `rate_limited` while the test limits are raised) | Yehuda to confirm |
| Error rate, dashboard pages | no more than 1% | Yehuda to confirm |
| p95 checkout start | under 1 500 ms | Yehuda to confirm |
| p95 webhook receipt | under 1 000 ms | Yehuda to confirm |
| p95 dashboard page | under 2 000 ms | Yehuda to confirm |
| Database connections | under 70% of the plan's limit at the peak | Yehuda to confirm |
| Target rate | not set. Needs Yehuda's number for the busiest hour (for example a campaign day) | Yehuda to confirm |

## What it could cost

**Checked 24/11/2026. Only part of this could be verified.**

- **Supabase** (page: Manage Egress usage, https://supabase.com/docs/guides/platform/manage-your-usage/egress, read 24/11/2026 through Supabase's docs search): Pro plan USD 25 a month; 250 GB of uncached egress included, then USD 0.09 per GB. Compute is billed by the hour for the size chosen (the same docs show Small at USD 15 for 730 hours as an example, not a current price list), so a test project already running costs nothing extra for a short run unless it is made bigger for the test. A 10-minute run at 10 requests a second is about 6 000 requests. Assuming (not measured) about 0.2 MB per page, that is roughly 1 GB of egress, far under the 250 GB included, so likely **USD 0 extra** if the test project is on Pro and is not resized. On the free plan the quota is 5 GB, and going over it brings a notice and a grace period (same page).
- **Vercel: not verified.** The pricing page (https://vercel.com/docs/pricing) could not be read from the build environment and the documentation search returned no rates, so **no Vercel figure is given here**. The run uses function time, requests and data transfer on whichever plan the test site is on. Before approving, Yehuda should open the Vercel project's Usage page and the pricing page, and check the included amounts against a run of this size (6 000 to 60 000 requests).
- **Rand.** Rand amounts are not shown because the exchange rate could not be fetched here (no approved rate source reachable). Convert at the day's rate from the South African Reserve Bank (resbank.co.za) or the bank Givezy pays with, and write the rate and date next to the figure.

## Steps for Yehuda to approve a run

1. Decide the **target**: the busiest hour to prove (requests a second, or gifts an hour), and the **pass and fail limits** in the table above.
2. Confirm the **test site and test database** to use (never givezy.co.za, never a database with real donors) and that its database size is the one you want measured.
3. Check the **cost**: the Vercel Usage and pricing pages and the Supabase organisation usage page, against the numbers above. Decide the most you are happy to spend.
4. Say **go** in writing, with the date, the target, the site and the limit. That sentence goes into `--approved-by`.
5. Someone with the test site's access sets the two secrets in their own terminal, runs `--dry-run`, then the real run, and watches Supabase connections during it.
6. Save `result.json`, the highest database connection count and any hosting errors here, with the date. Then clean the test rows and update `docs/go-live-checklist.md`.

## Trying the script without any site

`scripts/loadtest/standin-server.mjs` is a tiny pretend site for checking the script itself. It is not the app. Run it, then point the script at `http://127.0.0.1:4010` with `--allow-host 127.0.0.1`. `tests/loadtest.test.ts` pins the safety checks and that the signed receipt is accepted by the real test-gateway code.
