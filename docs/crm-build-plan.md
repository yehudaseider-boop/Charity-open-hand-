# Charity CRM build plan (from Yossi's notes, 09/11/2026)

Source: Yossi's "Givezy CRM — Feature Requirements (Charity Side)", 09/11/2026, checked against what is built.
Order: tax-time value first, then retention, then extras. Each step is one chunk: built, tested, pushed to the
test site, and checked by Yehuda before the next starts. Steps marked **Decision** or **Approval** wait for that.

> Updated 02/12/2026: steps 4 (stopped monthly donors), 5 (thank-you wording, "Back to Givezy's wording"), 12 and 13
> (profile video, focus card) and 15 (IT3(d) history) are also built, on the test project (migrations
> `20261110000003`, `5` and `6`; see `docs/decisions.md`, 10/11/2026), though their entries below were not updated at
> the time. Still waiting: step 3 (Yosef), step 10 (push to real people needs Yehuda's yes) and step 11 (Yosef). Since
> 01/12/2026 the wording is that the charity issues its own s18A receipts and Givezy checks the list and sends them.

## Phase 1: s18A receipts at tax time

1. **Preview, approve, decline or edit each certificate** (Yossi 2.3).
   On the yearly receipt list, each donor's certificate opens in a preview with Approve, Decline and Edit.
   Approve issues it and sends it to the donor (email, and in the app). Decline sends the donor a note to call
   the charity, with the charity's number. Edit lets the charity correct the donor's details (name, address,
   ID or tax number) and then approve. Amounts and gifts come only from recorded donations and can't be typed
   over, so the receipt always matches the SARS IT3(d) file. Every action goes in the audit log.
   Check: open the demo charity's receipts, approve one, decline one, edit one.
   **Built 09/11/2026, on the test project** (migration `20261110000001_receipt_review.sql` applied 10/11/2026; details in `docs/decisions.md`). As built: Edit covers the name and street address only. ID, tax
   and registration numbers decide who the receipt is for, so they are not editable by the charity; the donor asks
   for a correction from their account. Decline has no in-app notice until push (step 10).
2. **"Asked for an s18A receipt" filter and reminder button** (2.1).
   Filter the donor list by asked / not asked / details missing. Button to remind selected donors to add
   their details (uses the existing reminder, at most once a week per donor).
   **Built 10/11/2026, on the test project** (migration `20261110000002_s18a_details_reminder.sql` applied 10/11/2026; details in `docs/decisions.md`). As built: counts per filter; the reminder is owner-only, asked
   first, shares the one-a-week claim with the personal thank-you, and skips erased, opted-out, complete and
   recorded-only donors. "Didn't ask" is a filter only (prompting them is step 6).
3. **Charity's own logo and signatory on the certificate** (2.2). **Decision: Yosef** (already on his list).

## Phase 2: keeping donors

4. **Lapsed monthly donors, yearly view** (3). A count for the chosen period (tax year by default) that opens
   the list: name, last gift date, monthly amount, contact details, and Call / Email / Say thank you buttons.
5. **Thank-you wording the charity can edit** (5). The automatic thank-you after each gift keeps working; the
   charity can change the wording (with a preview and "back to Givezy's wording").
6. **Donor journeys** (1.1, 1.2, and the Thank donors tab folded in, 5). Built in three chunks:
   - 6a. One general journey: steps (email, wait X days), on/off, who is at which step.
     **Built 10/11/2026, on the test project** (migration `20261110000007_donor_journey.sql` applied 10/11/2026;
     details in `docs/decisions.md`). As built: new donors join on their first gift after it is switched on; the owner can
     add existing donors (asked first); no typed links; at most 5 emails; daily sending shares the one-a-week claim.
   - 6b. Campaign journeys: donating to a campaign enrols the donor.
     **Built 10/11/2026, on the test project** (migration `20261110000011_more_journeys.sql` applied 11/11/2026).
     As built: each campaign can have its own journey (Donor journeys, "Give a campaign its own journey", or "Emails for
     this campaign's donors" on Campaigns). A donor joins on their first gift to that campaign after its journey is
     switched on; people who gave to the campaign before aren't added. A donor can be on the general and a campaign's
     journey at once; the one-message-a-week rule still holds across all of them (a later email waits a week).
   - 6c. One limit across all journeys and thank-yous. Decided 09/11/2026: at most one message a week per donor.
   In-app messages come after push notifications (step 10).
7. **Win-back from the lapsed list** (3): add lapsed donors to a journey from step 4's list. Needs 6.
   **Built 10/11/2026, on the test project** (same migration, `20261110000011`). As built: one win-back journey per
   charity. The owner ticks donors on Monthly donors who stopped or on Keeping donors ("gave last tax year, not since",
   "gave in an earlier year, not since"), or chooses "Add everyone on this list"; a page then says how many join and who
   is left out and why (erased, turned off emails, only recorded gifts, already on it), asked first. At most 100 a press
   and 5 presses a day. Undo for 30 minutes takes off those not yet emailed. A donor who gives again leaves win-back
   ('gave_again'). Starter wording is DRAFT for Yosef.

## Phase 2b: from the CRM guidance doc (added 10/11/2026, Yehuda's yes)

Next after the donor journey, in this order, then roles (step 9) moved up behind them.

16. **Keeping donors panel.** For the tax year: share of last year's donors who gave again, who gave last year but
    not this year (LYBUNT), who gave some earlier year but not since (SYBUNT), who gave more and who gave less. Worked
    out only from recorded gifts; nothing typed. Lists open with Call / Email / Say thank you, like the stopped list.
    **Built 10/11/2026, on the test project** (migration `20261110000008_keeping_donors.sql` applied 10/11/2026; was waiting for Yehuda's
    yes). As built: a "Keeping donors" card on the overview and a Keeping donors page (People), this or last tax year;
    the lists show contact details and open the donor's page, where the thank-you and follow-ups are (one message a
    week still applies there). CSV download per list. "Not since" checks up to today, so last tax year's lists leave
    out donors who came back afterwards.
17. **"This week" list on the overview.** One card: new donors to thank, declined monthly cards, stopped monthly
    donors, donors missing s18A details, each with its button.
    **Built 10/11/2026** (no migration). The overview's "Needs you this week" card, moved near the top, now also
    has new donors to thank this week and missing s18A details; stopped monthly donors link to the stopped list.
18. **The donor's whole story on the donor page.** Gifts plus every message the charity sent them (thank-yous,
    reminders, appeals, journey emails) and the charity's own notes, in one timeline.
    **Built 10/11/2026** ("Their story with you" on the donor's page; no migration). Notes show as "Note added by
    ..." in the story; their words stay in the Notes box. Message bodies are never shown in the story.

Then step 9 (roles). Not taken from the doc: religious features such as maaser tracking (no religious features,
decided 30/10/2026), and its statistics, which are vendor or second-hand figures and never go on Givezy pages.
Also added to the go-live checklist: load-test the busy times (end of February receipts, campaign days).

## Phase 3: donors and team

8. **Import template with phone and address** (4.1). Decided 10/11/2026: ID and tax numbers are not taken on import (donors add their own). Built 10/11/2026.
9. **Roles: Admin, Finance, Fundraiser, Viewer** (6). The owner sets each person's role; sensitive actions
   (approve s18A, exports, IT3(d), bank, team) limited by role. Database rules updated so each role can only
   read what it may. Audit log shown readably ("Sarah approved the s18A receipt for ... on 03/03/2027").
   **Built 10/11/2026, on the test project** (migration `20261110000009_team_roles.sql` applied 10/11/2026;
   the matrix and the deviations are in `docs/decisions.md`). As built: Owner, Admin, Finance, Fundraiser, Viewer; the
   owner picks a role when adding someone and changes it on Team (Undo); an Activity page shows who did what.
10. **Push notifications in the app** (needed by 7.2 and in-app journey steps). Free with Expo; needs a new
    app build and the donor's permission on the phone. **Approval: Yehuda** before any push is sent to real
    people.
11. **App invites for imported donors** (4.2). **Decision: Yosef** on POPIA consent wording first, because
    these donors never signed up themselves. Then: invite email, donor checks their details and signs in.

## Phase 4: public profile

12. **Profile video** (7.1). Link a YouTube or Vimeo video (no storage cost). Decided 10/11/2026: links only, no uploads
    (if uploads are ever revisited, at most 2 minutes); in the app it plays inside the charity's screen.
    Decided 09/11/2026: link first.
13. **Charity's own "focus right now"** (7.2). Charity picks a campaign, dates and a short message; shown on
    its profile and in the app. Push to its donors only after step 10, with a limit (suggest once a month).
    Givezy's own cause of the week stays as it is.
14. **Videos in updates and journeys** (1.3). After 12, same rules.
    **Built 10/11/2026, on the test project** (migration `20261110000010_update_video.sql` applied 10/11/2026; was waiting for Yehuda's
    yes). As built: an optional YouTube or Vimeo link on a new update (links only, decided 10/11/2026), kept as the site
    and id only; plays with the update on the charity's page and in the app only after the donor presses play; "Email
    this to your donors" points to the charity's page ("Watch the video with this update on our page"), never the
    video's own link. Posting needs the page permission (team roles). Journeys: their emails can't carry links, so a
    journey email points to the charity's page, where the latest update's video plays; nothing new was built for them.

## Phase 5: SARS file history

15. **IT3(d) history** (9). Keep a record of each file compiled and downloaded (when, who, period, totals).
    Direct submission to SARS stays out: SARS takes bulk files only through its own channel with the
    charity's registration, so the charity uploads the file on eFiling.

## Parked

- **Netflorist gift cards** (8). Costs money, needs Netflorist's terms (API or manual vouchers), and a
  charity spending donations on donors needs its board's and Yosef's comfort. Revisit after the pilot.

## Open questions and who answers

| Question | Who | Our current answer |
|---|---|---|
| s18A fields; who issues the receipt | Yosef / accountant | Built per SARS; the charity issues, Givezy checks and sends (01/12/2026); legal wording with Yosef |
| One annual certificate or per donation | Decided | One per donor per tax year (built) |
| Can a third party submit IT3(d) | Accountant | No; the charity uploads (step 15) |
| ID and tax number on import | Decided 10/11/2026 | Not taken; donors add their own |
| POPIA wording for invited donors | Yosef | Needed before step 11 |
| Most messages per donor per week | Decided 09/11/2026 | One |
| Netflorist | Yehuda | Parked |
| Video limits | Decided 10/11/2026 | Links only (YouTube or Vimeo); plays inside the app |
