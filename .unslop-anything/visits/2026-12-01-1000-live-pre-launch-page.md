# Unslop review: givezy.co.za, the live pre-launch page (01/12/2026)

Review only, nothing changed. givezy.co.za serves the pre-launch page (`src/app/coming-soon/page.tsx`). The live HTML
(fetched through Vercel) matches the local build word for word. Screens from the local build at 375, 768, 1280 and
1920 wide, dark mode, 200% zoom, and a keyboard pass.

Top tasks: a charity gets in touch to join; a donor hears when Givezy opens.

```text
Dr. Unslopovich's diagnosis
Verdict: A confident page for charities that walks donors to a door with no handle.
Stack: Next.js 16 website, persuasion page (pre-launch)
Reviewed: the whole pre-launch page, both paths, running build
Score: 20/24 Outpatient  Task path 3 · Truth 4 · Native fit 4 · States 3 · Access 3 · Specificity 3
Performance: Not profiled. Leads: the video loads nothing until tapped (preload none, webp still); the live dashboard
demo is real React on the page, so its script weight is the thing to measure.

Noticeable
- page.tsx:170-200 The donor path is a dead end. "I give" (hero and closing section) scrolls to a card with no button;
  the only action is a link inside a note at the bottom, and on a laptop the card is half empty beside the charity
  column. -> Give the card a real button, "WhatsApp me when it opens", with a ready-written message, in blue (orange
  stays the charity call to action). When the launch list switches on, the form takes its place.
- page.tsx:59-64 + 242 The WhatsApp mark in the charity card's orange button squashes to 9 px on phones (20 px
  elsewhere): the svg shrinks in the flex row. -> shrink-0 on WhatsAppMark.
- page.tsx (Safe for donors section) "One", "Every", "Straight" as giant blue words, the rest of each sentence below.
  Read alone they say nothing, and on a phone the three words fill a whole screen. -> Lead with the whole fact:
  "One s18A receipt a year", "Every charity checked by a person", "Straight to the charity's bank".

Ask first
- page.tsx:337-343 Privacy and Terms are hidden on the live page unless sign-up or the launch list is switched on, so
  the live site has no privacy policy anyone can reach. -> Show both links always (and let the proxy open /privacy and
  /terms on givezy.co.za). Changes what the live domain opens.
- page.tsx hero lede Two audiences in one paragraph ("Give to... For charities: ..."), six lines on a phone. -> One line
  per audience, or donors only in the hero since the charity card says the rest. Wording change.

Waived
- Status dot on the launch pill, blue-tinted card shadows: brand, kept.

Worth keeping
- The hero gift story, honestly labelled "Made-up example".
- The real dashboard with clickable tabs, and the phone frame on phones (chart).
- One orange call to action per section; WhatsApp everywhere a person is promised.
- Skip link, a visible focus ring on every stop, no sideways scroll at any width or at 200% zoom.
- Questions with a person to ask beside them.

Not checked
- A screen reader and real phones; performance profiling; the video playing on an iPhone.
- givezy.co.za opened in a browser here (blocked from this machine; the served HTML was compared instead).
```

## Treatment (01/12/2026, Yehuda: "Yes do it")
All five done: the donor card has a blue "WhatsApp me when it opens" button (ready-written message) and "I give" lands on
that card; the WhatsApp mark no longer shrinks (20 px everywhere); the trust row leads with the whole fact; Privacy and
Terms are always linked and open on givezy.co.za (proxy); the hero has one line per audience. Re-checked at 375, 768,
1280, 1920, dark and 200% zoom: no sideways scroll, every icon 20 px, "I give" lands on the donor card.
