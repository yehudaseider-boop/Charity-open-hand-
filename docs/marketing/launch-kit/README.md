# Charity launch kit (template, 09/12/2026)

What each founding charity sends its own supporters on launch day, from the donor plan in the team file (charities
are the way donors arrive). Made by the CMO team; one copy per live charity with its name and link. Shown here with a
sample charity ("Sample Charity", `givezy.co.za/c/sample-charity`): never send the sample.

The charity dashboard already has the printable **QR poster** (Poster) and a **Share on WhatsApp** link, so the kit
points to those instead of making new ones.

Every link carries `?src=` so the charity's dashboard shows where each gift came from: `whatsapp` in the WhatsApp
message and Status, `link` in the email, `qr` on the poster (`src/lib/donations/source.ts`).

**s18A wording:** receipts are yearly. Givezy sends them after the tax year closes on 28 February, only when the donor
asked and the charity may issue them. Never say a receipt arrives straight away. Charities that can't issue s18A
receipts get the versions without the 28 February lines.

## 1. WhatsApp message (from the charity)

> Hi everyone. Good news: you can now give to [Charity] on Givezy, in a few taps. Choose an amount, pay by card on a
> secure page, and your gift goes straight to us. You can give once or every month.
>
> [s18A only] Give before 28 February and it counts for this tax year. Tick "I'd like an s18A receipt" and it comes
> once the year closes.
>
> Give here: [link]?src=whatsapp
>
> Thank you for standing with us.

## 2. Status video (15 s, 1080 x 1920)

`status.html` (rendered with the CMO skill's `render.py`): the charity's name, "is now on Givezy"; a sample give screen
(labelled "Sample shown") with a tap and "Thank you"; "Give before 28 February" (or "Give once, or every month" with
`s18a=0`); "Tap the link to give" with the link and "Givezy never sees your card details"; the white logo. The giving
hearts only (Givy is for charities). Zoe (locked voice element, approved by Yehuda by ear 09/12/2026), one take per version, without the charity's name so
the same take serves every charity:
- s18A (job `d414d998-9f51-4a0b-b9e1-0ba7b84126af`): "Good news. You can now give on Givezy. Pick an amount, pay on a
  secure page, and it's done, in a few taps. Give before the twenty-eighth of February, and it counts for this tax
  year. Tap the link to give."
- Other (job `5bff31a5-59bf-4eb2-bdda-eb82971d0f5c`): the same with "Give once, or every month. It's up to you."
Voice at 0.35 s over the series music bed (-20 dB), mixed to -14 LUFS; the scenes follow her phrases (`CUE` in the file).
Query: `name=`, `link=`, `s18a=0`. Pictures: `public/characters/heart-*.webp` into `img/`, fonts and the white logo as in
the Givy series folder.

## 3. Email (from the charity, sent from its own email to its own list)

Subject: A quicker way to give to [Charity]

> Dear [first name],
>
> You can now give to [Charity] on Givezy. It takes a few taps: choose an amount, pay by card on a secure page, and
> your gift comes straight to us. Givezy never sees your card details. Give once, or set up a monthly gift and
> change or stop it whenever you like.
>
> [s18A only] Gifts made before 28 February count for this tax year. Ask for an s18A receipt when you give, and it
> comes once the year closes.
>
> [Button: Give to [Charity]] → [link]?src=link
>
> Thank you for being part of what we do.
>
> [Name], [Charity]

Not checked yet: the app-store link for "get the app" (add once the store pages are live), and each charity's s18A
status before choosing the version.
