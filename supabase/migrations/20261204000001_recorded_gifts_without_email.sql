-- Givezy: gifts a charity records without the donor's email (Yehuda, 04/12/2026).
--
-- A charity can record a gift (cash in an envelope, a bank transfer) from someone who has no email address, or
-- whose email it doesn't have. An email is needed only for an s18A receipt, which is emailed (the website asks for
-- one only then: checkGift in src/lib/charity/recorded-gifts.ts).
--
-- 1. donors.email and donation_checkout_details.email may be empty (null). Online gifts still always have one (the
--    give form and checkout require it). The donors' unique index (email, donor_type, registration number) lets any
--    number of donors have no email, as Postgres treats each null as different.
-- 2. record_gifts: a gift without an email always gets a donor record of its own. There is nothing safe to match on
--    (two people can share a name), so the charity's list shows them separately. The "already recorded" look for a
--    gift without a reference and without an email compares the donor type and name (lower case, spaces collapsed),
--    amount and Johannesburg date among the charity's gifts recorded without an email; the same rule as giftKey on
--    the website. Gifts with an email work exactly as before. Otherwise the same function as
--    20261123000005_recorded_gift_and_bank_guards.sql.
--
-- A gift that wants an s18A receipt still needs an email (the receipt is emailed): record_gifts refuses one without,
-- and nothing in that call is saved.
--
-- Everything that reads a donor's email already allows for none: a role that can't see contact details gets null,
-- thank-yous, journeys, appeals and s18A reminders leave out gifts a charity recorded, and exports leave the cell empty.
-- Erasure still writes its placeholder address over a missing one.

-- 1 --------------------------------------------------------------------------------------------------------------
alter table public.donors alter column email drop not null;
alter table public.donation_checkout_details alter column email drop not null;

