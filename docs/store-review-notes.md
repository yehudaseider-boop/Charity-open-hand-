# DRAFT: store review notes and privacy answers (07/12/2026)

**DRAFT for Yosef and Yehuda to check. Nothing here has been pasted into App Store Connect or the Play Console.** It covers the go-live list's item "Draft the store review notes and the privacy label answers for Yosef" ("App Store and Google Play: rejection risks", points 2 and 4, and the "Store-rules audit, 04/12/2026").

Written for the first store build, where giving in the app is off: `apps/mobile/eas.json` sets `EXPO_PUBLIC_IN_APP_GIVING` and `EXPO_PUBLIC_SAVED_CARDS` to "no" in both build profiles, and outside a test build each switch also needs `EXPO_PUBLIC_STORES_APPROVED_GIVING=yes` (`apps/mobile/src/lib/giving-switches.ts`, `give-flow.ts`). Google and Apple sign-in are also off (`EXPO_PUBLIC_SOCIAL_SIGN_IN` is not set, `apps/mobile/src/components/sign-in.tsx`). If any of these switches is turned on, parts 1 and 2 must be redone.

This file replaces the earlier drafts in `docs/app-review-notes.md` (25/11/2026) and the privacy section of `docs/app-store/store-pack.html` (22/11/2026). One line in `docs/app-review-notes.md` is out of date: it says donors may add a contribution to Givezy. Since 04/12/2026 the website shows no contribution to anyone who comes from the app (`from=app`, decisions.md "No contribution to Givezy for someone the app sent to the give page").

Contact details used below, as already set in the code: hello@givezy.co.za (`src/config/legal.ts`, and `EXPO_PUBLIC_SUPPORT_EMAIL` in `apps/mobile/eas.json`); WhatsApp 078 616 0489 (`src/config/legal.ts`); https://givezy.co.za/privacy and https://givezy.co.za/delete-account (go-live list and store pack; the website's pages are `src/app/privacy` and `src/app/delete-account`).

---

## 1. App review notes

### Before pasting (Yehuda)

