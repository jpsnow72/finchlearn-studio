-- Studio #627 item 2: deleting a project must revoke its review links.
--
-- Project deletion used to delete only the public.studio_projects row
-- (apps/editor/src/cloud.ts). The review registry in
-- public.studio_share_links stores the project id as text with no
-- foreign key to the project row, and the reviewer RPCs
-- (list_share_review_comments / post_share_review_comment) validate
-- the registry entry on its own, so a holder of an active review URL
-- could keep reading and posting comments after the owner deleted
-- the project.
--
-- delete_studio_project is the single server-side deletion operation:
-- in one transaction (one function call) it revokes every active
-- review link for the project and then deletes the project row. The
-- editor's deleteCloudProject calls this RPC instead of deleting the
-- row directly, so there is no window and no client-side ordering in
-- which the project is gone but a review link still works. Revoking
-- first also means a later failure in the same call rolls the
-- revocation back with the delete, never the other way round.
--
-- The revocation takes the same per-project advisory lock (lock 4,
-- owner plus project) as upsert_share_review_link and
-- revoke_project_review_links in migration 0109, so a concurrent
-- enable or rotate for the same project serializes against the
-- deletion instead of reviving a link for a deleted project.
--
-- Do not apply from a build lane; the coordinator applies with
-- read-back verification. Requires 0045 (studio_projects is older)
-- and 0109.

create or replace function public.delete_studio_project(
  p_project_id text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_deleted integer := 0;
begin
  if v_uid is null then
    raise exception 'authentication_required';
  end if;
  if p_project_id is null or char_length(trim(p_project_id)) = 0 then
    raise exception 'invalid_project_id';
  end if;

  perform pg_advisory_xact_lock(4, hashtext(v_uid::text || ':' || trim(p_project_id)));

  -- Revoke the project's review links inside the same operation.
  update public.studio_share_links set revoked_at = now()
  where owner_id = v_uid and project_id = trim(p_project_id)
    and revoked_at is null;

  delete from public.studio_projects
  where id::text = trim(p_project_id)
    and user_id = v_uid;
  get diagnostics v_deleted = row_count;

  return v_deleted > 0;
end;
$$;

revoke all on function public.delete_studio_project(text) from public, anon;
grant execute on function public.delete_studio_project(text) to authenticated;
