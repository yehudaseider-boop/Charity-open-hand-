# Unslop follow-up: the phone app (01/12/2026, afternoon)

Review only, nothing changed. Fresh web build of apps/mobile from 4d4f566, iPhone preview (390 x 844), sample data:
welcome, first question, Discover, Home, a charity, s18A receipts, Messages, Your giving (insights), Give this month,
Ask us to add a charity, the not-found screen. The skill's scanner ran this time (30 hits, each checked in the code).

```text
Dr. Unslopovich's diagnosis
Verdict: This morning's three are fixed; the same two habits linger one screen over, on Home and Your giving.
Stack: Expo + Expo Router, iOS and Android (light only by design: userInterfaceStyle "light")
Reviewed: 11 screens, running web build
Score: 21/24 Discharged  Task path 4 · Truth 4 · Native fit ~4 · States 3 · Access ~3 · Specificity 3
Performance: Not profiled. Every screen drew in about 3 s in the web build, no script errors. Lead: Messages and
s18A receipts are plain scroll lists that grow over the years (Progress already uses a recycling list).

Follow-up on this morning
- Give button quiet until an amount is chosen: fixed (a tap says what is missing).
- Progress month labels: fixed (11.5, single letters on narrow phones or big text).
- Account rows: fixed (plain grouped rows).

Noticeable
- insights.tsx:157 Your giving's month labels are 9 px, shrinking to about 7 px, on a standard iPhone: the problem
  fixed on Progress this morning. -> The same rule: single letters when the columns are narrow, never below 11.
- home.tsx:94-98 Home's three summary rows (Given through Givezy, Next monthly donation, s18A receipts) each carry an
  icon in a tinted circle, the pattern taken off Account this morning. Home is now the odd one out. -> Plain rows,
  as on Account.

Minor
- states.tsx:89 Every load error is titled "Something went wrong"; the words under it are specific ("We couldn't
  load your giving. Check your connection and try again."). -> Let the specific sentence lead and drop the stock title.
- Scanner: 12 screens use a plain scroll list; only Messages and s18A receipts can grow long. -> Recycling list for
  those two if a donor ever has years of messages.

Ask first (open since this morning)
- The welcome picture shows a bank card on a phone, while the app never takes card details.
- Splashes and rings bleed off almost every card; on a phone it gets busy.

Worth keeping
- Real tab bar with Give in the middle; skippable first-run questions with a progress bar and Back.
- The not-found screen says what happened and offers "Go to Home".
- Give this month says "Monthly donation already set" instead of offering a second gift button.
- "Ask us to add a charity": only the name is needed, and it says so.
- s18A receipts show the tax year's dates and when receipts come.

Not checked
- A real iPhone or Android phone, the largest text size, VoiceOver or TalkBack, performance profiling.
```

## Treatment (01/12/2026, Yehuda: "Yes do it and push to my phone")
1 to 3 done: Your giving's month labels never below 11 (one letter when narrow); Home's summary rows plain; error
states lead with the specific sentence. Published to the Expo preview channel (update group
c61eb472-80d1-4a2c-8e4c-17c22aceebe1) and the test site's /app-preview rebuilt.
