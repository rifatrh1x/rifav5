-- ============================================================================
-- Rifav — Dec 10 big update (run once in Supabase SQL Editor; safe to re-run)
-- ----------------------------------------------------------------------------
-- What this does:
--  1. Profile fields: relationship status, work, education, hobbies.
--  2. Chat customisation: conversation photo + theme, per-member nickname,
--     a safe RPC to set nicknames, and a policy so any group member can
--     invite people into a group conversation.
--  3. Story highlights table (snapshots of past stories) with RLS.
--  4. Repost-once: removes old duplicate reposts, then a unique index so a
--     user can repost the same post only once.
--  5. Username uniqueness: case-insensitive unique index (the plain unique
--     constraint already exists).
--  6. @mention notifications for posts, comments and messages (message
--     mentions only notify conversation members, and replace the generic
--     "sent you a message" notification for the mentioned person).
-- The frontend works before this runs (features degrade gracefully), but
-- mention notifications, nicknames/themes syncing across devices, profile
-- fields saving, highlights and DB-level repost/username enforcement need it.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Facebook-style profile fields
-- ----------------------------------------------------------------------------
alter table public.profiles
  add column if not exists relationship_status text
    check (relationship_status is null or char_length(relationship_status) <= 40),
  add column if not exists work_experience text
    check (work_experience is null or char_length(work_experience) <= 120),
  add column if not exists education text
    check (education is null or char_length(education) <= 120),
  add column if not exists hobbies text
    check (hobbies is null or char_length(hobbies) <= 160);

-- ----------------------------------------------------------------------------
-- 2. Chat customisation: group photo, theme, nicknames
-- ----------------------------------------------------------------------------
alter table public.conversations
  add column if not exists photo_url text,
  add column if not exists theme text
    check (theme is null or char_length(theme) <= 30);

alter table public.conversation_members
  add column if not exists nickname text
    check (nickname is null or char_length(nickname) <= 40);

-- Any member of a group conversation may add (invite) new members.
-- (Previously only the conversation creator could insert other members.)
drop policy if exists conversation_members_insert_group_invite
  on public.conversation_members;
create policy conversation_members_insert_group_invite
  on public.conversation_members for insert to authenticated
  with check (
    exists (
      select 1
      from public.conversations c
      join public.conversation_members me
        on me.conversation_id = c.id and me.user_id = auth.uid()
      where c.id = conversation_members.conversation_id
        and c.kind = 'group'
    )
  );

-- Set (or clear, with empty text) a member's nickname. Security definer so a
-- member can nickname the other person, not only themselves; it verifies the
-- caller and the target are both members of the conversation first.
create or replace function public.set_conversation_nickname(
  p_conversation_id uuid,
  p_target_user_id uuid,
  p_nickname text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  if not exists (
    select 1 from public.conversation_members
    where conversation_id = p_conversation_id and user_id = auth.uid()
  ) then
    raise exception 'not a member of this conversation';
  end if;
  update public.conversation_members
     set nickname = nullif(btrim(coalesce(p_nickname, '')), '')
   where conversation_id = p_conversation_id
     and user_id = p_target_user_id;
  if not found then
    raise exception 'target is not a member of this conversation';
  end if;
end;
$$;

revoke all on function public.set_conversation_nickname(uuid, uuid, text) from public;
grant execute on function public.set_conversation_nickname(uuid, uuid, text) to authenticated;

-- Live theme/photo updates for other members.
do $$
begin
  alter publication supabase_realtime add table public.conversations;
exception when duplicate_object then null;
end $$;

-- ----------------------------------------------------------------------------
-- 3. Story highlights (snapshot, so they survive story expiry)
-- ----------------------------------------------------------------------------
create table if not exists public.story_highlights (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 30),
  media_url text,
  media_type text check (media_type is null or media_type in ('image', 'text')),
  text_content text check (text_content is null or char_length(text_content) <= 500),
  background text,
  created_at timestamptz not null default now()
);

create index if not exists story_highlights_owner_idx
  on public.story_highlights (owner_id, created_at desc);

alter table public.story_highlights enable row level security;

drop policy if exists story_highlights_select on public.story_highlights;
create policy story_highlights_select on public.story_highlights
  for select to anon, authenticated
  using (true);

drop policy if exists story_highlights_insert on public.story_highlights;
create policy story_highlights_insert on public.story_highlights
  for insert to authenticated
  with check (owner_id = auth.uid());

drop policy if exists story_highlights_update on public.story_highlights;
create policy story_highlights_update on public.story_highlights
  for update to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

drop policy if exists story_highlights_delete on public.story_highlights;
create policy story_highlights_delete on public.story_highlights
  for delete to authenticated
  using (owner_id = auth.uid());

