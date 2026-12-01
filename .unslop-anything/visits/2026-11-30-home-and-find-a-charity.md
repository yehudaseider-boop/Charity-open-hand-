# Unslop review: home page and Find a charity (30/11/2026)

Review only, nothing changed. Live test site (test.givezy.co.za), checked at 375, 768, 1280 and 1920 wide and at 200% zoom.
The skill's code detector and reference guides were not installed in this workspace, so this follows its method by hand.

Verdict: a well-built page wearing a stock suit. The bones are good; the outfit is off the rack.

## Scores (out of 10)
- Getting the task done: 7
- Truthful: 9
- One product, not a pile of screens: 5
- Looks like Givezy, not a template: 6
- Accessible: 8
- Performance: not profiled (0.6 to 1.0 s loads from the server here, layout shift 0)

## Fix first (blocks or slows the task)
1. **Home and the rest of the site are two different websites.** Home has a blue header with the logo in a white pill and a footer with three groups ending "Contact". Every other page, including Find a charity, has a white header and a navy footer with different groups, the WhatsApp number and a different tagline ("Good starts here." vs "Giving, made easy."). One tap from home changes the header, footer, tagline and links.
2. **Home is about 14 screens long on a phone (11 100 px), with "Find a charity" six times.** The same promise is told five ways: hero story, two doors, three steps, three facts, the comparison table, then the close. A returning visitor in a hurry scrolls a long way to reach anything new.
3. **Two orange buttons on the first screen.** The hero's "Find a charity" and the demo phone's "Give R250" are both orange, so the strongest button in view is the one that does nothing. Brand rule: one orange call to action per screen.

## Fix next
4. **A charity without a cover photo gets a lilac box with dots and a ring.** It reads as filler. Before launch most charities may not have a cover, so most cards will look like this.
5. **The page leans on stock SaaS blocks:** numbered badge chips, an icon above every feature heading, big-number cards, a cross-and-tick comparison table, and a plus-in-a-circle question list. Each is fine; together they read as a template. The parts that are unmistakably Givezy (the real dashboard, the s18A receipt card, the goal ring) get less room than the stock blocks.
6. **On a laptop the cause chips scroll sideways with "Elderly care" cut off,** though there is room to wrap them.
7. **Small tap targets:** the demo phone's amount chips are 32 px tall, the dashboard tabs 36 px, and the footer email and phone links 20 px tall on a phone.
8. **Search field focus:** a keyboard check found no outline or ring on the Find a charity search box. It may show focus by border colour only; check it by eye.

## Ask first (brand, not flagged)
Rings and dots bleeding off the edges, the unDraw people, the lavender key words on blue and the orange half-circles are the brand (CLAUDE.md), so they stay unless Yehuda says otherwise.

## Healthy
No script errors. No layout shift while loading. No sideways scrolling at any width or at 200% zoom. A skip link, and a visible focus ring on links and buttons. Every figure is real or labelled as sample data.

## Not checked
Performance on a real phone (not profiled). A full screen-reader run. The largest text size on an iPhone. Dark mode (the site is light only by design). The skill's code detector (not installed here).

## Treatment (30/11/2026, on branch claude/practical-dirac-pla1ux only, waiting for Yehuda's yes before the test site)
Light case. Changed:
- Home uses the site's own header and footer (fix 1).
- The two doors and the comparison table are gone (fix 2): phone length 11 141 px to 8 796 px; laptop 7 212 px to 5 597 px.
- The demo phone's "Give" button is blue, so the first screen has one orange button (fix 3). Also on the pre-launch page, which shares it.
- From the fresh-eyes check: page content now lines up with the header and footer (75rem column); the demo amounts sit two by two (no lonely "R1 000"), 40 px tall; the "Try it" line breaks evenly.
Verified: 375, 768, 1280, 1920 and 200% zoom; no errors; no sideways scrolling; one orange button on the first screen at every size.
Left for later: cover-less charity cards, cause chips wrapping on laptops (the other agent was working on that page), the stock-looking feature list and endings, the dashboard shown in a phone frame on phones, the footer decorations touching text.
Not checked: the skill's code scanner (not installed with the skill), a real phone, a screen reader.

## Second pass (30/11/2026, on the test site)
- Find a charity: a charity without a cover photo gets a plain band in its card colour instead of dots and rings; cause chips wrap on laptops (still swipe on phones).
- Home: the "For charities" points lost their icons (a lavender line above each heading instead); the sample-data note sits under the hero pictures it explains.
- Questions (home, For donors, For charities): the heading stays beside the questions as they open, with "Still have a question? WhatsApp us or email us. A person answers."
- Accepted, not changed: the dashboard window's phone frame on phones (Yehuda's choice, 19/11/2026; see chart.md).
- Still open: footer decorations touching text (left while the other agent works on the header and footer).

## Third pass (01/12/2026)
- Footer: the big blue circle sits further off the corner and only on wider screens, the orange dot shows only on wider screens, and the faint ring behind the copyright line is gone. Nothing sits behind the footer text now.
