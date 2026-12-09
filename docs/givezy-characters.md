# Givezy characters

Approved by Yehuda on 06/12/2026: "We nailed it... I like all 3... let's apply this." This is the guide every
session works from. The master picture of the system is the artifact **Givezy characters**:
https://claude.ai/artifact/NVSNwHoTGnyNBrUwLhvTUt (private to Yehuda). The approved pictures so far are in
`docs/characters/`.

## One family, three jobs

| Family | What it is | Where it goes | Never |
| --- | --- | --- | --- |
| **Cause objects** | A soft 3D clay object for each cause, no face, with a small heart on it | Wherever a cause is a label or a filter: Pick a cause on Find a charity, cause chips, charity cards, the app's cause filter on Discover and its first-open causes question | As a character that talks |
| **Hearts** | A smooth vinyl 3D heart character (the same finish and face as the petals, since 09/12/2026) with gloves and a prop | The warm giving moments: after a gift is confirmed, a goal reached, a monthly donation set up, a thank-you from a charity, the s18A receipt arriving | Errors, empty pages, labels |
| **Petals** | Plush 3D characters whose bodies are the three petal shapes of the Givezy logo (lavender, orange, blue) | Givezy talking to you: the app welcome and first-open screens, empty pages, nothing found, errors, help and Givy, offline, loading | Cause labels, the logo itself |

The logo is unchanged: the petals are characters made from its shapes, never a replacement for the mark (the logo's
splash stays the three images cut from the logo, all three together). Givy was the blue petal from 06/12/2026 until the same night, when all petals, Givy included, came off (see the end of this guide); the help button is the logo splash again.

## Style rules (all three)

- Soft 3D, smooth matte vinyl (no plush since 09/12/2026), warm studio light, rosy cheeks; hearts and petals share the open-eyed face.
- **Givezy colours only:** royal blue #1749B5, orange #FF8A3D, lavender #C9B4FA, navy #0E1B3D for eyes and details,
  white. No green, yellow, pink, teal or other colours (this replaces the multi-coloured cause hearts of 06/12/2026).
- Each picture sits whole (never cut off) on its own soft rounded-square card in pale lilac #F4F1FF or peach #FFEBDD.
- No text, letters, logos, religious clothing or symbols in any picture (project rule of 30/10/2026). "Faith
  communities" uses linked hands or a group, nothing religious.
- Labels under cause objects: a soft pill in pale lilac or peach, the cause name in Bricolage Grotesque, a friendly
  line in DM Sans, slate text (see `CAUSE_ART` lines in `src/components/cause-hearts.tsx`).
- Ultra HD: save each picture at three times its size on screen (a 180 px tile is a 540 px picture), as WebP.

## How to make more

Made with Higgsfield (`nano_banana_2_1`, 1:1, 2k, about 2 credits a picture) on Yehuda's account. Generate one
cause per picture so it can be cut out cleanly, then crop the card, save as WebP and check it at phone size.
References in that account (pass as `image_references`): the approved sheets are the completed jobs
`0b6edd62-4401-4c58-9a0f-a5ee2f9aff81` (cause objects), `be8482c4-f681-48e6-9794-4894522110cc` (hearts) and
`66509896-2514-45ab-a1c1-d2dfe7c68227` (petals); Yehuda's heart picture is media `2f15d695-1732-4df9-a303-be9fb4383962`
and the logo mark is media `e18e2820-3b55-41ac-a1d9-aa3cff879034`. Use the matching approved sheet as the reference so
new pictures match.

**Cause object prompt** (swap the object):
> One soft 3D clay-style icon for a charity cause, no character and no face, sitting on a soft rounded-square card in
> pale lilac #F4F1FF (or peach #FFEBDD) on a white background. Smooth matte clay, rounded friendly shapes, gentle soft
> shadow, warm studio light. Brand colours only: royal blue #1749B5, warm orange #FF8A3D, soft lavender #C9B4FA, deep
> navy #0E1B3D and white. The object: [OBJECT], with a small heart on it. Match the reference sheet's style exactly. No
> text, no labels, no logos, no green, no yellow.

