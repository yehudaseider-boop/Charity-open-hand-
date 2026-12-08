-- Givezy: a team viewer no longer sees the charity's uploaded documents (Yehuda, 07/12/2026: "Yes, hide them").
--
-- The documents (SARS PBO approval letter, NPO certificate, s18A approval, receipting mandate and the rest) carry the
-- charity's registration and tax details, which a viewer no longer sees (20261207000020). The bank confirmation letter
-- was already kept to the owner and finance (and Givezy): that rule is unchanged. Now:
--   * owner, admin, finance and fundraiser read the document records and open the files (the bank letter: owner and
--     finance only, as before);
--   * a viewer reads neither;
--   * Givezy's admins read everything, as before.
--
-- Needs 20261207000020 first: it adds 'details' to public.charity_can(). charity_can() goes through charity_role(),
-- which refuses a session without the second step or started with a password, and the restrictive
-- no_password_sessions policy on charity_documents stays as it is. Writes are unchanged (records: server only since
-- 20261122000002; files: server only since 20261118000001; the delete policy needs 'application').
--
-- The website already keeps documents from a viewer itself (src/lib/charity/queries.ts reads only which kinds are
-- uploaded for them, with the service role; /documents/[id] checks the role), so it works the same before and after
-- this runs.
--
-- To undo: put back the two policies as they were:
--   charity_documents (20261110000009):
--     using ((public.is_charity_admin(charity_id) or public.is_platform_admin())
--            and (document_type <> 'bank_confirmation' or public.charity_can(charity_id, 'bank_view')))
--   storage.objects charity_documents_read (20261118000001, section 2).

-- 1 ---------------------------------------------------------------------------------------------------------
-- The document records.
drop policy if exists charity_documents_read on public.charity_documents;
create policy charity_documents_read on public.charity_documents for select to authenticated
  using ((public.is_platform_admin()
          or (public.is_charity_admin(charity_id) and public.charity_can(charity_id, 'details')))
         and (document_type <> 'bank_confirmation' or public.charity_can(charity_id, 'bank_view')));

-- 2 ---------------------------------------------------------------------------------------------------------
-- The files. The same path checks as 20261118000001; the folder is the charity's id.
drop policy if exists charity_documents_read on storage.objects;
create policy charity_documents_read on storage.objects for select to authenticated
  using (bucket_id = 'charity-documents'
         and name !~ '\.\.' and name !~ '^/' and strpos(name, chr(92)) = 0
         and (public.is_platform_admin()
              or (public.is_charity_admin(((storage.foldername(name))[1])::uuid)
                  and public.charity_can(((storage.foldername(name))[1])::uuid, 'details')
                  and (not public.document_is_bank_letter(name)
                       or public.charity_can(((storage.foldername(name))[1])::uuid, 'bank_view')))));