grant select on public.story_highlights to anon, authenticated;
grant insert, update, delete on public.story_highlights to authenticated;

-- ----------------------------------------------------------------------------
-- 4. Repost only once per user per post
-- ----------------------------------------------------------------------------
-- First remove any existing duplicate reposts (keep the earliest). Deleting
-- them also decrements the repost counters via the existing triggers.
delete from public.posts p
using public.posts keep
where p.kind = 'repost'
  and keep.kind = 'repost'
  and p.author_id = keep.author_id
  and p.original_post_id = keep.original_post_id
  and p.original_post_id is not null
  and (keep.created_at < p.created_at
       or (keep.created_at = p.created_at and keep.id < p.id));

create unique index if not exists posts_repost_once_idx
  on public.posts (author_id, original_post_id)
  where kind = 'repost' and original_post_id is not null;

-- ----------------------------------------------------------------------------
-- 5. Username can never be taken twice (case-insensitive safety net;
--    profiles.username already has a plain unique constraint)
-- ----------------------------------------------------------------------------
create unique index if not exists profiles_username_lower_idx
  on public.profiles (lower(username));

-- ----------------------------------------------------------------------------
-- 6. @mention notifications (posts, comments, messages)
-- ----------------------------------------------------------------------------
-- Parses @username tokens, looks the users up and notifies them.
-- For messages, p_conversation_id restricts mentions to conversation members.
create or replace function public.notify_mentions(
  p_content text,
  p_actor uuid,
  p_post_id uuid default null,
  p_comment_id uuid default null,
  p_conversation_id uuid default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_username text;
  v_target uuid;
begin
  if p_content is null or position('@' in p_content) = 0 then
    return;
  end if;
  for v_username in
    select distinct lower(m[1])
    from regexp_matches(p_content, '@([a-zA-Z0-9_.]{3,24})', 'g') as m
  loop
    -- A trailing dot is usually sentence punctuation, not part of the name.
    v_username := rtrim(v_username, '.');
    if char_length(v_username) < 3 then
      continue;
    end if;
    select id into v_target
    from public.profiles
    where lower(username) = v_username;
    if v_target is null or v_target = p_actor then
      continue;
    end if;
    if p_conversation_id is not null and not exists (
      select 1 from public.conversation_members
      where conversation_id = p_conversation_id and user_id = v_target
    ) then
      continue;
    end if;
    -- notify(recipient, actor, type, post, comment, group, conversation)
    perform public.notify(
      v_target, p_actor, 'mention',
      p_post_id, p_comment_id, null, p_conversation_id
    );
  end loop;
end;
$$;

create or replace function public.tg_post_mentions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Reposts carry no new text; quotes and normal posts can mention people.
  if new.kind <> 'repost' then
    perform public.notify_mentions(new.content, new.author_id, new.id, null, null);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_post_mentions on public.posts;
create trigger trg_post_mentions
  after insert on public.posts
  for each row execute function public.tg_post_mentions();

create or replace function public.tg_comment_mentions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.notify_mentions(
    new.content, new.author_id, new.post_id, new.id, null
  );
  return new;
end;
$$;

drop trigger if exists trg_comment_mentions on public.comments;
create trigger trg_comment_mentions
  after insert on public.comments
  for each row execute function public.tg_comment_mentions();

-- Messages: mentioned members get a 'mention' notification INSTEAD of the
-- generic 'message' one (no double ding), everyone else gets 'message'.
create or replace function public.tg_messages()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_mentioned text[];
begin
  update public.conversations
     set last_message_at = new.created_at
   where id = new.conversation_id;

  select coalesce(array_agg(distinct rtrim(lower(m[1]), '.')), '{}')
    into v_mentioned
  from regexp_matches(coalesce(new.content, ''), '@([a-zA-Z0-9_.]{3,24})', 'g') as m;

  for r in
    select cm.user_id, p.username
    from public.conversation_members cm
    join public.profiles p on p.id = cm.user_id
    where cm.conversation_id = new.conversation_id
      and cm.user_id <> new.sender_id
      and not cm.is_muted
  loop
    if lower(r.username) = any (v_mentioned) then
      perform public.notify(
        r.user_id, new.sender_id, 'mention',
        null, null, null, new.conversation_id
      );
    else
      perform public.notify(
        r.user_id, new.sender_id, 'message',
        null, null, null, new.conversation_id
      );
    end if;
  end loop;
  return new;
end;
$$;
-- (the existing messages_after_insert trigger already calls tg_messages())

-- ============================================================================
-- Done. No data is deleted except duplicate reposts (step 4).
-- ============================================================================
