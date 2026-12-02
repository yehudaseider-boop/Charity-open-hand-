# Legal and tax briefing (draft 04/11/2026)

> Updated 02/12/2026: this briefing is a snapshot of 04/11/2026. Since then the payment provider is moving from Paystack to Stitch (the briefing names only Paystack), and the give form starts on a R10 contribution to Givezy with "No thanks" one tap away (the briefing says the contribution is unticked by default). It also still says Givezy issues s18A receipts; since 01/12/2026 the charity issues them and Givezy checks the list and sends them. Update the words and rebuild before sending it out again.

Regenerate from the repo root, in this order (needs Node, `npx tsx`, Playwright and `pdftoppm`):
1. `npx tsx docs/legal-briefing/make-samples.ts` writes the worked example, sample receipt and sample IT3(d) file to `samples/`.
2. `node docs/legal-briefing/render-samples.mjs` turns the sample receipt into page images.
3. `node docs/legal-briefing/build.mjs` writes `briefing.html` (content is in `questions.mjs`, `sections.mjs`, `part2.mjs` to `part4.mjs`).
4. `node docs/legal-briefing/render.mjs` makes `Givezy-legal-and-tax-briefing.pdf` (two passes, so the contents page numbers are right). `samples/test-run.json` holds the test counts quoted in 9.3: update it after a new test run.
