# Decisions waiting on Yehuda (07/12/2026)

One page of every open choice on the go-live checklist that is yours to make, in plain words, with my recommendation. Legal wording (Yosef) and the Stitch steps are listed at the end only so nothing is lost. Reply with the number and "yes", or your own choice, and I'll build or record it. The full detail for each is in `docs/go-live-checklist.md` under the name in brackets.

## Money and payments

| # | Decision | My recommendation |
|---|---|---|
| 1 | What Givezy charges charities, and the fee wording on the site ("Fees and fee wording"). Every "free" and "no fee" line is hidden until you decide. | Use the team file's pricing (founding charities R200 a month for life; R400 a month after that, with the percentage not set yet) and let me draft the wording for your yes. |
| 2 | A monthly donor's card-charge cover when the card-charge rate changes ("Monthly amount when card-charge rates change"). | Save the charge when they agree, and ask them again if the rate ever changes (the checklist's recommendation). |
| 3 | Overseas cards: switch on, and who carries the higher rate (parked by you today). | Ask Stitch first; decide once their rate is in writing. |
| 4 | Payment options for once-off gifts: card only, or also Apple Pay, EFT and others ("Which payment options do donors see"). | Card only at launch, the rest after launch (the path to launch already says so). |
| 5 | A monthly donation paused for a chargeback: can the donor resume it during the dispute? ("Decide: a monthly donation paused for a chargeback dispute") | Hold it until Givezy releases it (a small admin button), so a disputed card isn't charged again. |
| 6 | A chargeback the charity wins ("Decide: a chargeback the charity wins"). | Record it by hand at launch (rare); build a "back to paid" button if it happens often. |
| 7 | The s18A loss rule, refunds after a receipt, and a charity changing its name ("s18A loss rule"). | Needs a 15-minute talk with Yosef and me; not a one-word answer. |

## Security and sign-in

| # | Decision | My recommendation |
|---|---|---|
| 8 | Sign-in limits per email per hour ("Sign-in limits", "Sign-in lockout vs code guessing"). | Keep as they are for launch; change only if someone is locked out in practice. |
| 9 | Starting limits on card tries ("Card-testing protection"). | Keep the starting limits. |
| 10 | Web addresses a charity types in its appeal and thank-you emails ("Security check of 18/11/2026", point 1). | Flag them for a quick look before an appeal goes out; don't block. |
| 10b | Should a team "viewer" see the charity's own contact details, tax reference and registration numbers (today yes)? (same item, point 2) | No: viewers see gifts, not the charity's tax and registration details. |
| 11 | Should a Givezy platform admin be able to import or remove a charity's donor list on its behalf? ("A Givezy platform admin counts as owner") | No: only a real owner on the charity's team (the checklist's recommendation). |
| 12 | Who may reset a charity admin's lost second sign-in step, and how they check it's really them ("Lost authenticator resets"). | You, after a call to a number already on file, logged each time. |
| 13 | Two-step sign-in and a password manager on every account, and a second trusted person who can get in ("Who holds the keys"). | Yes, before launch. Name the second person. |

## Running Givezy day to day

| # | Decision | My recommendation |
|---|---|---|
| 14 | Who reads new charity applications at least every 2 working days, and who signs off an approval ("Review promise: 2 working days", "Fake-charity checks"). | You, for the first months. |
| 15 | Who checks Admin, Payments, and how often ("Someone checks Admin, Payments regularly"). | You, every working day for the first month, then weekly. |
| 16 | The live site's nightly settings: rebuild every night or only on "deploy", and how many old copies to keep ("Decide: the live project's nightly settings"). | Rebuild only when you say "deploy"; keep 10 copies in launch month for quick rollback, then 3. |
| 17 | The daily check-in alert reports "missing" every Saturday because of the weekly pause ("Decide (Yehuda): the daily check-in on Saturdays"). | Give the alert a longer grace (just over two days) until launch, when the pause ends. |
| 18 | Keep the public dashboard demo (`/demo/dashboard`) on the live site? | Keep it: it's the easiest way to show a charity what they get. |
| 19 | Unused charity invitations: how long to keep them ("Charity invitations and POPIA"). | Delete 90 days after they expire (the checklist's suggestion), and say so in the Privacy Policy. |
| 20 | Old test gifts with the labels "Maaser", "Chomesh" and "Tzedaka" (test data only) ("Old giving labels on the test database"). | Clear them (one small test database change), in line with the no-religious-wording rule. |
| 21 | Privacy-friendly visitor stats ("Visitor stats"). | After launch. |
| 22 | "Hold to give" in the app for people who can't hold a button (a tremor, switch access, Voice Control). You chose to leave it for now ("Accessibility check of the give journey"). | Before the store builds: one tap when the phone's switch control is on, or a plain "Give now" setting. |

## Things only you can do (no decision, just a step)

- Open the Givezy bank account, so the Stitch conversation can start.
- Paid plans for the live database and hosting: I'll give you the cost in Rand first ("Hosting: Vercel", "Supabase Pro").
- Add the two nightly keys to the test site in Vercel (`DEPLOY_HOOK_URL`, `VERCEL_API_TOKEN`), or nothing rebuilds or tidies at night ("Nightly rebuild and clean-up don't run on the test site yet").
- Send Apple and Google the question about giving inside the app (drafted 03/12/2026).
- An insurance quote from a broker (cyber and professional indemnity) ("Insurance").
- A go for the load test, once you've said the busiest hour to test for ("Load test the busy times").
- Approve the coming-soon page, the charity sign-up emails and the For charities page ("Coming-soon address", "Charity sign-up wording").
- Fill in the incident plan's contacts (`docs/incident-plan.md`).

## Waiting on others (for the record)

- **Yosef:** Privacy Policy and Terms; who issues s18A receipts; the receipting mandate; the store review notes drafted today (`docs/store-review-notes.md`); consent lines for the launch list and "Request a charity"; what an erasure keeps.
- **Stitch:** test access, rates in writing, and answers to our questions, once the bank account is open.
- **Apple:** moving the app ID to the company account.
