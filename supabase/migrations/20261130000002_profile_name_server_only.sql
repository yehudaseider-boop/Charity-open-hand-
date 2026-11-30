-- The name on a profile is no longer changed by the signed-in person through the database API (Yehuda 30/11/2026,
-- decision 3 of the full code review). It shows as "who did it" on a charity's Activity page, so a team member could
-- otherwise show another name there. The website and the app never write it this way; only the server (service role)
-- does, when an erasure clears it. giver_type stays the person's own (the app's first-run question).

revoke update (full_name) on public.profiles from authenticated;
