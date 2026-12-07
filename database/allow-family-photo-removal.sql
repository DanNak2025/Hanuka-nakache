-- Current policy: an invited family member may delete any uploaded photo.
-- Apply to project qcpmysfjpmjucswxbppy. Existing family rows are never changed.
begin;
do $patch$
declare
  definition text;
  restricted text := 'delete from public.photos where coalesce(client_id, ''legacy-p-'' || id) = client and owner_digest = owner_hash;';
  broad text := 'delete from public.photos where coalesce(client_id, ''legacy-p-'' || id) = client;';
begin
  select pg_get_functiondef('hanoucca_private.memories(text,text,text,jsonb)'::regprocedure) into definition;
  if strpos(definition, restricted) > 0 then
    execute replace(definition, restricted, broad);
  elsif strpos(definition, broad) = 0 then
    raise exception 'Unexpected function definition. No changes applied.';
  end if;
end $patch$;

do $verify$
declare
  invitation text := substr(md5(random()::text) || md5(random()::text), 1, 48);
  uploader text := repeat('a', 48);
  other_browser text := repeat('b', 48);
  test_id text := 'codex-test-' || gen_random_uuid()::text;
  legacy_id text;
begin
  begin
    insert into hanoucca_private.invitation(digest) values (sha256(convert_to(invitation, 'UTF8')));
    perform public.hanoucca_memories(invitation, uploader, 'add', jsonb_build_object('collection', 'photos', 'id', test_id, 'url', 'https://example.com/test.jpg'));
    perform public.hanoucca_memories(invitation, other_browser, 'remove', jsonb_build_object('collection', 'photos', 'id', test_id));
    if exists(select from public.photos where client_id = test_id) then raise exception 'Cross-browser deletion failed'; end if;
    perform public.hanoucca_memories(invitation, uploader, 'add', jsonb_build_object('collection', 'photos', 'id', test_id, 'url', 'https://example.com/test.jpg'));
    update public.photos set client_id = null where client_id = test_id returning 'legacy-p-' || id into legacy_id;
    perform public.hanoucca_memories(invitation, other_browser, 'remove', jsonb_build_object('collection', 'photos', 'id', legacy_id));
    if exists(select from public.photos where 'legacy-p-' || id = legacy_id) then raise exception 'Legacy photo deletion failed'; end if;
    perform public.hanoucca_memories(invitation, uploader, 'add', jsonb_build_object('collection', 'blessings', 'id', test_id, 'author', 'Test', 'text', 'Synthetic transaction'));
    begin
      perform public.hanoucca_memories(invitation, other_browser, 'remove', jsonb_build_object('collection', 'blessings', 'id', test_id));
      raise exception 'Blessing ownership restriction lost';
    exception when sqlstate 'PT404' then null;
    end;
    begin
      perform public.hanoucca_memories(null, other_browser, 'remove', jsonb_build_object('collection', 'photos', 'id', test_id));
      raise exception 'Invitation validation lost';
    exception when sqlstate 'PT403' then null;
    end;
    raise sqlstate 'ZX001';
  exception when sqlstate 'ZX001' then null;
  end;
end $verify$;
commit;
select 'PASS: invited family members can delete uploaded and legacy photos across browsers; invitation and blessing protections preserved; test rows rolled back' as verification;
