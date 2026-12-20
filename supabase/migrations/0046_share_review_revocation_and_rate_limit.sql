-- Hardening for share-link review (issue #621).
-- Do NOT apply from the editor lane; applied by the coordinator with read-back verification.
-- Requires the 0045 tables. Create or replace plus explicit grants keep
-- re-applying this file safe.

-- 1) A revoked share link must stay revoked. Re-enabling previously reused the
--    same token and cleared revoked_at, so former URL holders regained access.
--    Now a re-enable of a revoked token raises instead of silently re-opening it;
--    the client mints a fresh token for every enable.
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

  v_hash := encode(sha256(convert_to(trim(p_token), 'UTF8')), 'hex');

  -- Serialize enable/disable for one token so a concurrent disable
  -- cannot be overwritten by an enable that read the pre-revoke row.
  perform pg_advisory_xact_lock(3, hashtext(v_hash));

  select id, owner_id, revoked_at into v_id, v_existing_owner, v_existing_revoked_at
  from public.studio_share_links
  where token_hash = v_hash;

  if v_id is not null then
    if v_existing_owner <> v_uid then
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

-- 2) The anonymous comment RPC counted recent rows then inserted separately,
--    so concurrent calls could pass the same admission check before any insert
--    was visible. Serialize per share and per client IP with transaction
--    advisory locks taken before the counts, held until commit (issue #621).
create or replace function public.post_share_review_comment(
  p_token text,
  p_author_name text,
  p_body text,
  p_time_ms integer default null,
  p_scene_id text default null
)
returns table (
  id uuid,
  project_id text,
  scene_id text,
  time_ms integer,
  author_name text,
  body text,
  created_at timestamptz,
  resolved boolean
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_hash text;
  v_share_id uuid;
  v_project_id text;
  v_author text;
  v_body text;
  v_headers jsonb;
  v_raw_ip text;
  v_ip_hash text;
  v_token_recent integer;
  v_ip_recent integer;
begin
  if p_token is null or char_length(trim(p_token)) = 0 then
    raise exception 'invalid_or_revoked_share_token';
  end if;

  v_author := trim(coalesce(p_author_name, ''));
  if char_length(v_author) = 0 or char_length(v_author) > 80 then
    raise exception 'invalid_author_name';
  end if;

  v_body := trim(coalesce(p_body, ''));
  if char_length(v_body) = 0 or char_length(v_body) > 2000 then
    raise exception 'invalid_comment_body';
  end if;

  v_hash := encode(sha256(convert_to(trim(p_token), 'UTF8')), 'hex');

  select l.id, l.project_id into v_share_id, v_project_id
  from public.studio_share_links l
  where l.token_hash = v_hash
    and l.revoked_at is null
    and (l.expires_at is null or l.expires_at > now());

  if v_share_id is null then
    raise exception 'invalid_or_revoked_share_token';
  end if;

  -- Derive the client IP hash (best effort, only when the proxy supplies it).
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    v_headers := null;
  end;

  -- Prefer the Cloudflare-set connecting IP, which the edge overwrites
  -- and a client cannot spoof, over x-forwarded-for, which a client can
  -- prepend when the ingress appends rather than overwrites (#621).
  v_raw_ip := coalesce(
    nullif(v_headers->>'cf-connecting-ip', ''),
    nullif(split_part(coalesce(v_headers->>'x-forwarded-for', ''), ',', 1), '')
  );

  if v_raw_ip is not null then
    v_ip_hash := encode(sha256(convert_to(trim(v_raw_ip), 'UTF8')), 'hex');
  end if;

  -- Serialize concurrent posts for the same share and the same client IP so
  -- the count-then-insert admission checks cannot race (issue #621). The
  -- locks are held until commit, so a completed insert is visible to the
  -- next waiter before it counts. Lock order is fixed (share then IP) to
  -- avoid deadlock.
  perform pg_advisory_xact_lock(1, hashtext(v_hash));
  if v_ip_hash is not null then
    perform pg_advisory_xact_lock(2, hashtext(v_ip_hash));
  end if;

  -- Revalidate under a row lock after taking the advisory locks, so a
  -- revoke that commits while this post waits cannot be slipped past:
  -- the row lock serializes against the upsert update either way.
  select l.id, l.project_id into v_share_id, v_project_id
  from public.studio_share_links l
  where l.token_hash = v_hash
    and l.revoked_at is null
    and (l.expires_at is null or l.expires_at > now())
  for update;

  if v_share_id is null then
    raise exception 'invalid_or_revoked_share_token';
  end if;

  -- Rate limit: max 20 comments per 10 minutes per share token.
  select count(*) into v_token_recent
  from public.studio_share_comments c
  where c.share_id = v_share_id
    and c.created_at > now() - interval '10 minutes';

  if v_token_recent >= 20 then
    raise exception 'rate_limit_exceeded';
  end if;

  -- Rate limit: max 10 comments per 10 minutes per client IP.
  if v_ip_hash is not null then
    select count(*) into v_ip_recent
    from public.studio_share_comments c
    where c.ip_hash = v_ip_hash
      and c.created_at > now() - interval '10 minutes';

    if v_ip_recent >= 10 then
      raise exception 'rate_limit_exceeded';
    end if;
  end if;

  return query
  insert into public.studio_share_comments (
    share_id,
    project_id,
    scene_id,
    time_ms,
    author_name,
    body,
    ip_hash
  )
  values (
    v_share_id,
    v_project_id,
    p_scene_id,
    case when p_time_ms is null then null else greatest(0, p_time_ms) end,
    v_author,
    v_body,
    v_ip_hash
  )
  returning
    studio_share_comments.id,
    studio_share_comments.project_id,
    studio_share_comments.scene_id,
    studio_share_comments.time_ms,
    studio_share_comments.author_name,
    studio_share_comments.body,
    studio_share_comments.created_at,
    studio_share_comments.resolved;
end;
$$;

revoke all on function public.upsert_share_review_link(text, text, boolean, timestamptz) from public;
grant execute on function public.upsert_share_review_link(text, text, boolean, timestamptz) to authenticated;
revoke all on function public.post_share_review_comment(text, text, text, integer, text) from public;
grant execute on function public.post_share_review_comment(text, text, text, integer, text) to anon, authenticated;
