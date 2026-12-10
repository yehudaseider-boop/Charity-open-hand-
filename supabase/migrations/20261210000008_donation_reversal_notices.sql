-- Telling a donor that a gift of theirs was refunded or charged back (Yehuda, 10/12/2026: "Yes").
--
-- Before this, a donor was only told when an issued s18A receipt was withdrawn; a gift refunded or charged back before
-- any receipt simply dropped out of their giving, and a monthly donation stopped by a chargeback just vanished.
--
-- One row per gift and event: 'refunded', 'charged_back', or 'part:<donation_refunds.id>' for each part refund. The app
-- claims the row before it sends, so the donor gets one email, never two, even when the provider's message is delivered
-- twice or two runs meet. A send cut off part-way ("unknown") is never sent again by itself. No email address is kept
-- here: it is read from the gift when the email is sent.
--
-- Server-only: no browser reads or writes it (service role only). Before this runs, the app sends no such email (it
-- can't keep it to one) and logs that.

create table public.donation_reversal_notices (
  donation_id uuid not null references public.donations (id) on delete cascade,
  event text not null constraint reversal_notice_event check (event in ('refunded', 'charged_back') or event ~ '^part:[0-9a-f-]{36}$'),
  status text not null default 'sending' constraint reversal_notice_status check (status in ('sending', 'sent', 'skipped', 'failed', 'unknown')),
  -- The send's lock; one older than 15 minutes stopped part-way (it may have gone).
  claimed_at timestamptz,
  sent_at timestamptz,
  -- The last failure, one short line with any email address taken out.
  last_error text constraint reversal_notice_error check (last_error is null or char_length(last_error) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (donation_id, event)
);

alter table public.donation_reversal_notices enable row level security;
revoke all on public.donation_reversal_notices from anon, authenticated;
create policy no_password_sessions on public.donation_reversal_notices as restrictive for all to authenticated
  using (public.signed_in_without_password()) with check (public.signed_in_without_password());
