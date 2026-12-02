-- Proof for gifts a charity records by hand (Yehuda, 02/12/2026: "Proof for hand-recorded gifts", "all, build it").
--
-- A gift the charity recorded itself (EFT, cash, a cheque, a debit order: gateway 'recorded') goes on an s18A receipt
-- only once the charity has added proof that the money came in: a deposit slip, an EFT confirmation or a bank
-- statement line, as a PDF or a picture. Every such gift, whatever the amount. One document can cover several gifts
-- (a month's bank statement), so documents and gifts are joined by a link table.
--
-- Givezy can mark a document "not accepted" with a short note: its gifts wait for proof again, and the charity sees
-- the note. A gift is covered while at least one of its documents is not marked "not accepted".
--
-- Private: only the charity's team members who may record gifts (owner, admin, finance: charity_can 'gifts') and
-- Givezy's platform admins can read the records; the files are in a private bucket with no policies, so only the
-- server reaches them, and people open them through 60-second signed links the server makes after checking who
-- they are. Every write is the server's (service role).
--
-- Kept as long as the receipt: a document, or its link to a gift, can't be removed once that gift is on an s18A
-- receipt (issued or withdrawn), the same rule as the gift itself. Nothing deletes them by itself.

create table public.gift_proofs (
  id uuid primary key default gen_random_uuid(),
  charity_id uuid not null references public.charities (id) on delete cascade,
  -- <charity id>/<random id>.<pdf|jpg|png> in the gift-proofs bucket.
  storage_path text not null unique
    constraint gift_proof_path check (storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|jpg|png)$' and split_part(storage_path, '/', 1) = charity_id::text),
  file_name text not null constraint gift_proof_file check (char_length(file_name) between 1 and 200),
  content_type text not null constraint gift_proof_type check (content_type in ('application/pdf', 'image/jpeg', 'image/png')),
  -- 4 MB, MAX_UPLOAD_BYTES in src/lib/charity/validation.ts.
  size_bytes int not null constraint gift_proof_size check (size_bytes between 1 and 4194304),
  uploaded_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  status text not null default 'submitted' constraint gift_proof_status check (status in ('submitted', 'not_accepted')),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  review_note text constraint gift_proof_note check (review_note is null or char_length(review_note) between 1 and 300),
  constraint gift_proof_review check ((status = 'not_accepted') = (reviewed_at is not null and review_note is not null))
);
create index gift_proofs_charity on public.gift_proofs (charity_id, created_at desc);

create table public.gift_proof_donations (
  proof_id uuid not null references public.gift_proofs (id) on delete cascade,
  donation_id uuid not null references public.donations (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (proof_id, donation_id)
);
create index gift_proof_donations_donation on public.gift_proof_donations (donation_id);

-- A document covers only gifts its own charity recorded by hand.
create or replace function public.guard_gift_proof_link() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    -- Removing the gift itself (allowed only while it is on no receipt) takes its links with it.
    if exists (select 1 from public.s18a_receipt_donations r where r.donation_id = old.donation_id) then
      raise exception 'Proof for a gift on an s18A receipt is kept';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'A proof link cannot change';
  end if;
  if not exists (
    select 1 from public.donations d join public.gift_proofs p on p.id = new.proof_id
    where d.id = new.donation_id and d.gateway = 'recorded' and d.charity_id = p.charity_id
  ) then
    raise exception 'Proof can only cover gifts this charity recorded by hand';
  end if;
  return new;
end $$;
create trigger gift_proof_donations_guard before insert or update or delete on public.gift_proof_donations
  for each row execute function public.guard_gift_proof_link();

-- A document can't be removed while any gift it covers is on an s18A receipt. Only Givezy's review changes it, and
-- only from "submitted" to "not accepted".
create or replace function public.guard_gift_proof() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if exists (
      select 1 from public.gift_proof_donations l join public.s18a_receipt_donations r on r.donation_id = l.donation_id
      where l.proof_id = old.id
    ) then
      raise exception 'Proof for a gift on an s18A receipt is kept';
    end if;
    return old;
  end if;
  if (new.id, new.charity_id, new.storage_path, new.file_name, new.content_type, new.size_bytes, new.created_at)
     is distinct from (old.id, old.charity_id, old.storage_path, old.file_name, old.content_type, old.size_bytes, old.created_at) then
    raise exception 'A proof document cannot change; add a new one';
  end if;
  if new.status is distinct from old.status and not (old.status = 'submitted' and new.status = 'not_accepted') then
    raise exception 'Proof cannot move from % to %', old.status, new.status;
  end if;
  return new;
end $$;
create trigger gift_proofs_guard before update or delete on public.gift_proofs
  for each row execute function public.guard_gift_proof();

-- The receipt rule, in the database too: a gift recorded by hand never goes on an s18A receipt without proof that is
-- not marked "not accepted". The website's planning leaves such gifts out first (they wait, listed for the charity);
-- this is the last word for every way a receipt is written.
create or replace function public.guard_receipt_gift_proof() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.donations d where d.id = new.donation_id and d.gateway = 'recorded')
     and not exists (
       select 1 from public.gift_proof_donations l join public.gift_proofs p on p.id = l.proof_id
       where l.donation_id = new.donation_id and p.status = 'submitted'
     ) then
    raise exception 'A gift recorded by hand needs proof before it goes on an s18A receipt';
  end if;
  return new;
end $$;
drop trigger if exists s18a_receipt_donations_need_proof on public.s18a_receipt_donations;
create trigger s18a_receipt_donations_need_proof before insert on public.s18a_receipt_donations
  for each row execute function public.guard_receipt_gift_proof();

-- One document and the gifts it covers, in one transaction: never a document covering nothing. Server only.
create or replace function public.add_gift_proof(
  p_charity_id uuid,
  p_user_id uuid,
  p_storage_path text,
  p_file_name text,
  p_content_type text,
  p_size_bytes int,
  p_donation_ids uuid[]
) returns uuid
language plpgsql set search_path = '' as $$
declare
  new_id uuid;
begin
  if p_donation_ids is null or array_length(p_donation_ids, 1) is null then
    raise exception 'Choose at least one gift this proof covers';
  end if;
  if array_length(p_donation_ids, 1) > 1000 then
    raise exception 'One proof can cover at most 1000 gifts';
  end if;
  insert into public.gift_proofs (charity_id, storage_path, file_name, content_type, size_bytes, uploaded_by)
  values (p_charity_id, p_storage_path, p_file_name, p_content_type, p_size_bytes, p_user_id)
  returning id into new_id;
  insert into public.gift_proof_donations (proof_id, donation_id)
  select distinct new_id, x from unnest(p_donation_ids) x;
  return new_id;
end $$;
revoke execute on function public.add_gift_proof(uuid, uuid, text, text, text, int, uuid[]) from public, anon, authenticated;
grant execute on function public.add_gift_proof(uuid, uuid, text, text, text, int, uuid[]) to service_role;

-- Row-level security: read only by the charity's team members who may record gifts, and Givezy's admins. No writes
-- from a browser.
alter table public.gift_proofs enable row level security;
alter table public.gift_proof_donations enable row level security;
revoke all on public.gift_proofs from anon, authenticated;
revoke all on public.gift_proof_donations from anon, authenticated;
grant select on public.gift_proofs to authenticated;
grant select on public.gift_proof_donations to authenticated;

create policy gift_proofs_read on public.gift_proofs for select to authenticated
  using (public.charity_can(charity_id, 'gifts') or public.is_platform_admin());
create policy gift_proof_donations_read on public.gift_proof_donations for select to authenticated
  using (exists (
    select 1 from public.gift_proofs p
    where p.id = proof_id and (public.charity_can(p.charity_id, 'gifts') or public.is_platform_admin())
  ));
create policy no_password_sessions on public.gift_proofs as restrictive for all to authenticated
  using (public.signed_in_without_password()) with check (public.signed_in_without_password());
create policy no_password_sessions on public.gift_proof_donations as restrictive for all to authenticated
  using (public.signed_in_without_password()) with check (public.signed_in_without_password());

-- The files: a private bucket with no policies, so only the server (service role) reads or writes them.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('gift-proofs', 'gift-proofs', false, 4194304, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
