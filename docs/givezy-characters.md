# Givezy characters

Approved by Yehuda on 06/12/2026: "We nailed it... I like all 3... let's apply this." This is the guide every
session works from. The master picture of the system is the artifact **Givezy characters**:
https://claude.ai/artifact/NVSNwHoTGnyNBrUwLhvTUt (private to Yehuda). The approved pictures so far are in
`docs/characters/`.

## One family, three jobs

| Family | What it is | Where it goes | Never |
| --- | --- | --- | --- |
| **Cause objects** | A soft 3D clay object for each cause, no face, with a small heart on it | Wherever a cause is a label or a filter: Pick a cause on Find a charity, cause chips, charity cards, the app's cause filter on Discover and its first-open causes question | As a character that talks |
| **Hearts** | A plush 3D heart character with a face, gloves and a prop | The warm giving moments: after a gift is confirmed, a goal reached, a monthly donation set up, a thank-you from a charity, the s18A receipt arriving | Errors, empty pages, labels |
| **Petals** | Plush 3D characters whose bodies are the three petal shapes of the Givezy logo (lavender, orange, blue) | Givezy talking to you: the app welcome and first-open screens, empty pages, nothing found, errors, help and Givy, offline, loading | Cause labels, the logo itself |

The logo is unchanged: the petals are characters made from its shapes, never a replacement for the mark (the logo's
splash stays the three images cut from the logo, all three together). Givy stays the logo in a white ball.

## Style rules (all three)

- Soft 3D, plush or matte clay, warm studio light, rosy cheeks and closed-eye smiles on the characters.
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

**Heart prompt** (swap the moment):
> One plush, cuddly 3D heart character in the style of the reference sheet (chubby, soft velvet texture, rosy cheeks,
> closed-eye smile, white cartoon gloves), fully visible on a soft rounded-square card in pale lilac #F4F1FF (or peach
> #FFEBDD) on white. Heart colour: [royal blue #1749B5 / warm orange #FF8A3D / soft lavender #C9B4FA]; navy details;
> props in the same palette. The moment: [MOMENT]. No other colours, no text, no logos.

**Petal prompt** (swap the scene):
> One cute, cuddly 3D character whose body is exactly one petal shape from the reference logo (a soft rounded teardrop
> petal), plush texture, small friendly face with rosy cheeks and a closed-eye smile, tiny white cartoon gloves, fully
> visible on a soft rounded-square card in pale lilac #F4F1FF (or peach #FFEBDD) on white. Petal colour: [lavender
> #C9B4FA / orange #FF8A3D / blue #1749B5]; navy details. The scene: [SCENE]. No text, no logos, no green, no yellow,
> no pink.

## Pictures

Approved and saved (`docs/characters/`): cause objects for Food and welfare, Children and youth, Education and Health;
hearts and petals holding the same four props; the three approved sheets.

Still to make (about 30 pictures, about 60 credits):

- **Cause objects (8):** Animals (a puppy plush or paw with a heart), Faith communities (linked hands around a heart,
  nothing religious), Elderly care (a walking stick and reading glasses), Disability (a wheelchair), Housing and
  shelter (a little house), Environment (a seedling in soil), Disaster relief (an aid box with a heart), Arts and
  culture (a paint palette and brush).
- **Hearts (about 6):** gift confirmed (cheering), monthly donation set up (holding a calendar), goal reached
  (holding a ring or trophy), thank-you from a charity (holding a letter), s18A receipt ready (holding a receipt),
  first gift (a little wave).
- **Petals (about 7):** welcome (the three petals together, waving), first-open questions, empty page, nothing found
  (with a magnifying glass), error (a sorry face with a plug), offline (a cloud), help and Givy (pointing), loading.

## Where they replace what

- **Find a charity, Pick a cause** (`src/components/cause-hearts.tsx`, `public/causes/`): swap the multi-coloured
  hearts for the cause objects and turn the label pills to pale lilac and peach. Keep the component's shape, links and
  test (`tests/cause-hearts.test.ts`).
- **unDraw people** on the website (`src/components/illustration.tsx`, `illustration-art.ts`) and in the app
  (`apps/mobile/src/components/people.tsx`, copied by `scripts/make-app-people.mjs`): each use is replaced by a heart
  or a petal by the table above (welcome and empty states: petals; after a gift and thank-yous: hearts). The app's
  pictures go in as images at three times their size; update CLAUDE.md's phone app line that names unDraw.
- Cause chips on charity cards and the app's Discover filter: a small cause object beside the name.

Do it screen by screen, show Yehuda before and after pictures, and put nothing on the test site until he says
"deploy".
