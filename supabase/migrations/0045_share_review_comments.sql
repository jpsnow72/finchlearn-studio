-- Share-link reviewer comments backend persistence (issue #35).
-- Do NOT apply from the editor lane; applied by the coordinator with read-back verification.

create table if not exists public.studio_share_links (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  project_id text not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  expires_at timestamptz
);

create index if not exists studio_share_links_owner_project_idx
  on public.studio_share_links (owner_id, project_id);

create table if not exists public.studio_share_comments (
  id uuid primary key default gen_random_uuid(),
  share_id uuid not null references public.studio_share_links(id) on delete cascade,
  project_id text not null,
  scene_id text,
  time_ms integer check (time_ms is null or time_ms >= 0),
  author_name text not null check (char_length(trim(author_name)) between 1 and 80),
  body text not null check (char_length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  resolved boolean not null default false,
  deleted_at timestamptz,
  ip_hash text
);

create index if not exists studio_share_comments_share_created_idx
  on public.studio_share_comments (share_id, created_at desc);

create index if not exists studio_share_comments_project_idx
  on public.studio_share_comments (project_id, created_at asc);

create index if not exists studio_share_comments_ip_created_idx
  on public.studio_share_comments (ip_hash, created_at desc)
  where ip_hash is not null;

alter table public.studio_share_links enable row level security;
alter table public.studio_share_comments enable row level security;

-- Authenticated owners can manage their own share links. Anonymous clients have no direct access.
drop policy if exists "studio_share_links_owner_all" on public.studio_share_links;
create policy "studio_share_links_owner_all"
  on public.studio_share_links
  for all
  to authenticated
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

-- Authenticated owners can read and moderate comments across their shares.
drop policy if exists "studio_share_comments_owner_select" on public.studio_share_comments;
create policy "studio_share_comments_owner_select"
  on public.studio_share_comments
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.studio_share_links l
      where l.id = share_id
        and l.owner_id = auth.uid()
    )
  );

drop policy if exists "studio_share_comments_owner_update" on public.studio_share_comments;
create policy "studio_share_comments_owner_update"
  on public.studio_share_comments
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.studio_share_links l
      where l.id = share_id
        and l.owner_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.studio_share_links l
      where l.id = share_id
        and l.owner_id = auth.uid()
    )
  );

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

  select id, owner_id into v_id, v_existing_owner
  from public.studio_share_links
  where token_hash = v_hash;

  if v_id is not null then
    if v_existing_owner <> v_uid then
      raise exception 'forbidden_share_link';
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

create or replace function public.list_share_review_comments(p_token text)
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
begin
  if p_token is null or char_length(trim(p_token)) = 0 then
    raise exception 'invalid_or_revoked_share_token';
  end if;

  v_hash := encode(sha256(convert_to(trim(p_token), 'UTF8')), 'hex');

  select l.id into v_share_id
  from public.studio_share_links l
  where l.token_hash = v_hash
    and l.revoked_at is null
    and (l.expires_at is null or l.expires_at > now());

  if v_share_id is null then
    raise exception 'invalid_or_revoked_share_token';
  end if;

  return query
  select
    c.id,
    c.project_id,
    c.scene_id,
    c.time_ms,
    c.author_name,
    c.body,
    c.created_at,
    c.resolved
  from public.studio_share_comments c
  where c.share_id = v_share_id
    and c.deleted_at is null
  order by c.time_ms asc nulls first, c.created_at asc;
end;
$$;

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

  -- Rate limit: max 20 comments per 10 minutes per share token.
  select count(*) into v_token_recent
  from public.studio_share_comments c
  where c.share_id = v_share_id
    and c.created_at > now() - interval '10 minutes';

  if v_token_recent >= 20 then
    raise exception 'rate_limit_exceeded';
  end if;

  -- Rate limit: max 10 comments per 10 minutes per client IP (when header present).
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    v_headers := null;
  end;

  v_raw_ip := coalesce(
    nullif(split_part(coalesce(v_headers->>'x-forwarded-for', ''), ',', 1), ''),
    nullif(v_headers->>'cf-connecting-ip', '')
  );

  if v_raw_ip is not null then
    v_ip_hash := encode(sha256(convert_to(trim(v_raw_ip), 'UTF8')), 'hex');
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

revoke all on function public.list_share_review_comments(text) from public;
grant execute on function public.list_share_review_comments(text) to anon, authenticated;

revoke all on function public.post_share_review_comment(text, text, text, integer, text) from public;
grant execute on function public.post_share_review_comment(text, text, text, integer, text) to anon, authenticated;