**Heart prompt** (swap the moment; since 09/12/2026 the hearts are smooth vinyl, not plush: pass an approved heart, for
example `public/characters/heart-first-gift.webp`, and the waving petals `public/petals/hello.webp` as references):
> One 3D heart character in exactly the same material and face as the references: smooth matte-satin soft vinyl, one even
> colour, a soft broad sheen, no fur, no fabric; open oval navy eyes with a small white highlight, a small open smile,
> rosy cheeks, white cartoon gloves, exactly two arms and two hands; fully visible on a soft rounded-square card in pale
> lilac #F4F1FF (or peach #FFEBDD) on white. Heart colour: [royal blue #1749B5 / warm orange #FF8A3D / soft lavender
> #C9B4FA], arms and legs the same colour as the body; navy details; props in the same palette. The moment: [MOMENT].
> No other colours, no text, no logos.

**Petal prompt** (swap the scene; since 06/12/2026 the petals are smooth like the hearts, not furry: pass the new welcome
picture, job `7338dbc2-89b2-4988-8a08-abf75ba7f6e9`, and the hearts sheet as references, not the furry petals sheet):
> One cute, cuddly 3D character whose body is exactly one petal shape from the reference logo (a soft rounded teardrop
> petal), smooth soft matte clay / vinyl-toy finish like the hearts, no fur, no fabric, small friendly face with rosy cheeks and a closed-eye smile, tiny white cartoon gloves, fully
> visible on a soft rounded-square card in pale lilac #F4F1FF (or peach #FFEBDD) on white. Petal colour: [lavender
> #C9B4FA / orange #FF8A3D / blue #1749B5]; navy details. The scene: [SCENE]. No text, no logos, no green, no yellow,
> no pink.

## Pictures

Approved and saved (`docs/characters/`): cause objects for Food and welfare, Children and youth, Education and Health;
hearts and petals holding the same four props; the three approved sheets.

Made on 06/12/2026 (all in `docs/characters/`, and in use):

- **Cause objects (12):** `object-*.webp`: the four approved ones plus Animals (a paw), Faith communities (linked
  hands round a heart), Elderly care (a walking stick and glasses), Disability (a wheelchair), Housing and shelter (a
  little house), Environment (a seedling), Disaster relief (an aid box) and Arts and culture (a palette and brush).
- **Hearts (6):** gift confirmed, monthly, goal, thank-you, s18A receipt, first gift (`heart-*.webp`).
- **Petals (8):** welcome (the three together, waving), questions, empty, nothing found, error, offline, help and
  loading (`petal-*.webp`). The welcome picture was generated on white and put on the lilac card afterwards.

## Where they replace what

- **Find a charity, Pick a cause** (`src/components/cause-hearts.tsx`, `public/causes/`): swap the multi-coloured
  hearts for the cause objects and turn the label pills to pale lilac and peach. Keep the component's shape, links and
  test (`tests/cause-hearts.test.ts`).
- **unDraw people** on the website (`src/components/illustration.tsx`, `illustration-art.ts`) and in the app
  (`apps/mobile/src/components/people.tsx`, copied by `scripts/make-app-people.mjs`): each use is replaced by a heart
  or a petal by the table above (welcome and empty states: petals; after a gift and thank-yous: hearts). The app's
  pictures go in as images at three times their size; update CLAUDE.md's phone app line that names unDraw.
- Cause chips on charity cards and the app's Discover filter: a small cause object beside the name.

Done on 06/12/2026, screen by screen; before and after pictures were sent to Yehuda the same day. Which character goes where: the `name` in each
use of `Character` (website `src/components/character.tsx`, app `apps/mobile/src/components/character.tsx`). Petals
for welcome, questions, help, empty, nothing found, errors, offline and loading; hearts after a gift (the monthly heart after a
monthly donation), for a goal, a thank-you and receipts. The link previews (`src/lib/seo/share-image.tsx`) use small PNG copies in
`src/lib/seo/characters/`, a format the share-picture renderer is known to read.

