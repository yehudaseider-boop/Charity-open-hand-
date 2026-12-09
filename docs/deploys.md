# Test site deploys

Since 02/12/2026 the test site (test.givezy.co.za) rebuilds only when Yehuda says "deploy" (a commit with the deploy
marker) or at the nightly build, not on every push (see CLAUDE.md and `scripts/vercel-ignore-build.sh`). Each deploy
Yehuda asks for is noted here, newest first.

- **07/12/2026, evening:** Yehuda: "push deploy". The app preview at /app-preview now always opens on the app's welcome (with the three petals), even for someone who tapped through it before; it used to remember that and skip straight to Home. Only the website's sample-data preview does this; the real app and Expo Go are unchanged. No database change.
- **07/12/2026, late afternoon:** Yehuda: "push deploy". Takes the design lane's petals to the test site: the website's error page and page not found show a petal (offline when the connection is down, with words to match), and the app preview at /app-preview is rebuilt from today's app (three petals saying hello on the welcome, saved sharper; offline, error and page not found petals). No database change. The same app was published to Expo Go's preview the same afternoon.
- **07/12/2026, afternoon:** Yehuda: "push deploy when done" (and "Go ahead with the database change"). Takes the new charity Donors list to the test site: sort and quick filters (gives monthly, gave over R… all time or this tax year, s18A details missing, tag, saved lists), richer rows (this tax year, all time, last gift, last thanked), and tick-and-act (Thank, Tag with Undo, Email, Add to win-back journey, now owner and admins), on the dashboard and the demo. Database change applied to the test database first: `20261207000001_donor_list_tax_year` (this tax year's total per donor).
- **07/12/2026, night:** Yehuda: "Yes fix all four and push deploy". Takes the second review's fixes to the test site: "Update my card" sends a donor back to the page they started for as long as it can be paid (stopping 20 minutes before it closes), and offers a button to reopen it and a way to reach a person; the monthly run never charges the old card while a declined update page can still be paid; the nightly proof sweep stops on time and counts what it removed; erasing a donor removes a proof file before its record. No database change.
- **07/12/2026, evening:** Yehuda: "Fix them all and push", then "Push deploy when done". Takes the fixes from the code review of the past five days to the test site: "Update my card" never opens a second payment page while one could still be paid; a payment with one success and another try still going is held for a person; the nightly clean-up reports a night it ran out of time and doesn't retry a deploy hook that timed out; a nightly sweep removes proof with no gifts left; removing hand-recorded gifts no longer says "nothing was changed" when only the proof clean-up failed; only the charity adds proof; erasing a donor deletes their unused proof; "not accepted" sends back every list the proof covers; the keyboard focus ring shows in blue sections; the demo's win-back add says what happened. No database change. The app part (the "Plus an amount added on our website" line) needs a new app build.
- **07/12/2026, morning:** Yehuda: "Push deploy". Takes the retaken phone picture on the home page and For donors (the
  app's Home as it is today, without the old drawn people) to the test site. No database change.
- **07/12/2026, later:** Yehuda: "Push deploy". Takes the petal changes to the test site: no fly-in on the home page
  (Yehuda: "i hate them flying in"), and a search that finds nothing shows the shrugging petal for 3 seconds before it
  points at "Ask us to add it". No database change. The app part (no fly-in on the welcome, the 3-second shrug, the
  petal on the Give sheet's empty search) is on the app preview and needs a new app build for the stores.
- **07/12/2026:** Yehuda: "Deploy". Takes the petal moments to the test site: the old standing petals are off, the
  three petals fly into the logo on a first visit to the home page, two petals pass a heart while a payment is being
  confirmed, and a search that finds nothing shows a petal pointing at "Ask us to add it". Also the nightly build's
  longer wait for the deploy hook. No database change. The app's moments need a new app build.
- **06/12/2026, night:** Yehuda: "Deploy". Takes the character placement map to the test site: characters on the
  home page, after donating, the donor account, error and not-found pages, the charity dashboard's empty states and
  first-donation card, and small hearts in the confirmation and s18A receipt emails. No database change. The app's
  new screens need a new app build.
- **06/12/2026, evening:** Yehuda: "deploy". Takes the smooth petals and Givy (no fur, like the hearts) and Givy as the
  blue petal on the dashboard's help button to the test site. The furry trial look was never on this branch. No
  database change. A new Android test build carries the same pictures to the app.
- **06/12/2026, afternoon:** Yehuda: "Deploy". Takes the dashboard save panel, the real logo in email previews and the
  Givezy characters (cause objects on Find a charity and cause chips, petals and hearts in place of the unDraw people,
  and the link-preview pictures) to the test site. No database change. The app's characters need a new app build.
- **06/12/2026:** Yehuda: "deploy", after adding DEPLOY_HOOK_URL and VERCEL_API_TOKEN to the test site. Takes the
  small review fixes to the test site (withdrawn s18A receipts always tell the donor, the sign-in address is kept 10
  minutes, the payment provider's webhook key is trimmed and its format checked, the sample receipt shows last tax year,
  and the give form's total uses the server's card-charge rates) and loads the two new keys, so the nightly rebuild and
  the clean-up of old copies can run. No database change. The phone app fixes in the same push need a new app build.
- **05/12/2026, night:** Yehuda: "Deploy plus A". Takes Friday's pushed work to the test site (the nightly rebuild
  never ran: the deploy hook isn't set up yet): the app offers only the card-charge cover, store-rule fixes in the app,
  and the review fixes (payment links reach only their own gift, donors recorded without an email are removed with
  their gift and erasable by Admin, Finish carries on at once, Stop and Undo on charity messages, proof links on the
  holding address, Update my card never reuses a page for a different amount). No database change.
- **04/12/2026:** Yehuda: "push and deploy". Takes the polish pass and its review fixes to the test site: the give
  form shows every problem at once, the monthly box has one total, the full charity demo with sample data, charity
  sign-in worded for charities, the same "Undo" and menu labels everywhere, the For charities sample from the demo, and
  sign-in keeping a "too many emails" message while typing. No database change. The phone app part (offline note,
  contribution messages) needs a new app build.
- **03/12/2026, night:** Yehuda: "deploy". Takes the seven fixes from the code review of the past week to the test
  site: proof can't be removed while its gifts await Givezy's sign-off; "not accepted" changes nothing unless the list
  is still waiting; a Stitch failure that isn't the card is held for a person; a tax number added once counts for all of
  that donor's gifts; the privacy erasure message; Sign in no longer shows the last address typed; and the nightly job
  alerts Givezy when it fails. No database change.
- **03/12/2026, evening:** Yehuda: "deploy". Takes the income tax number rule to the test site: anyone who wants an
  s18A receipt must give their income tax number (give form, add-details-later form, and gifts a charity records by
  hand); without one, the donor gives without an s18A receipt. No database change. The phone app part of the same
  change is not part of the website.
- **03/12/2026, afternoon:** Yehuda: "deploy". Takes the proof page review fixes (a swipe at the end of the gift list
  carries on down the page; a gift opened from a link shows ticked in the list) to the test site.
- **03/12/2026, later:** Yehuda: "deploy". Takes the proof page fix (a long gift list scrolls in its own box, so Add
  proof stays close) and Givezy's own message for an empty "not accepted" note to the test site.
- **03/12/2026:** Yehuda: "deploy". Takes the file picker fix (a file over 4 MB now shows one message, not two, when
  the form is sent) to the test site.
- **02/12/2026, night:** Yehuda: "Deploy". Takes proof for hand-recorded gifts (charities add a deposit slip, EFT
  confirmation or statement before those gifts go on an s18A receipt; database change already on the test database)
  to the test site. The phone app fixes in the same push are not part of the website.
- **02/12/2026, evening:** Yehuda: "deploy". Takes the states sweep (one wording and one card for loading, empty, error
  and offline; the "Checking your payment" wait) to the test site.
- **02/12/2026, later:** Yehuda: "deploy". Takes the looser NPO and PBO number check, the keyboard and screen-reader
  fixes on the give journey, and the blue keyboard focus outline to the test site.
- **02/12/2026:** Yehuda: "Deploy". Takes today's work to the test site: the 12 code review fixes, the Stitch fixes, the
  seven fresh-review fixes and the break-it pass fixes (donor, new charity, admin), plus the production build fix.
- **09/12/2026:** Yehuda: "Deploy". Takes today's work to the test site: contributions to Givezy switched off, and "Give every month" moved up next to the amount on the give form.
- **09/12/2026, later:** Yehuda: "Deploy". Takes the give journey review to the test site: the thank-you email with one
  button and a help line (no app line), the declined page naming the gift with a way back to the charity, the logo and
  badges on the give form, and the repeated monthly line removed.