- **Never put the real reviewer email or code in this file or any commit.** They are set on the live server only, as `REVIEW_SIGN_IN_EMAIL` and `REVIEW_SIGN_IN_CODE` (`src/lib/review-sign-in.ts`). Type them straight into the two consoles.
- **Choose a code of 8 to 14 digits, numbers only.** The server needs at least 8 characters (`src/lib/review-sign-in.ts`), and the app's Code box is a number keypad that takes at most 14 characters (`apps/mobile/src/components/sign-in.tsx`, the Code field). A code with letters could not be typed on an iPhone.
- **The reviewer account must stay empty.** The fixed code only works for an account with no gifts, no ID number and no charity role (`isEmptyDonorAccount` in `src/app/api/app/review-sign-in/route.ts`). If anyone gives on the website with the reviewer email, that gift joins the account and the fixed code stops working. The note below asks the reviewer not to complete a payment.
- **Try it on a store-like build first,** on a phone that has never signed in: Account, type the email, Send me a sign-in code, type the fixed code, Sign in, tick both boxes, Continue. The account should be empty.
- **The live site must be open,** not the coming-soon page, and the store build must have `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `EXPO_PUBLIC_SITE_URL` set. Without them a store build opens on "Givezy can't connect right now" (decisions.md, store-rules audit row 1).
- **After approval,** remove both reviewer settings from the server.

### Paste this: Apple (App Review Information, Notes)

> Givezy is a free app for donors in South Africa. It lists registered South African charities (non-profit and public benefit organisations) that Givezy has checked and approved before listing. A donor can find a charity, read its updates, keep a record of their giving, manage their monthly donations and download their s18A receipts. An s18A receipt is the receipt a South African charity issues under section 18A of the Income Tax Act, so the donor can claim the gift against tax.
>
> Donations are not taken in the app. When a donor taps Give, the charity's donation page opens in the phone's browser on givezy.co.za, and the payment is made there on our payment provider's own page, in line with guideline 3.2.2(iv). The app has no card fields and never handles card details. The app is free and has no in-app purchases. Givezy's own optional contribution is not offered to donors who come from the app: they pay only their gift to the charity.
>
> How to sign in (there is no password):
> 1. Tap Account (bottom right).
> 2. Type this email address: [REVIEWER EMAIL]
> 3. Tap "Send me a sign-in code".
> 4. Type this code and ignore any code that is emailed: [REVIEWER CODE]
> 5. Tap "Sign in". Then tick "I agree to the Terms and the Privacy policy" and "I am 18 or older", and tap Continue.
>
> This is a real, empty donor account on our live service, made for review. It has no gifts or receipts on purpose, so you will see empty screens (for example "No messages yet"). Please do not complete a payment with this account: a real gift would be taken, and the review sign-in only works while the account is empty. You can open the payment page and leave without paying; nothing is charged.
>
> Monthly donations: a donor can pause, resume or cancel a monthly donation in the app (Progress). "Update card" opens our website in the browser, where the new card is typed on the payment provider's page.
>
> Account deletion (5.1.1(v)): Account, then "Delete my account" under Your information. It runs inside the app, shows what is deleted and what tax law makes us keep, and asks the person to type DELETE. The review account above cannot be deleted, so the app can be checked again, and will say so. To see a deletion complete, please sign in with your own email instead. The same steps are on https://givezy.co.za/delete-account
>
> Content from charities (1.2): only charities Givezy has checked can post updates, videos and messages, and Givezy can suspend any charity. Every update, message and charity page has "Report this", which emails a person at Givezy. Every message also has "Stop news and messages from this charity".
>
> Reminders: the app can set one monthly payday reminder on the phone itself, only when the donor asks for it. There are no push messages from a server.
>
> Support: hello@givezy.co.za, or WhatsApp 078 616 0489 (South African number). Privacy policy: https://givezy.co.za/privacy

### Paste this: Google Play (App content, App access)

Answer: "All or some functionality in my app is restricted" (the Account area needs a sign-in). In the instruction set:

- Name: Review account
- Username: [REVIEWER EMAIL]
- Password: [REVIEWER CODE]
- Any other information:

> Givezy has no passwords. Tap Account (bottom right), type the username above as the email, and tap "Send me a sign-in code". Then type the password above as the code (ignore any emailed code) and tap "Sign in". Tick "I agree to the Terms and the Privacy policy" and "I am 18 or older", then tap Continue. The account is empty on purpose. Donations are made on givezy.co.za in the phone's browser, on our payment provider's page; the app has no card fields. Please do not complete a payment with this account: the review sign-in only works while the account has no gifts. Account deletion: Account, Delete my account (this review account cannot be deleted, so the app can be checked again). Support: hello@givezy.co.za.

Play Console order (found 06/12/2026, go-live list): save App access before "Target audience and content" opens; then tick 18 and over.

### What a reviewer should know up front (from the audits)

| Point | What the store build does | Where it shows |
|---|---|---|
| Donations outside the app (Apple 3.2.2(iv)) | Give opens the website in the phone's browser; no card fields in the app | `apps/mobile/src/lib/give-entry.ts`, `lib/website.ts` (`donateUrl`), `app/charity/[slug].tsx` |
| No contribution to Givezy from the app | The website hides the contribution for `from=app` and refuses one sent anyway | `src/lib/donations/contribution.ts` (`contributionAllowed`) |
| Account deletion in the app (Apple 5.1.1(v)) | Account, Delete my account; also on the Terms agreement screen | `apps/mobile/src/app/delete-account.tsx`, `src/lib/delete-account.ts` |
| Reviewer access (Apple 2.1) | Fixed code for one empty account, while switched on | `src/lib/review-sign-in.ts`, `src/app/api/app/review-sign-in/route.ts` |
| Content from others (Apple 1.2) | Report this, and Stop news and messages from this charity | `apps/mobile/src/components/report-link.tsx`, `lib/pay-api.ts` (`setNewsStop`) |
| No sample data in a store build | Missing settings show "Givezy can't connect right now" | `apps/mobile/src/lib/setup-check.ts`, `components/setup-missing.tsx` |
| Age | Sign-up asks the person to confirm they are 18 or older | `apps/mobile/src/components/sign-in.tsx` (Agree) |
| Unused permissions | Face ID off; overlay and shared-storage Android permissions blocked | `apps/mobile/app.json` |

---

## 2. Privacy answers

Read from the app's code on 07/12/2026. "Collected" means the data leaves the phone and reaches Givezy's servers (the website's server and its database). Data the app keeps only on the phone, in the phone's secure storage (`apps/mobile/src/lib/secure-storage.ts`), is not collected.

**Things that are not in the app at all** (checked in `apps/mobile/package.json` and `apps/mobile/src`): no analytics, no crash reporting, no advertising, no advertising identifier, no push service (`expo-notifications` is set with `enableRemoteNotifications: false` in `app.json`, and the reminder is a local one, `lib/phone-reminders.ts`), no location, contacts, camera, photos or microphone packages.

### Apple: App Privacy

**Do you or your third-party partners collect data from this app?** Yes.

**Tracking: No, for every data type.** Nothing is used for advertising or shared with data brokers, and the app does not ask for tracking permission.

| Apple data type | Collected? | Linked to the person? | Tracking? | Purpose | Why, and where in the code |
|---|---|---|---|---|---|
| Contact Info: Email Address | Yes | Yes | No | App Functionality | Sign-in by emailed code (`lib/account.tsx`, `sendCode`, `verifyCode`). Also the optional "email me" address on "Ask us to add a charity" (`lib/charity-request.ts`, `RequestBody.email`). |
| Contact Info: Name, Phone Number, Physical Address | No | | | | Only the in-app give form asks for these, and it is off in store builds (`app/give/[slug].tsx`, `giveScreenOpens` in `lib/give-entry.ts`). The website asks for them when a donor gives there. To check: that Apple's label covers only what the app itself collects, not the website. |
| Identifiers: User ID | Yes | Yes | No | App Functionality | The account's id from sign-in, used to read only the person's own records (`lib/account.tsx`, `lib/saved.tsx`, `lib/giver-type.ts`). |
| Identifiers: Device ID | No (Givezy) | | | | Givezy reads no device id. To check: app updates come from Expo's update service, which sends a random install id (the `EAS-Client-ID` header in `node_modules/expo-updates`) with each update check. The 22/11/2026 store pack left it out on the strength of Expo's own notice. |
| Purchases: Purchase History | Yes (to check) | Yes | No | App Functionality | The app shows the person's gifts, monthly donations and s18A receipts (`loadLive` in `lib/account.tsx`), and can pause, resume or cancel a monthly donation (`setRecurringStatus`, `set_my_recurring_status`). The gifts themselves are made on the website. Listed to be safe. To check: whether to list it. |
| Financial Info: Other Financial Info | Yes | Yes | No | App Functionality | "Giving elsewhere": amount, date, to whom and an optional label, saved to the account (`addElsewhere` in `lib/account.tsx`, `external_giving_entries`). The income log and giving goals stay on the phone (`lib/income-store.ts`, `lib/goals-store.ts`). |
| Financial Info: Payment Info, Credit Info | No | | | | No card fields; the card is typed on the payment provider's page (`lib/website.ts`, `lib/give-flow.ts`). Saved cards are off (`SAVED_CARDS`). |
| User Content: Other User Content | Yes | Yes when signed in | No | App Functionality | "Ask us to add a charity": the charity's name, town, link and a note (`lib/charity-request.ts`, `POST /api/app/charity-request`). The person's sign-in is sent with it when signed in. |
| User Content: Customer Support | No (to check) | | | | "Get help" and "Report this" open the person's own mail app addressed to hello@givezy.co.za (`lib/help.ts`, `components/report-link.tsx`); the app itself sends nothing. To check: whether emails that reach Givezy this way should be listed. |
| Sensitive Info | No (to check) | | | | The app asks for nothing in this category. To check: the "Giving elsewhere" label is free text, and the privacy policy says a private label may show a person's beliefs, which POPIA treats as special personal information (`src/app/privacy/page.tsx`). |
| Usage Data: Product Interaction | No (to check) | | | | No analytics. To check: when a donor opens a charity's message, the app marks it read on the server (`read_at` in `lib/charity-messages-live.ts`). |
| Other Data | Yes | Yes | No | App Functionality | Saved charities (`favourites`, `lib/saved.tsx`); the "kind of giver" answer from first open, copied to the account once signed in (`profiles.giver_type`, `lib/giver-type.ts`); the choice to stop news and messages from a charity (`POST /api/app/news-stop`, `setNewsStop` in `lib/pay-api.ts`); the record of agreeing to the Terms and Privacy policy (`POST /api/app/agree`, `recordAgreement`). |
| Diagnostics (crash data, performance data) | No | | | | No crash reporting or performance package in `apps/mobile/package.json`. |
| Location (precise or coarse) | No (to check) | | | | No location package; the video player has location switched off (`components/video-player.tsx`). To check: the website's server uses the caller's IP address to limit misuse (`src/lib/client-ip.ts`, used by several `/api/app` routes); the privacy policy says IP addresses are kept for about a day. |
| Health, Fitness, Contacts, Photos or Videos, Audio, Browsing History, Search History | No | | | | Charity search runs on the phone, on the list already loaded (`app/(tabs)/discover.tsx`, `lib/directory.ts`). |

Kept only on the phone, never sent (not collected): the causes picked on first open (`lib/cause-prefs.ts`), the income log (`lib/income-store.ts`), giving goals and targets (`lib/goals-store.ts`, `lib/targets.ts`), the payday reminder day (`lib/reminder-store.ts`), "remember my details on this phone" (`lib/donor-details.ts`, used only by the in-app give form), which thank-yous the phone has shown (`lib/account.tsx`, `seenKey`), and a copy of the person's giving for offline use (`lib/giving-cache.ts`).

**Third parties inside the app, to check:** a charity's video plays inside the app in YouTube's privacy-enhanced player (youtube-nocookie.com) or Vimeo's player, only after the donor presses play, in a private window with no shared cookies (`components/video-player.tsx`, `src/lib/charity/video.ts`). Those players are run by YouTube and Vimeo, who will see the phone's IP address and device details. Yosef to say whether this needs listing.

### Google Play: Data safety

| Question | Answer | Why, and where in the code |
|---|---|---|
| Does the app collect or share any of the required user data types? | Yes, it collects | See the list below. |
| Is all user data encrypted in transit? | Yes | The app refuses any database or website address that is not https (`lib/supabase.ts`, `lib/website.ts`, `lib/pay-api.ts`). |
| Do you provide a way for users to request that their data is deleted? | Yes | In the app (Account, Delete my account, `app/delete-account.tsx`) and on https://givezy.co.za/delete-account |
| Is data shared with third parties? | No (to check) | Givezy's database, hosting and email providers work for Givezy. To check: that Google treats them as service providers, not sharing, and the YouTube and Vimeo players above. |

| Google data type | Collected | Shared | Required or optional | Purpose | Why, and where in the code |
|---|---|---|---|---|---|
| Personal info: Email address | Yes | No | Required to sign in (the app can be used to browse without an account) | Account management, App functionality | `lib/account.tsx` (`sendCode`); "email me" on a charity suggestion (`lib/charity-request.ts`). |
| Personal info: User IDs | Yes | No | Required to sign in | Account management, App functionality | The account's id (`lib/account.tsx`). |
| Personal info: Name, Address, Phone number, Government ID | No | | | | In-app give form is off in store builds (`lib/give-entry.ts`). |
| Financial info: Purchase history | Yes (to check) | No | Part of having an account | App functionality | Gifts, monthly donations and s18A receipts shown and managed in the app (`lib/account.tsx`). Same question as for Apple. |
| Financial info: Other financial info | Yes | No | Optional | App functionality | "Giving elsewhere" entries (`lib/account.tsx`, `addElsewhere`). |
| Financial info: User payment info, Credit score | No | | | | No card fields (`lib/website.ts`). |
| App activity: Other user-generated content | Yes | No | Optional | App functionality | Charity suggestions (`lib/charity-request.ts`). |
| App activity: Other actions | Yes | No | Optional | App functionality, Personalisation | Saved charities, kind of giver, stop news from a charity, message read status (`lib/saved.tsx`, `lib/giver-type.ts`, `lib/pay-api.ts`, `lib/charity-messages-live.ts`). |
| App activity: In-app search history | No | | | | Search runs on the phone (`app/(tabs)/discover.tsx`). |
| Location, Contacts, Photos and videos, Audio, Health and fitness, Messages, Files and docs, Calendar, Web browsing | No | | | | No such packages (`apps/mobile/package.json`). |
| App info and performance (crash logs, diagnostics) | No | | | | No crash reporting. |
| Device or other IDs | No (to check) | | | | Same Expo update id question as for Apple. |

### Still to do outside these answers

- No `ios.privacyManifests` in `apps/mobile/app.json`: run the first EAS iPhone build and read any ITMS-91053 warnings (go-live list).
- Privacy policy URL (https://givezy.co.za/privacy) and support URL in both consoles; both pages must be public, not the coming-soon page.
- Read the built Android manifest and confirm the three blocked permissions are gone (go-live list, store-rules audit (c)).

---

## 3. Questions for Yosef

1. **Review note wording.** Is the line "Donations are not taken in the app ... in line with guideline 3.2.2(iv)" acceptable, and the line that Givezy's contribution is not offered to donors from the app? For Google: its Payments policy lists tax-exempt donations as outside Play billing (go-live list, 06/12/2026). Does "tax-exempt" cover every charity on Givezy, including those without s18A status?
2. **Giving history on the label.** The gifts are made on the website, and the app only shows them and lets the donor pause, resume or cancel monthly donations. List "Purchase History" (Apple) and "Purchase history" (Google), or not? The draft lists them to be safe.
3. **Private labels.** The privacy policy says a label may show a person's beliefs (POPIA special personal information). Should Apple's "Sensitive Info" be declared because a donor can type a label on "Giving elsewhere"?
4. **IP addresses.** The server keeps the caller's IP address for about a day to stop misuse. Does that need declaring on either form?
5. **Video players and the Expo update id.** Do the YouTube and Vimeo players inside a charity's page, and Expo's random install id for app updates, need declaring as third-party collection or as device ids?
6. **Service providers.** Can both forms say "not shared" because the database, hosting and email providers process data for Givezy? The privacy policy still names none of them and says "to be confirmed", and the Information Officer's name and email are blank (`src/config/legal.ts`).
7. **Does the privacy policy cover the app?** It does not yet mention, for example: saved charities, the "kind of giver" answer, "Giving elsewhere" entries, charity suggestions, message read status, the stop-news choice, the data kept only on the phone, the payday reminder, or the video players. Apple and Google expect the policy to match these answers.
8. **The reviewer sign-in.** Is a fixed code for one empty review account acceptable, given it is switched off after approval?
9. **Delete my account wording** (DRAFT, `src/lib/delete-account.ts`): still waiting for approval (go-live list, rejection risks point 1). The review notes point reviewers to it.
10. **Age rating.** The app asks people to confirm they are 18 or older. Apple's questionnaire answers (no to every content question) give a low age band while Google's target audience is 18 and over. Is that combination right?
