create or replace function public.upsert_share_review_link(
  p_token text,
  p_project_id text,
  p_enabled boolean,
  p_expires_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_hash text;
  v_id uuid;
  v_existing_owner uuid;
  v_project text;
  v_existing_revoked_at timestamptz;
begin
  if v_uid is null then
    raise exception 'authentication_required';
  end if;
  if p_token is null or char_length(trim(p_token)) = 0 then
    raise exception 'invalid_share_token';
  end if;
  if p_project_id is null or char_length(trim(p_project_id)) = 0 then
    raise exception 'invalid_project_id';
  end if;

  perform pg_advisory_xact_lock(4, hashtext(v_uid::text || ':' || trim(p_project_id)));
  v_hash := encode(sha256(convert_to(trim(p_token), 'UTF8')), 'hex');

  -- Serialize enable/disable for one token so a concurrent disable
  -- cannot be overwritten by an enable that read the pre-revoke row.
  perform pg_advisory_xact_lock(3, hashtext(v_hash));

  select project_id, id, owner_id, revoked_at into v_project, v_id, v_existing_owner, v_existing_revoked_at
  from public.studio_share_links
  where token_hash = v_hash;

  if p_enabled then
    update public.studio_share_links set revoked_at = now()
    where owner_id = v_uid and project_id = trim(p_project_id)
      and revoked_at is null and token_hash <> v_hash;
  end if;

  if v_id is not null then
    if v_existing_owner <> v_uid or v_project <> trim(p_project_id) then
      raise exception 'forbidden_share_link';
    end if;
    -- A previously revoked token must not be revived: re-enabling has to
    -- supply a fresh token (issue #621).
    if p_enabled and v_existing_revoked_at is not null then
      raise exception 'revoked_share_token';
    end if;
    update public.studio_share_links
    set
      revoked_at = case when p_enabled then null else now() end,
      expires_at = case when p_enabled then p_expires_at else expires_at end
    where id = v_id;
    return v_id;
  end if;

  insert into public.studio_share_links (token_hash, project_id, owner_id, revoked_at, expires_at)
  values (
    v_hash,
    trim(p_project_id),
    v_uid,
    case when p_enabled then null else now() end,
    p_expires_at
  )
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.revoke_project_review_links(p_project_id text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'authentication_required';
  end if;
  if p_project_id is null or char_length(trim(p_project_id)) = 0 then
    raise exception 'invalid_project_id';
  end if;
  perform pg_advisory_xact_lock(4, hashtext(v_uid::text || ':' || trim(p_project_id)));
  update public.studio_share_links set revoked_at = now()
  where owner_id = v_uid and project_id = trim(p_project_id)
    and revoked_at is null;
end;
$$;

revoke all on function public.revoke_project_review_links(text) from public, anon;
grant execute on function public.revoke_project_review_links(text) to authenticated;