-- 2 --------------------------------------------------------------------------------------------------------------
-- A name as compared for repeats: lower case, spaces collapsed, trimmed.
create or replace function public.recorded_gift_name(p text) returns text
language sql immutable set search_path = '' as $$
  select lower(btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')))
$$;
revoke execute on function public.recorded_gift_name(text) from public, anon, authenticated;
grant execute on function public.recorded_gift_name(text) to service_role;

create or replace function public.record_gifts(p_charity_id uuid, p_user_id uuid, p_import jsonb, p_gifts jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  g jsonb;
  v_import uuid;
  v_donor uuid;
  v_donation uuid;
  v_reg text;
  v_type public.donor_type;
  v_matches int;
  v_ids uuid[] := '{}';
  v_email text;
begin
  if jsonb_typeof(p_gifts) <> 'array' or jsonb_array_length(p_gifts) = 0 then
    raise exception 'No gifts to record';
  end if;
  -- One save at a time per charity, until this one commits: a second save then sees what this one recorded.
  perform pg_advisory_xact_lock(hashtext('record_gifts:' || p_charity_id::text));
  if p_import is not null then
    insert into public.gift_imports (charity_id, file_name, file_fingerprint, gifts, total_cents, created_by, confirmed_at)
    values (p_charity_id, p_import->>'file_name', p_import->>'file_fingerprint', jsonb_array_length(p_gifts),
            (select sum((x->>'amount_cents')::bigint) from jsonb_array_elements(p_gifts) x), p_user_id, (p_import->>'confirmed_at')::timestamptz)
    returning id into v_import;
  end if;

  for g in select * from jsonb_array_elements(p_gifts) loop
    v_email := nullif(btrim(coalesce(g->>'email', '')), '');
    -- An s18A receipt is emailed, so a gift that wants one must have an email (the website asks first).
    if coalesce((g->>'wants_18a')::boolean, false) and v_email is null then
      raise exception 'An s18A receipt needs the donor''s email';
    end if;
    v_type := (g->>'donor_type')::public.donor_type;
    -- The same gift already recorded (the website's own look, see giftKey in src/lib/charity/recorded-gifts.ts):
    -- without a reference, the same donor email, amount and date; without an email either, the same donor type and
    -- name, amount and date among gifts recorded without an email. Refused, so nothing in this call is saved.
    if nullif(g->>'reference', '') is null and v_email is not null and exists (
      select 1
      from public.donations d
      join public.donation_checkout_details x on x.donation_id = d.id
      where d.charity_id = p_charity_id
        and d.gateway = 'recorded'
        and d.external_ref is null
        and d.amount_cents = (g->>'amount_cents')::bigint
        and (d.paid_at at time zone 'Africa/Johannesburg')::date = ((g->>'paid_at')::timestamptz at time zone 'Africa/Johannesburg')::date
        and x.email operator(public.=) v_email::public.citext
    ) then
      raise exception 'recorded_gift_twice: this gift is already recorded (the same email, amount and date)';
    end if;
    if nullif(g->>'reference', '') is null and v_email is null and exists (
      select 1
      from public.donations d
      join public.donation_checkout_details x on x.donation_id = d.id
      where d.charity_id = p_charity_id
        and d.gateway = 'recorded'
        and d.external_ref is null
        and x.email is null
        and x.donor_type = v_type
        and d.amount_cents = (g->>'amount_cents')::bigint
        and (d.paid_at at time zone 'Africa/Johannesburg')::date = ((g->>'paid_at')::timestamptz at time zone 'Africa/Johannesburg')::date
        and (case when v_type = 'individual'
                  then public.recorded_gift_name(x.first_name) = public.recorded_gift_name(g->>'first_name')
                   and public.recorded_gift_name(x.last_name) = public.recorded_gift_name(g->>'last_name')
                  else public.recorded_gift_name(x.organisation_name) = public.recorded_gift_name(g->>'organisation_name') end)
    ) then
      raise exception 'recorded_gift_twice: this gift is already recorded (the same name, amount and date)';
    end if;

    v_reg := case when v_type = 'individual' then null else nullif(g->>'registration_number', '') end;
    -- The donor record for this email and type, shared with online gifts (the same rules as checkout). Without an
    -- email there is nothing to match safely (two people can share a name), so each such gift has a donor of its own.
    v_donor := null;
    if v_email is null then
      null;
    elsif v_reg is not null then
      select id into v_donor from public.donors where email operator(public.=) v_email::public.citext and donor_type = v_type and registration_number = v_reg limit 1;
    elsif v_type = 'individual' then
      select id into v_donor from public.donors where email operator(public.=) v_email::public.citext and donor_type = v_type and registration_number is null limit 1;
    else
      select count(*) into v_matches from public.donors where email operator(public.=) v_email::public.citext and donor_type = v_type;
      if v_matches = 1 then
        select id into v_donor from public.donors where email operator(public.=) v_email::public.citext and donor_type = v_type;
      else
        select id into v_donor from public.donors where email operator(public.=) v_email::public.citext and donor_type = v_type and registration_number is null limit 1;
      end if;
    end if;
    if v_donor is null then
      -- Not the donor's own confirmation of age or consent: the charity recorded the gift.
      insert into public.donors (email, donor_type, registration_number, first_name, last_name, organisation_name, phone,
                                 id_number_last4, tax_reference_last4, address_line1, address_line2, suburb, city, postal_code)
      values (v_email, v_type, v_reg, g->>'first_name', g->>'last_name', g->>'organisation_name', g->>'phone',
              g->>'id_number_last4', g->>'tax_reference_last4', g->>'address_line1', g->>'address_line2', g->>'suburb', g->>'city', g->>'postal_code')
      returning id into v_donor;
    end if;

    insert into public.donations (donor_id, charity_id, campaign_id, amount_cents, contribution_cents, platform_fee_cents, fee_vat_cents,
                                  processing_charge_cents, total_charged_cents, status, paid_at, tax_year, gateway, gateway_ref, wants_18a,
                                  recorded_method, recorded_by, import_id, external_ref, came_from)
    values (v_donor, p_charity_id, nullif(g->>'campaign_id', '')::uuid, (g->>'amount_cents')::bigint, 0, 0, 0, 0, (g->>'amount_cents')::bigint,
            'paid', (g->>'paid_at')::timestamptz, (g->>'tax_year')::int, 'recorded', null, (g->>'wants_18a')::boolean,
            g->>'method', p_user_id, v_import, nullif(g->>'reference', ''), 'recorded')
    returning id into v_donation;

    insert into public.donation_checkout_details (donation_id, donor_type, email, first_name, last_name, organisation_name, registration_number, phone,
                                                  receipt_identity, id_number_encrypted, id_number_last4, tax_reference_encrypted, tax_reference_last4,
                                                  address_line1, address_line2, suburb, city, postal_code)
    values (v_donation, v_type, v_email, g->>'first_name', g->>'last_name', g->>'organisation_name', v_reg, g->>'phone',
            g->>'receipt_identity', g->>'id_number_encrypted', g->>'id_number_last4', g->>'tax_reference_encrypted', g->>'tax_reference_last4',
            g->>'address_line1', g->>'address_line2', g->>'suburb', g->>'city', g->>'postal_code');
    v_ids := v_ids || v_donation;
  end loop;
  return jsonb_build_object('import_id', v_import, 'donation_ids', to_jsonb(v_ids));
end $$;
revoke execute on function public.record_gifts(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.record_gifts(uuid, uuid, jsonb, jsonb) to service_role;
