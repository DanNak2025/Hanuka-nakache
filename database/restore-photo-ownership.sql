-- Historical owner-only policy. Superseded by allow-family-photo-removal.sql.
-- Apply only to intentionally restore owner-only deletion.
-- Restores deletion by the uploading browser only. No family rows are changed.
begin;
do $patch$
declare
  definition text;
  broad text := 'delete from public.photos where coalesce(client_id, ''legacy-p-'' || id) = client;';
  restricted text := 'delete from public.photos where coalesce(client_id, ''legacy-p-'' || id) = client and owner_digest = owner_hash;';
begin
  select pg_get_functiondef('hanoucca_private.memories(text,text,text,jsonb)'::regprocedure) into definition;
  if strpos(definition, broad) > 0 then
    execute replace(definition, broad, restricted);
  elsif strpos(definition, restricted) = 0
    and strpos(definition, 'delete from public.photos where client_id = client and owner_digest = owner_hash;') = 0 then
    raise exception 'Unexpected function definition. No changes applied.';
  end if;
end $patch$;

do $verify$
declare
  invitation text := substr(md5(random()::text) || md5(random()::text), 1, 48);
  uploader text := repeat('a', 48);
  other_browser text := repeat('b', 48);
  test_id text := 'codex-test-' || gen_random_uuid()::text;
begin
  begin
    insert into hanoucca_private.invitation(digest) values (sha256(convert_to(invitation, 'UTF8')));
    perform public.hanoucca_memories(invitation, uploader, 'add', jsonb_build_object(
      'collection', 'photos', 'id', test_id, 'url', 'https://example.com/test.jpg'));
    begin
      perform public.hanoucca_memories(invitation, other_browser, 'remove', jsonb_build_object('collection', 'photos', 'id', test_id));
      raise exception 'Another browser was allowed to delete this photo';
    exception when sqlstate 'PT404' then null;
    end;
    if not exists(select from public.photos where client_id = test_id) then
      raise exception 'The test photo disappeared before its owner deleted it';
    end if;
    perform public.hanoucca_memories(invitation, uploader, 'remove', jsonb_build_object('collection', 'photos', 'id', test_id));
    if exists(select from public.photos where client_id = test_id) then
      raise exception 'The owner could not delete the test photo';
    end if;
    begin
      perform public.hanoucca_memories(null, uploader, 'read', '{}'::jsonb);
      raise exception 'An invalid invitation was accepted';
    exception when sqlstate 'PT403' then null;
    end;
    -- Roll back all synthetic test rows, including the temporary invitation.
    raise sqlstate 'ZX001';
  exception when sqlstate 'ZX001' then null;
  end;
end $verify$;
commit;
select 'PASS: own-photo deletion allowed; other browsers rejected; all test rows rolled back' as verification;
