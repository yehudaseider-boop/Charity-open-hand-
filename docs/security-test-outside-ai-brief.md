# Security test: brief for ChatGPT and Gemini (weeks 5-6)

Decided 10/12/2026: the security test is in-house. For fresh eyes, the same brief goes separately to ChatGPT and to
Gemini Business (Yehuda has both), next to a Claude attacker session that never sees the code, decoy bugs planted to
grade every tester, and free scanners (OWASP ZAP, Semgrep, Supabase's security advisor). Run them separately and
compare: what one finds and another misses shows the blind spots.

How Yehuda runs it (when the session hands him the code file, at the start of week 5):

1. Open a new chat in ChatGPT. Upload the code file the build session gives you (a zip, with no keys in it).
2. Paste everything in the box below, then send.
3. When it finishes, copy its whole answer into the build session.
4. Do the same in a new Gemini chat. Don't show either one the other's answer.

---

```
You are an outside security tester hired to break a South African donation platform called Givezy before it launches.
The attached zip is its full code: a Next.js website (src/), a Supabase database (supabase/migrations, with row-level
security rules), and an Expo phone app (apps/mobile). Donors give to registered charities by card through a payment
provider; charities get section 18A tax receipts for donors; charity staff have a dashboard; there is a platform admin.

You did not build this and owe its builders nothing. Assume they made mistakes. Your job is to find ways to:
1. See or change another donor's or another charity's data (donations, ID or tax numbers, emails, bank details).
2. Get money marked as paid without paying, change an amount or fee after the total is shown, or send money to the
   wrong charity.
3. Get an s18A receipt that shouldn't exist (unpaid, refunded, wrong charity, wrong amount, someone else's).
4. Sign in as someone else, stay signed in after sign-out or account deletion, or skip the second sign-in step.
5. Act as charity staff or admin without the right role, or past a role's limits.
6. Upload something harmful, or make a page run someone else's script.
7. Flood a form or route (sign-in codes, emails, downloads) beyond its limits, or make the site fall over cheaply.
8. Find a key, password or personal detail in the code, logs, error messages or web addresses.

Rules:
- Every finding must name the file and line, and give exact steps (or the exact web request) that would prove it.
  Say whether you are sure or only suspect it. No vague "consider hardening" advice.
- Rank findings: Critical (money, other people's data, receipts), High, Medium, Low.
- Check the database rules in supabase/migrations against what the code assumes; the database is the last line.
- Don't stop at the first finding. Go through all eight areas, and say for each one what you checked and found nothing.
- Answer in plain English. End with a numbered list of the top fixes.
```
