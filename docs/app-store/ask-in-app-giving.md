# Asking Apple and Google about giving inside the app (draft, updated 10/12/2026)

Draft for Yehuda to check and send. Not sent. **Only the Apple letter is to be sent:** Google already answered on
08/12/2026 (see `docs/go-live-checklist.md`, "Google Play's answer on donations"), so the Google letter below is kept
only for the record (Yehuda, 10/12/2026). First drafted 22/11/2026; updated 10/12/2026 to ask the exact
question (details in the app, card on the payment provider's page) and to drop the contribution to Givezy,
which is switched off (09/12/2026) and never offered in the app (04/12/2026).

## To Apple (App Review, guideline question)

Subject: Donations to registered South African charities started inside a third-party app (3.2.1(vi), 3.2.2(iv))

Hello,

We are building Givezy, a free iPhone app (bundle ID za.co.givezy.app) for donors in South Africa. It lists registered South African charities (non-profit organisations and public benefit organisations) that we check by hand before they can receive a gift: their registration documents, their bank details against a bank letter, and a conversation with a named person at the organisation.

Our first version sends donors to our website in Safari to give, in line with guideline 3.2.2(iv). We would like to know which of these two set-ups, if either, we may use instead:

A. The donor chooses a charity, an amount and enters their name and email in the app. The app then opens our payment provider's secure page inside the app (an in-app browser sheet), where the donor enters their card. The app never sees card details.

B. The same as A, except that the payment provider's page opens in Safari, outside the app.

In both:
- The payment settles directly to the charity's own bank account. Givezy does not hold the money at any point.
- Givezy takes no share of the gift and asks the donor for nothing for itself. Charities pay Givezy a separate flat monthly fee.
- The donor may choose to cover the card charge, which goes to the charity with the gift.
- Each charity issues the donor a tax receipt (an s18A receipt, under section 18A of the South African Income Tax Act).
- We can offer Apple Pay on the payment page.

Our questions:
1. Does A count as fundraising within the app under 3.2.1(vi)? Does B?
2. If either does, must each charity listed be approved by Apple as a nonprofit, and how would a South African charity do that?
3. Givezy itself is a company, not a nonprofit. Does that change the answer?
4. Is there anything else we should change for A or B to be accepted?

Thank you,
Yehuda Seider
Givezy

## To Google (Play Console support, payments policy question)

Subject: Donations to registered South African charities inside our app

Hello,

We are building Givezy, a free Android app (package za.co.givezy.app) for donors in South Africa. It lists registered South African charities that we check by hand before they can receive a gift.

We would like donors to choose a charity and an amount and enter their details in the app, and then enter their card on our payment provider's secure page, opened inside the app. The app never sees card details.

- The payment settles directly to the charity's own bank account; Givezy does not hold the money.
- Givezy takes no share of the gift and asks the donor for nothing for itself. Charities pay Givezy a separate flat monthly fee.
- The donor may choose to cover the card charge, which goes to the charity with the gift.
- Each charity issues the donor a tax receipt (an s18A receipt, under section 18A of the South African Income Tax Act).

Our questions:
1. Are these donations exempt from Google Play's billing requirement under the payments policy, as donations to charities?
2. Is there anything we need to declare in the Play Console, or show in the app, for this to be accepted?

Thank you,
Yehuda Seider
Givezy

## Before sending

1. **No share of the gift (confirmed by Yehuda, 22/11/2026).** Givezy charges charities a flat fee for now. When a fee per gift starts later, tell Apple and Google before switching it on: their answer may depend on it.
2. **The contribution to Givezy is left out** (switched off 09/12/2026, never in the app since 04/12/2026). If it comes back on the website, nothing here changes; if it should ever be in the app, ask again first.
3. **Payment provider named as Stitch** (moving from Paystack, decided 18/11/2026). Change it if that changes before sending.
4. **Where to send them (from memory, check on the day):** Apple: developer.apple.com, Contact Us, App Review, a question about the guidelines (needs the Apple developer account sign-in). Google: Play Console, Help, Contact support, Policy (needs the Play Console account).
