-- Telling a donor that an s18A receipt they were sent has been withdrawn (code review 02/12/2026).
--
-- One row per withdrawn receipt: the app claims the row before it sends, so the donor gets one email, never two, even
-- when the refund message is delivered twice or two withdrawals run at once. A failed send stays on the row for
-- Admin, s18A receipts ("Send the email again"); a send cut off part-way ("unknown") is never sent again by itself.
-- No email address is kept here: it is read from the gift when the email is sent. s18a_receipts itself can't hold
-- this, because a void receipt can never be changed (guard_receipt_immutable).
--
-- Server-only: no browser reads or writes it (service role only). Before this runs, the app sends no withdrawal email
-- (it can't keep it to one) and says so on the page.

create table public.s18a_receipt_withdrawal_notices (
  receipt_id uuid primary key references public.s18a_receipts (id),
  -- Why it was withdrawn, for the email's words.
  why text not null constraint withdrawal_notice_why check (why in ('refunded', 'partly_refunded', 'charged_back', 'by_hand')),
  status text not null default 'sending' constraint withdrawal_notice_status check (status in ('sending', 'sent', 'skipped', 'failed', 'unknown')),
  -- The send's lock; one older than 15 minutes stopped part-way (it may have gone).
  claimed_at timestamptz,
  sent_at timestamptz,
  -- The last failure, one short line with any email address taken out.
  last_error text constraint withdrawal_notice_error check (last_error is null or char_length(last_error) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.s18a_receipt_withdrawal_notices enable row level security;
revoke all on public.s18a_receipt_withdrawal_notices from anon, authenticated;
create policy no_password_sessions on public.s18a_receipt_withdrawal_notices as restrictive for all to authenticated
  using (public.signed_in_without_password()) with check (public.signed_in_without_password());