## Placement map (Yehuda, 06/12/2026: "Go for all your suggestions 1234")

The master page is the artifact **Givezy character map** (https://claude.ai/artifact/DzGJjJkJwabUdxkg6XVPva).

Rules:
- At most one character per screen.
- Never near where money is typed: the amount, the total, the give form and the payment page stay clear.
- Never on official papers: the s18A receipt PDF and the tax pack stay plain.
- Admin pages get no characters. The charity dashboard gets them only on empty, error and help screens, plus one
  "Your first donation has arrived" card (thank-you heart) while the charity's only paid gift is a donor's online gift
  (not one it recorded or imported, and not after a refund).
- Emails: a small heart (80 px) between the logo and the headline, PNG copies in `public/email/` (email apps handle
  WebP badly), only when the email has the full site address. Thank-you heart on the donor's donation confirmation,
  receipt heart on the s18A receipt email. The email must read fine with pictures hidden.

Where each goes:
- Website, donors: home page hero (the three petals waving); Find a charity: cause objects, nothing found (searching
  petal), didn't load (error petal); charity page and donate form: none; after donating: confirming (loading petal),
  paid (gift-confirmed heart, monthly heart for a monthly donation), didn't go through (error petal), link expired,
  refunded or not found (help petal); sign in (welcome petal, help petal once the code is sent); account: no gifts yet
  (first-gift heart) or beside "Your s18A receipts" (receipt heart), never both; page not found (searching petal);
  something went wrong (error petal); Givy (blue petal); For donors, For charities, FAQ, Apply and link previews as
  before.
- App: as before, plus sign in on Account (welcome petal), payday reminder (monthly heart), Give this month
  (gift-confirmed heart), Ask us to add a charity (help petal), page not found (searching petal).

## Petals off the website and app

06/12/2026 night: Yehuda: the petals look 100% out of place on the website; all petals, including Givy, taken off the website and app (hearts and cause objects stay) until a smarter design for how they look and act is approved. The pages went back to how they were before the petals (the after-donating icons, the plain error and not-found pages, the hero without them); where a petal had replaced an unDraw person (For charities, Sign in, FAQ, Apply), there is now no picture, or on For charities a sample Team card. Link previews use hearts. The petal pictures stay in `public/characters` for the redesign.

## Petal moments, 07/12/2026

The petals come back as product moments that act, once, instead of standing there (three were built; two remain on the website, see below). One face for every petal (open eyes, no eyebrows); each colour keeps its own logo-petal body. Pictures in `public/petals` (website; the app has its own copies in `apps/mobile/assets/petals`): `catch-lilac`, `catch-blue` (arms up, ready to catch; the website has no orange catcher and no flying petals, as no moment uses them), `shrug` and `point` (orange, points down and right). The older standing petals stay off.

**Design review, 07/12/2026 (Yehuda: the petals must look premium, not like stickers; product calm, marketing loud).** The search peek came off the website (its picture with it): a search box is for typing, not for a character. The relay's petals stand closer and a little smaller, and its heart travels hand to hand at hand height in a low arc instead of floating above them. Every petal that stands (the relay's two, the nothing-found petal) stands on a soft contact shadow: a small blurred ellipse in a faint ink tint (`.contact-shadow`). Motion lands softly (eased travel, `cubic-bezier(0.2, 0.8, 0.2, 1)`, and at most a 3 to 4% squash and settle on arrival), never a bouncy cartoon overshoot.

