# Test site deploys

Since 02/12/2026 the test site (test.givezy.co.za) rebuilds only when Yehuda says "deploy" (a commit with the deploy
marker) or at the nightly build, not on every push (see CLAUDE.md and `scripts/vercel-ignore-build.sh`). Each deploy
Yehuda asks for is noted here, newest first.

- **02/12/2026, evening:** Yehuda: "deploy". Takes the states sweep (one wording and one card for loading, empty, error
  and offline; the "Checking your payment" wait) to the test site.
- **02/12/2026, later:** Yehuda: "deploy". Takes the looser NPO and PBO number check, the keyboard and screen-reader
  fixes on the give journey, and the blue keyboard focus outline to the test site.
- **02/12/2026:** Yehuda: "Deploy". Takes today's work to the test site: the 12 code review fixes, the Stitch fixes, the
  seven fresh-review fixes and the break-it pass fixes (donor, new charity, admin), plus the production build fix.
