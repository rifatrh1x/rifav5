-- ============================================================================
-- Rifav fix round 5 — run ONCE in the Supabase SQL Editor.
-- Safe to run more than once (every statement is idempotent).
--
-- Contents:
--   1. profiles.hide_follow_counts (follower-count privacy, "Only me")
--   2. can_view_story() helper (mirrors the stories SELECT policy)
--   3. story_likes + story_comments tables (Vibe like + comment) with RLS
--   4. increment_post_view() RPC (video view counts)
--   5. Group invite: any group member may add members (was owner/admin only)
--   6. conversations_delete policy (lets the creator / last remaining member
--      remove a conversation row after leaving it)
-- ============================================================================

-- 1. Follower-count privacy ---------------------------------------------------
alter table public.profiles
  add column if not exists hide_follow_counts boolean not null default false;

-- 2. Story visibility helper ---------------------------------------------------
-- Same rule as the stories_select policy: the author, anyone for a public
-- author's live story, and followers of a private author.
create or replace function public.can_view_story(s_id uuid)
returns boolean language sql security definer set search_path = public as $$
  select exists (
    select 1 from public.stories s
    where s.id = s_id
      and (
        s.author_id = auth.uid()
        or (s.expires_at > now() and (
             exists (select 1 from public.profiles pr where pr.id = s.author_id and pr.is_private = false)
             or public.is_following(auth.uid(), s.author_id)))
      )
  );
$$;

-- 3. Vibe (story) likes + comments ---------------------------------------------
create table if not exists public.story_likes (
  story_id uuid not null references public.stories (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (story_id, user_id)
);

create table if not exists public.story_comments (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  content text not null check (char_length(content) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists story_comments_story_idx on public.story_comments (story_id, created_at);

alter table public.story_likes enable row level security;
alter table public.story_comments enable row level security;

drop policy if exists story_likes_select on public.story_likes;
create policy story_likes_select on public.story_likes for select
  using (
    user_id = auth.uid()
    or public.can_view_story(story_id)
    or exists (select 1 from public.stories s where s.id = story_id and s.author_id = auth.uid())
  );
drop policy if exists story_likes_insert on public.story_likes;
create policy story_likes_insert on public.story_likes for insert
  with check (user_id = auth.uid() and public.can_view_story(story_id));
drop policy if exists story_likes_delete on public.story_likes;
create policy story_likes_delete on public.story_likes for delete
  using (user_id = auth.uid());

drop policy if exists story_comments_select on public.story_comments;
create policy story_comments_select on public.story_comments for select
  using (
    user_id = auth.uid()
    or public.can_view_story(story_id)
    or exists (select 1 from public.stories s where s.id = story_id and s.author_id = auth.uid())
  );
drop policy if exists story_comments_insert on public.story_comments;
create policy story_comments_insert on public.story_comments for insert
  with check (user_id = auth.uid() and public.can_view_story(story_id));
drop policy if exists story_comments_delete on public.story_comments;
create policy story_comments_delete on public.story_comments for delete
  using (
    user_id = auth.uid()
    or exists (select 1 from public.stories s where s.id = story_id and s.author_id = auth.uid())
  );

grant select, insert, update, delete on public.story_likes to anon, authenticated;
grant select, insert, update, delete on public.story_comments to anon, authenticated;
grant all privileges on public.story_likes to service_role;
grant all privileges on public.story_comments to service_role;

-- 4. Video view counts -----------------------------------------------------------
-- posts.view_count already exists; this RPC is how clients bump it.
-- Only counts views of posts the caller may actually see, and never counts
-- the author watching their own video.
create or replace function public.increment_post_view(p_post_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.posts
     set view_count = view_count + 1
   where id = p_post_id
     and author_id <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid)
     and public.can_view_post(p_post_id);
end $$;
grant execute on function public.increment_post_view(uuid) to authenticated;

-- 5. Group invites by any member ---------------------------------------------------
drop policy if exists group_members_insert on public.group_members;
create policy group_members_insert on public.group_members for insert
  with check (
    user_id = auth.uid()
    or public.group_role(group_id, auth.uid()) in ('owner', 'admin')
    or public.is_group_member(group_id, auth.uid())
  );

-- 6. Conversation cleanup ----------------------------------------------------------
-- After a user removes their own conversation_members row, the conversation
-- row itself may be deleted by its creator, or when no members remain
-- (orphan cleanup). Membership removal itself is already allowed by the
-- existing conversation_members_delete policy. The member count goes through
-- a security-definer helper because RLS hides other members' rows from a
-- user who has just left.
create or replace function public.conversation_member_count(cid uuid)
returns integer language sql security definer set search_path = public as $$
  select count(*)::integer from public.conversation_members where conversation_id = cid;
$$;
grant execute on function public.conversation_member_count(uuid) to authenticated;

drop policy if exists conversations_delete on public.conversations;
create policy conversations_delete on public.conversations for delete
  using (
    created_by = auth.uid()
    or public.conversation_member_count(id) = 0
  );
