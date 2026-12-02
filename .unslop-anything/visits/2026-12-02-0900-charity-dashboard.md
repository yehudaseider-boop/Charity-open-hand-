# Unslop review: the charity dashboard (02/12/2026)

Review only, nothing changed. The demo dashboard (/demo/dashboard: the real dashboard screens with made-up data),
local build, at 1280 and 375 wide: Overview, Donations, Donors, Monthly donations, Campaigns, s18A receipts, Thank
donors, Email donors, Record a gift, Annual report, Team. No script errors, no sideways scroll on any page. The
scanner ran on src/app/charity-admin, src/app/demo/dashboard and the dashboard shell (20 hits, each checked).

Top tasks: see what needs doing this week; find a gift or a donor; thank donors; get s18A receipts out.

```text
Dr. Unslopovich's diagnosis
Verdict: Honest numbers and careful sending, buried under a welcome checklist and repeated twice on the way down.
Stack: Next.js 16 website, an app charities work in
Reviewed: 11 dashboard pages, running build (demo data)
Score: 20/24 Outpatient  Task path 3 · Truth 4 · Native fit ~4 · States ~3 · Access ~3 · Specificity 3
Performance: Not profiled. Pages answered in 1.2 to 2.2 s on the local development build (slower than a real build).

Noticeable
- Overview: "Getting started" (7 rows) and four share links fill the first screen; "Needs you this week" (declined
  monthly cards, refunds) starts on the second screen on a laptop and about the fourth on a phone. -> Needs you this
  week first; Getting started under it, folding to one line ("5 of 7 done · Carry on") once only optional steps are left.
- Phone, every page: the "Need a person?" card sits between the menu and the page, so each heading starts about a
  third of the way down the screen. -> On phones, show it at the foot of the page.
- Overview runs 4 400 px on a laptop and 7 200 px on a phone; "Monthly giving over time" shows the twelve months twice
  (bars, then a twelve-row list). -> Keep the bars; the list opens under "Show the numbers".

Minor
- Standalone links under 24 px tall: "See all donations", "All donors", "Manage campaigns", "See every monthly donor",
  the Annual report's month links. -> 44 px tall, like the rest of the dashboard's controls.
- Overview offers the QR poster and website button twice (buttons at the top, links in the share box). -> Keep one.
- Loading placeholders (donor-peek.tsx:80) pulse even when the computer asks for less motion. -> Stop them then.

Ask first
- Phone menu: a sideways row of 14 pills; finding s18A receipts means swiping. -> A "Menu" button that opens the
  grouped list (Giving, People, Your page, Set-up), as the website does. Navigation change.
- "Donor journeys" in the menu opens a page titled "Thank donors" with tabs "Thank donors" and "Email donors": three
  names for one place. -> One name in both places. Naming change.

Worth keeping
- The numbers reconcile across the page (92 donors = 4 new + 59 coming back + 29 gave once + 0 lapsed) and every
  total says what it counts and what it leaves out.
- Email donors makes you "Check who it goes to" before sending and states the limit (at most 4 a month).
- Record a gift: "Only record money that has reached your bank account", and it can be removed until it is on an
  s18A receipt.
- s18A receipts: preview, then approve, each one or all at once.
- Filters with counts on every list; the demo note says plainly that nothing is real or sent.

Not checked
- A signed-in charity account (the demo shares its screens); empty and error states; a keyboard pass; a screen
  reader; performance on a real build.
```

## Treatment (02/12/2026, Yehuda: "Yes")
All eight done: Needs you this week first; Getting started shows only steps to do (done ones fold away); the share box
no longer repeats the poster and website button; the monthly list folds under "Show the numbers"; "See all donations"
has a full tap area (the other "small" links already had one); placeholders stay still with reduced motion; a "Menu"
button on phones and tablets; "Need a person?" at the foot on phones; "Donor journeys" renamed "Keep in touch".
Overview: 4 388 to 3 862 px on a laptop, 7 200 to 6 645 px on a phone.