**Logo hello removed, 07/12/2026 (Yehuda: he didn't like the petals flying in).** The home page's first-visit moment (the three flying petals meeting at the header's logo and becoming it) came off the website the same day, with its code, its pictures (`fly-lilac`, `fly-orange`, `fly-blue`) and the browser's `givezy.logo-hello` memory. The home page is back as it was.

Website (`src/components/petal-moments`, the only code that uses these pictures; `petals.ts` holds their sizes):

1. **Payment wait relay**, the after-paying page while it waits on the payment provider (and its loading state, which looks the same): the blue and lilac catching petals stand close, on their shadows, and pass a small orange heart from one raised hand to the other, at hand height in a low arc, and back (2.6 seconds for there and back, with a short pause in each hand); the one that catches it gives a tiny squash and settles. Still, the heart rests between their hands. It is a status picture, so it moves only while the page is really checking: once the page stops checking by itself (after about a minute, "Your payment hasn't come through yet") the heart rests between them, and a payment in review (a person checks it) shows it still. A paid gift keeps its heart.
2. **Nothing found**, Find a charity: when a search was typed, found nothing and "Ask us to add it" is offered (charity requests open), the nothing-found card shows the orange petal shrugging, on its shadow, instead of the lilac drop; after about 3 seconds (Yehuda, 07/12/2026: he loves this one; it was about a second) it turns to point at that button. Any other empty list keeps the lilac drop. (Until the design review the same day, a peek petal also sat on the search box's edge; it came off.)

The app has its own three moments (the other builder's): the welcome screen on first open, the gift-sent confirming screen, and Discover's search.

Rules for all of them: each petal moves once, briefly (only the relay repeats, while waiting); no movement at all for anyone who asks their device for less motion (the still end picture); decoration only (hidden from screen readers, nothing to tap, never over text, buttons, fields or any amount); at most one character moment per screen; never on receipts, admin or the dashboard. Size rule: every picture is saved at three times its intended size and cut at the same scale, so a petal is shown at its natural size divided by 3, or by one common factor within a moment (the relay divides by 6.6, the shrug and point by 4), with its width and height set so nothing moves while it loads. Never stretch one petal differently.

## Givy, 07/12/2026

Givy came back as the orange petal in a royal blue top hat with a lavender band, round thin ink glasses and an ink cane (Yehuda chose option A of three: glasses and a wave; B was a monocle, C a lilac cane mid-stride). Three pictures, the same character: `public/givy/face.webp` (the round help button and the panel header), `wave.webp` (the panel's hello), `thinking.webp` (beside "Looking that up"). Copies in `docs/characters/givy-orange-*.webp`. Made with the pointing petal and the orange petal as references, so his face matches the other petals; the hat, glasses and cane set him apart from the orange petal that shrugs and points. Only on the charity dashboard; never in the donor app.

## Names: Givy, Ubu and Drip, 08/12/2026

Yehuda ("yes lock in Ubu and Drip"): the lavender petal is **Ubu** (from ubuntu: a proudly South African name, easy to
say; the calm one who keeps the others together); the blue petal is **Drip** ("every drop counts": the small, regular
giver, a natural fit for monthly giving). **Givy** stays the orange petal in the blue top hat, round glasses and cane.
The plain orange petal (shrug and point) has no name of its own. Use the names in videos, marketing and anywhere the
petals are named; the pictures and their places are unchanged.

Givy also hosts the charity WhatsApp Status series "Givy vs. Paperwork" (Yehuda, 08/12/2026: the host wears Givy's hat,
glasses and cane so charities meet the same helper they later see on their dashboard). Charity-facing only, like the
dashboard; never in donor marketing or the donor app. Plan: `docs/marketing/status-series/givy/README.md`.

## Petals that speak, 07/12/2026

Yehuda approved the same day ("Petals on welcome, cable is fine"), from real app and website screens (artifact **Petals in place**, https://claude.ai/artifact/WVcKgXFb3kJcrQfXqzj1Uv). The petals are Givezy speaking when something isn't right, and once to say hello; the hearts keep every warm giving moment. Three new pictures with the approved open-eyed face, made with the catch and point petals as references (Higgsfield jobs `20d78b9a-e22e-4c35-abb4-c7dfb9fa9257` offline, `31d549f0-a5e1-4d63-b8d6-89e66568d2aa` oops, `a98a810e-83ad-430d-9188-52d47e8dd3d7` hello; background removed, cut at the petals' common scale):

- **Hello** (`apps/mobile/assets/petals/hello.webp`, app only): the three petals waving on the app's first screen, in place of the heart. Since 08/12/2026 also at the end of the website's home page (see below); nowhere else together.
- **Didn't open** (`oops.webp`, lilac, hand on head): a page-level error. App: `ErrorState` with `petal` (screen errors, Discover, Giving, Insights, Receipts, Messages, a charity's page; not Home's list, the quick-give sheet or the give screen). Website: the error page's card (`ErrorPanel` `petal`).
- **Offline** (`offline.webp`, blue, holding an unplugged cable): the same places when the phone or browser has no connection.
- **Page not found**: the shrug-then-point petal of Find a charity, just above the way out (app `+not-found`, website `ErrorPanel` `pointer`).

Each stands on a contact shadow at the nothing-found petal's size (factor 4), rises in once (420 ms, a 3% settle, no bounce) and is still for anyone who asks for less motion (app `PetalStill` in `petal-moments.tsx`; website `petal-still.tsx`, `.petal-still` in globals.css). Decoration only.

## Hello on the home page, 08/12/2026

Design review: Yehuda chose option A ("go with A") over the gift heart. The three petals waving (the app's first-screen
hello, the same open-eyed picture, copied to `public/petals/hello.webp`) replace the round logo badge in the home page's
close, "February is close. Be there from day one." (launch moved to February on 08/12/2026) Above the headline on phones and tablets, top right and clear of the
headline from 1024px (checked at 375, 768, 1024, 1440 and 1920 wide). They stand on one deeper contact shadow
(`.contact-shadow-deep`, as the faint one disappears on blue), arrive once with the error petal's rise and settle
(`.petal-still`) and are still for anyone who asks for less motion. Nothing flies in (the logo hello stays off). Code:
`src/components/petal-moments/hello.tsx`, shown at the picture's size divided by 3. The old closed-eye
`petal-welcome` picture stays retired.

## Hello on the public holding page, 08/12/2026

Yehuda ("yes, put them on the holding page"): the same three waving petals at the top of givezy.co.za's holding page
(the For charities page in its pre-launch form, `soon`), so every visitor sees them before launch. On phones and tablets
they stand between the "Launching in South Africa" badge and the headline; from 1024px they sit bottom right beside the
words and buttons, clear of the wide headline (checked at 320, 375, 768, 1024, 1280, 1440 and 1920 wide: never over the
headline, badge, words or buttons, no sideways scroll). Holding page only: the test site's For charities page keeps no
petals. The holding address serves `/petals/` pictures (`src/lib/coming-soon.ts`).

## Hearts remade to match the family, 09/12/2026

Yehuda: the plush (fuzzy) hearts did not match the mascots ("it must match and be exactly the same"). All six hearts
were remade in the mascots' smooth matte-satin vinyl and with the family face (open oval navy eyes with a highlight, a
small open smile, rosy cheeks), keeping each heart's colour, pose, prop and card. He chose this version (D) over one
that kept the closed-eye smile. Made with Seedream 5.5 as edits of the old pictures, with the approved heart (job
`a28d6633-5530-4f75-8014-648ee4ea3e74`) and the three waving petals (`public/petals/hello.webp`) as references. Jobs:
first gift `a28d6633-...`, gift confirmed `3d90977a-59f5-4b8d-8bc0-7b6a4cebe187`, goal `b46d3083-f0a3-4274-9e5e-42bb0889b308`,
monthly `a1597caa-0ce7-4734-933d-5fca4642910a` (the first try had purple arms and legs and was remade), receipt
`a2eeb85e-fb47-48f3-b592-b4fd987d2029`, thank-you `1bfd5f64-67a4-4993-bd61-8bdc664cfb6d`. Each checked at full size
(two hands, props whole, one colour), the white outside the card made transparent, saved at 900 x 900 under the same
names in `public/characters`, `apps/mobile/assets/characters` and `docs/characters`, so no code changed. Reference for
the vinyl finish: Givy and the waving petals, never the old plain blue `petal-givy.webp` (it is not one of the mascots).
