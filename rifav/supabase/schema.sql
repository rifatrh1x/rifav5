-- ============================================================================
-- Rifav — complete Supabase schema
-- Run this whole file once in: Supabase Dashboard -> SQL Editor -> New query
-- Requires: a fresh Supabase project (Postgres 15+). Safe to run once.
-- ============================================================================

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Utility: keep updated_at fresh
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ============================================================================
-- PROFILES
-- ============================================================================
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_.]{3,24}$'),
  display_name text not null default '',
  bio text not null default '' check (char_length(bio) <= 160),
  avatar_url text,
  cover_url text,
  website text,
  location text,
  is_private boolean not null default false,
  focus_mode boolean not null default false,          -- hide like/follower counts
  hide_follow_counts boolean not null default false,  -- only the owner sees follower/following counts
  quiet_hours_enabled boolean not null default false, -- pause notifications
  quiet_hours_start time,
  quiet_hours_end time,
  followers_count integer not null default 0,
  following_count integer not null default 0,
  posts_count integer not null default 0,
  is_admin boolean not null default false,            -- moderation dashboard
  is_verified boolean not null default false,         -- verified badge (granted by admins)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- ============================================================================
-- SOCIAL GRAPH: follows, follow requests, blocks, mutes, close circle
-- ============================================================================
create table public.follows (
  follower_id uuid not null references public.profiles (id) on delete cascade,
  following_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  check (follower_id <> following_id)
);

create table public.follow_requests (
  requester_id uuid not null references public.profiles (id) on delete cascade,
  target_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  created_at timestamptz not null default now(),
  primary key (requester_id, target_id)
);

create table public.blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create table public.mutes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  muted_user_id uuid references public.profiles (id) on delete cascade,
  muted_word text,
  created_at timestamptz not null default now(),
  check (muted_user_id is not null or muted_word is not null)
);

-- Close Circle: a private list of close friends per user
create table public.close_circle (
  owner_id uuid not null references public.profiles (id) on delete cascade,
  member_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner_id, member_id),
  check (owner_id <> member_id)
);

-- Mood Status: emoji + short text on a profile, auto-expires
create table public.mood_statuses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  emoji text not null default '🙂',
  text text not null default '' check (char_length(text) <= 60),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  created_at timestamptz not null default now()
);

-- ============================================================================
-- BADGES (friendly achievements, no toxic metrics)
-- ============================================================================
create table public.badges (
  id text primary key,               -- e.g. 'first_post', 'streak_7', 'popular', 'group_builder'
  name text not null,
  description text not null default '',
  icon text not null default '🏅',
  created_at timestamptz not null default now()
);

create table public.user_badges (
  user_id uuid not null references public.profiles (id) on delete cascade,
  badge_id text not null references public.badges (id) on delete cascade,
  awarded_at timestamptz not null default now(),
  primary key (user_id, badge_id)
);

insert into public.badges (id, name, description, icon) values
  ('first_post',    'First Post',    'Shared your very first post on Rifav', '🌱'),
  ('streak_7',      '7-Day Streak',  'Visited Rifav 7 days in a row',        '🔥'),
  ('popular',       'Popular',       'One of your posts reached 100 likes',   '⭐'),
  ('group_builder', 'Group Builder', 'Created a group with 10+ members',     '🏗️'),
  ('storyteller',   'Storyteller',   'Posted 10 Vibes (stories)',            '📖'),
  ('kind_voice',    'Kind Voice',    'Left 50 supportive comments',          '💬')
on conflict (id) do nothing;

-- ============================================================================
-- POSTS
-- visibility: 'public' | 'followers' | 'private' | 'circle' (Close Circle)
-- kind: 'post' | 'repost' | 'quote' | 'voice' | 'confession'
-- scheduled_for: Time Capsule — posts with a future time stay hidden until due
-- ============================================================================
create table public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles (id) on delete cascade,
  content text not null default '' check (char_length(content) <= 2000),
  kind text not null default 'post' check (kind in ('post', 'repost', 'quote', 'voice', 'confession')),
  visibility text not null default 'public' check (visibility in ('public', 'followers', 'private', 'circle')),
  original_post_id uuid references public.posts (id) on delete set null, -- repost / quote source
  group_id uuid,                                    -- FK added after groups table
  is_anonymous boolean not null default false,      -- group confessions hide the author
  audio_url text,                                   -- voice posts
  audio_duration_sec integer,
  scheduled_for timestamptz,                        -- Time Capsule
  published_at timestamptz not null default now(),
  edited_at timestamptz,
  like_count integer not null default 0,
  comment_count integer not null default 0,
  repost_count integer not null default 0,
  view_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger posts_updated_at before update on public.posts
  for each row execute function public.set_updated_at();

create table public.post_media (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  media_type text not null check (media_type in ('image', 'video')),
  url text not null,
  position integer not null default 0,
  created_at timestamptz not null default now()
);

-- Threaded comments (parent_id = null for top-level)
create table public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  author_id uuid not null references public.profiles (id) on delete cascade,
  parent_id uuid references public.comments (id) on delete cascade,
  content text not null check (char_length(content) between 1 and 1000),
  like_count integer not null default 0,
  edited_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger comments_updated_at before update on public.comments
  for each row execute function public.set_updated_at();

create table public.likes (
  user_id uuid not null references public.profiles (id) on delete cascade,
  post_id uuid references public.posts (id) on delete cascade,
  comment_id uuid references public.comments (id) on delete cascade,
  created_at timestamptz not null default now(),
  check ((post_id is not null) <> (comment_id is not null))
);
create unique index likes_post_unique on public.likes (user_id, post_id) where post_id is not null;
create unique index likes_comment_unique on public.likes (user_id, comment_id) where comment_id is not null;
-- No primary key is possible here (post_id / comment_id are mutually
-- exclusive and nullable), but `likes` is in the supabase_realtime
-- publication, which publishes DELETEs — without a PK Postgres then refuses
-- every delete touching a likes row ("does not have a replica identity and
-- publishes deletes"), which also breaks deleting liked posts/comments.
-- REPLICA IDENTITY FULL makes Postgres log the whole old row instead.
alter table public.likes replica identity full;

-- Emoji reactions on posts: ❤️ 😂 😮 😢 🔥 👏
create table public.reactions (
  user_id uuid not null references public.profiles (id) on delete cascade,
  post_id uuid not null references public.posts (id) on delete cascade,
  emoji text not null check (emoji in ('❤️', '😂', '😮', '😢', '🔥', '👏')),
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

-- ============================================================================
-- BOOKMARKS (private saves, optional collections)
-- ============================================================================
create table public.bookmark_collections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  created_at timestamptz not null default now()
);

create table public.bookmarks (
  user_id uuid not null references public.profiles (id) on delete cascade,
  post_id uuid not null references public.posts (id) on delete cascade,
  collection_id uuid references public.bookmark_collections (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

-- ============================================================================
-- POLLS (attached to a post) + votes
-- ============================================================================
create table public.polls (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null unique references public.posts (id) on delete cascade,
  question text not null check (char_length(question) between 1 and 200),
  options jsonb not null,  -- array of strings, 2..4 items
  expires_at timestamptz,
  total_votes integer not null default 0,
  created_at timestamptz not null default now()
);

create table public.poll_votes (
  poll_id uuid not null references public.polls (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  option_index integer not null check (option_index >= 0 and option_index < 4),
  created_at timestamptz not null default now(),
  primary key (poll_id, user_id)
);

-- ============================================================================
-- VIBES — 24-hour disappearing stories
-- ============================================================================
create table public.stories (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles (id) on delete cascade,
  media_type text not null check (media_type in ('image', 'text')),
  media_url text,
  text_content text not null default '',
  background text not null default 'linear-gradient(135deg,#7c3aed,#ec4899,#f97316)',
  view_count integer not null default 0,
  expires_at timestamptz not null default (now() + interval '24 hours'),
  created_at timestamptz not null default now()
);

create table public.story_views (
  story_id uuid not null references public.stories (id) on delete cascade,
  viewer_id uuid not null references public.profiles (id) on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key (story_id, viewer_id)
);

-- Likes on Vibes (heart button in the story viewer)
create table public.story_likes (
  story_id uuid not null references public.stories (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (story_id, user_id)
);

-- Comments / replies on Vibes
create table public.story_comments (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  content text not null check (char_length(content) between 1 and 500),
  created_at timestamptz not null default now()
);

-- ============================================================================
-- DAILY PROMPT — one community question per day
-- ============================================================================
create table public.daily_prompts (
  id uuid primary key default gen_random_uuid(),
  prompt_date date not null unique default current_date,
  question text not null,
  created_at timestamptz not null default now()
);

create table public.prompt_answers (
  id uuid primary key default gen_random_uuid(),
  prompt_id uuid not null references public.daily_prompts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  content text not null check (char_length(content) between 1 and 500),
  like_count integer not null default 0,
  created_at timestamptz not null default now(),
  unique (prompt_id, user_id)
);

-- ============================================================================
-- GROUPS
-- ============================================================================
create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  slug text not null unique check (slug ~ '^[a-z0-9-]{3,40}$'),
  description text not null default '' check (char_length(description) <= 500),
  rules text not null default '',
  cover_url text,
  privacy text not null default 'public' check (privacy in ('public', 'private')),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  allow_confessions boolean not null default false, -- anonymous confession space
  member_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger groups_updated_at before update on public.groups
  for each row execute function public.set_updated_at();

-- posts.group_id can now point at groups
alter table public.posts
  add constraint posts_group_id_fk foreign key (group_id)
  references public.groups (id) on delete cascade;

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'moderator', 'member')),
  status text not null default 'member' check (status in ('pending', 'member', 'banned')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

-- Group post approval queue: every post made inside a group gets a row here.
create table public.group_posts (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  post_id uuid not null unique references public.posts (id) on delete cascade,
  status text not null default 'approved' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.group_invites (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  code text not null unique default encode(gen_random_bytes(9), 'hex'),
  created_by uuid not null references public.profiles (id) on delete cascade,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

-- ============================================================================
-- MESSAGING — conversations, members, messages
-- kind: 'direct' | 'group'. Requests: a direct conversation started by a
-- non-follower stays is_request = true in the recipient's inbox until accepted.
-- ============================================================================
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'direct' check (kind in ('direct', 'group')),
  title text,                                   -- group chats only
  group_id uuid references public.groups (id) on delete cascade,
  created_by uuid references public.profiles (id) on delete set null,
  is_request boolean not null default false,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  last_read_at timestamptz not null default now(),
  is_muted boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  content text not null default '' check (char_length(content) <= 4000),
  media_url text,
  media_type text check (media_type in ('image', 'audio')),  -- audio = voice note
  reply_to_id uuid references public.messages (id) on delete set null,
  is_deleted boolean not null default false,
  created_at timestamptz not null default now()
);

-- ============================================================================
-- NOTIFICATIONS
-- type: 'like' | 'comment' | 'reply' | 'follow' | 'follow_request' |
--       'mention' | 'repost' | 'group_invite' | 'message' | 'badge'
-- ============================================================================
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,   -- recipient
  actor_id uuid references public.profiles (id) on delete cascade,           -- who did it
  type text not null check (type in ('like','comment','reply','follow','follow_request','mention','repost','group_invite','message','badge')),
  post_id uuid references public.posts (id) on delete cascade,
  comment_id uuid references public.comments (id) on delete cascade,
  group_id uuid references public.groups (id) on delete cascade,
  conversation_id uuid references public.conversations (id) on delete cascade,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

-- ============================================================================
-- MODERATION — reports
-- ============================================================================
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  reported_user_id uuid references public.profiles (id) on delete cascade,
  post_id uuid references public.posts (id) on delete cascade,
  comment_id uuid references public.comments (id) on delete cascade,
  group_id uuid references public.groups (id) on delete cascade,
  reason text not null check (char_length(reason) between 3 and 500),
  status text not null default 'open' check (status in ('open', 'reviewed', 'actioned', 'dismissed')),
  reviewed_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

-- ============================================================================
-- PUSH NOTIFICATIONS — one row per browser subscription (Web Push / VAPID).
-- Filled in by the app after the user grants notification permission; a
-- server-side sender (Edge Function or any host running `web-push`) reads
-- these rows with the service-role key and delivers the pushes.
-- ============================================================================
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  endpoint text not null unique,
  subscription jsonb not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger push_subs_updated_at before update on public.push_subscriptions
  for each row execute function public.set_updated_at();

-- ============================================================================
-- INDEXES
-- ============================================================================
create index posts_author_idx        on public.posts (author_id, created_at desc);
create index posts_feed_idx          on public.posts (published_at desc) where scheduled_for is null;
create index posts_group_idx         on public.posts (group_id, created_at desc);
create index posts_original_idx      on public.posts (original_post_id);
create index post_media_post_idx     on public.post_media (post_id, position);
create index comments_post_idx       on public.comments (post_id, created_at);
create index comments_parent_idx     on public.comments (parent_id);
create index likes_post_idx          on public.likes (post_id);
create index likes_comment_idx       on public.likes (comment_id);
create index reactions_post_idx      on public.reactions (post_id);
create index follows_follower_idx    on public.follows (follower_id);
create index follows_following_idx   on public.follows (following_id);
create index bookmarks_user_idx      on public.bookmarks (user_id, created_at desc);
create index stories_author_idx      on public.stories (author_id, expires_at);
create index story_comments_story_idx on public.story_comments (story_id, created_at);
create index group_members_user_idx  on public.group_members (user_id);
create index group_posts_group_idx   on public.group_posts (group_id, status);
create index messages_conv_idx       on public.messages (conversation_id, created_at desc);
create index conv_members_user_idx   on public.conversation_members (user_id);
create index notifications_user_idx  on public.notifications (user_id, is_read, created_at desc);
create index mood_user_idx           on public.mood_statuses (user_id, expires_at desc);
create index profiles_username_idx   on public.profiles (username);
create index reports_status_idx      on public.reports (status, created_at desc);
create index push_subs_user_idx      on public.push_subscriptions (user_id);

-- ============================================================================
-- HELPER FUNCTIONS (security definer — used by RLS policies, bypass inner RLS)
-- ============================================================================
create or replace function public.is_following(viewer uuid, target uuid)
returns boolean language sql security definer set search_path = public as $$
  select exists (select 1 from public.follows f
                 where f.follower_id = viewer and f.following_id = target);
$$;

create or replace function public.blocked_either_way(a uuid, b uuid)
returns boolean language sql security definer set search_path = public as $$
  select exists (select 1 from public.blocks bl
                 where (bl.blocker_id = a and bl.blocked_id = b)
                    or (bl.blocker_id = b and bl.blocked_id = a));
$$;

create or replace function public.is_group_member(gid uuid, uid uuid)
returns boolean language sql security definer set search_path = public as $$
  select exists (select 1 from public.group_members gm
                 where gm.group_id = gid and gm.user_id = uid and gm.status = 'member');
$$;

create or replace function public.group_role(gid uuid, uid uuid)
returns text language sql security definer set search_path = public as $$
  select gm.role from public.group_members gm
  where gm.group_id = gid and gm.user_id = uid and gm.status = 'member';
$$;

create or replace function public.is_conversation_member(cid uuid, uid uuid)
returns boolean language sql security definer set search_path = public as $$
  select exists (select 1 from public.conversation_members cm
                 where cm.conversation_id = cid and cm.user_id = uid);
$$;

create or replace function public.conversation_member_count(cid uuid)
returns integer language sql security definer set search_path = public as $$
  select count(*)::integer from public.conversation_members where conversation_id = cid;
$$;

create or replace function public.is_admin_user(uid uuid)
returns boolean language sql security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = uid), false);
$$;

-- Central visibility rule for a single post.
create or replace function public.can_view_post(p_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  p public.posts%rowtype;
  viewer uuid := auth.uid();
begin
  select * into p from public.posts where id = p_id;
  if not found then return false; end if;
  if p.author_id = viewer then return true; end if;
  if viewer is not null and public.blocked_either_way(viewer, p.author_id) then return false; end if;
  -- Time Capsule: future-scheduled posts are visible only to their author
  if p.scheduled_for is not null and p.scheduled_for > now() then return false; end if;
  if p.group_id is not null then
    return public.is_group_member(p.group_id, viewer)
        or exists (select 1 from public.groups g where g.id = p.group_id and g.privacy = 'public');
  end if;
  if p.visibility = 'public' then return true; end if;
  if p.visibility = 'followers' then
    return exists (select 1 from public.profiles pr where pr.id = p.author_id and pr.is_private = false)
        or public.is_following(viewer, p.author_id);
  end if;
  if p.visibility = 'circle' then
    return exists (select 1 from public.close_circle cc
                   where cc.owner_id = p.author_id and cc.member_id = viewer);
  end if;
  return false; -- 'private'
end $$;

-- Same visibility rule as the stories_select policy, as a reusable check.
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

-- Guest-mode visibility: what a logged-out visitor (role "anon") may see of
-- a post. Strictly public content only — not scheduled for the future; group
-- posts only when the group is public; otherwise only visibility = 'public'
-- posts whose author runs a public account.
create or replace function public.can_view_post_anon(p_id uuid)
returns boolean language plpgsql security definer set search_path = public stable as $$
declare
  p public.posts%rowtype;
begin
  select * into p from public.posts where id = p_id;
  if not found then return false; end if;
  if p.scheduled_for is not null and p.scheduled_for > now() then return false; end if;
  if p.group_id is not null then
    return exists (select 1 from public.groups g where g.id = p.group_id and g.privacy = 'public');
  end if;
  if p.visibility <> 'public' then return false; end if;
  return exists (select 1 from public.profiles pr where pr.id = p.author_id and pr.is_private = false);
end $$;

-- Guest-mode visibility for a Vibe: a live story from a public account.
create or replace function public.can_view_story_anon(s_id uuid)
returns boolean language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.stories s
    where s.id = s_id
      and s.expires_at > now()
      and exists (select 1 from public.profiles pr where pr.id = s.author_id and pr.is_private = false)
  );
$$;

-- ============================================================================
-- AUTO-CREATE PROFILE ON SIGNUP
-- ============================================================================
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  base text;
  candidate text;
  suffix int := 0;
begin
  base := lower(coalesce(
    new.raw_user_meta_data ->> 'username',
    split_part(coalesce(new.email, 'user'), '@', 1)));
  base := regexp_replace(base, '[^a-z0-9_.]', '', 'g');
  if char_length(base) < 3 then base := 'user' || base; end if;
  candidate := left(base, 24);
  while exists (select 1 from public.profiles where username = candidate) loop
    suffix := suffix + 1;
    candidate := left(base, 20) || suffix::text;
  end loop;
  insert into public.profiles (id, username, display_name, avatar_url)
  values (
    new.id,
    candidate,
    coalesce(new.raw_user_meta_data ->> 'display_name',
             new.raw_user_meta_data ->> 'full_name',
             candidate),
    new.raw_user_meta_data ->> 'avatar_url'
  );
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================================
-- NOTIFICATION + BADGE HELPERS
-- ============================================================================
create or replace function public.notify(
  recipient uuid, actor uuid, ntype text,
  p_post uuid default null, p_comment uuid default null,
  p_group uuid default null, p_conv uuid default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if recipient is null or recipient = actor then return; end if;
  if public.blocked_either_way(recipient, actor) then return; end if;
  -- Quiet Hours: skip non-message notifications while the recipient is in quiet hours
  if ntype <> 'message' and exists (
    select 1 from public.profiles pr
    where pr.id = recipient and pr.quiet_hours_enabled
      and pr.quiet_hours_start is not null and pr.quiet_hours_end is not null
      and (case when pr.quiet_hours_start <= pr.quiet_hours_end
                then localtime between pr.quiet_hours_start and pr.quiet_hours_end
                else localtime >= pr.quiet_hours_start or localtime <= pr.quiet_hours_end end)
  ) then return; end if;
  insert into public.notifications (user_id, actor_id, type, post_id, comment_id, group_id, conversation_id)
  values (recipient, actor, ntype, p_post, p_comment, p_group, p_conv);
end $$;

create or replace function public.award_badge(uid uuid, b_id text)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.user_badges (user_id, badge_id) values (uid, b_id)
  on conflict do nothing;
  if found then perform public.notify(uid, null, 'badge'); end if;
end $$;

-- ============================================================================
-- COUNTER + NOTIFICATION TRIGGERS
-- ============================================================================
create or replace function public.tg_follows_counter()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.profiles set followers_count = followers_count + 1 where id = new.following_id;
    update public.profiles set following_count = following_count + 1 where id = new.follower_id;
    perform public.notify(new.following_id, new.follower_id, 'follow');
    return new;
  else
    update public.profiles set followers_count = greatest(followers_count - 1, 0) where id = old.following_id;
    update public.profiles set following_count = greatest(following_count - 1, 0) where id = old.follower_id;
    return old;
  end if;
end $$;
create trigger follows_counter after insert or delete on public.follows
  for each row execute function public.tg_follows_counter();

create or replace function public.tg_follow_request_notify()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.notify(new.target_id, new.requester_id, 'follow_request');
  return new;
end $$;
create trigger follow_request_notify after insert on public.follow_requests
  for each row execute function public.tg_follow_request_notify();

-- Round 8 — Web Push: every new notification also asks the `send-push`
-- Edge Function (via pg_net) to deliver a browser push to the recipient's
-- subscribed devices. The call is async and fully exception-guarded: a
-- push problem can NEVER block or roll back a notification insert.
-- The URL carries this project's ref (jkihhncmgsnxkvvpqhug); update it in
-- tg_send_push() if the app moves to another Supabase project. The
-- function itself lives in supabase/functions/send-push/ and is deployed
-- once by the owner (see README §10).
create extension if not exists pg_net;

create or replace function public.tg_send_push()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform net.http_post(
      url := 'https://jkihhncmgsnxkvvpqhug.supabase.co/functions/v1/send-push',
      body := jsonb_build_object('record', to_jsonb(new)),
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 3000
    );
  exception when others then
    null; -- push is best-effort only
  end;
  return new;
end $$;

create trigger notifications_send_push after insert on public.notifications
  for each row execute function public.tg_send_push();

create or replace function public.tg_posts_counter()
returns trigger language plpgsql security definer set search_path = public as $$
declare cnt integer;
begin
  if tg_op = 'INSERT' then
    update public.profiles set posts_count = posts_count + 1 where id = new.author_id
    returning posts_count into cnt;
    if cnt = 1 then perform public.award_badge(new.author_id, 'first_post'); end if;
    return new;
  else
    update public.profiles set posts_count = greatest(posts_count - 1, 0) where id = old.author_id;
    return old;
  end if;
end $$;
create trigger posts_counter after insert or delete on public.posts
  for each row execute function public.tg_posts_counter();

create or replace function public.tg_likes()
returns trigger language plpgsql security definer set search_path = public as $$
declare owner uuid;
begin
  if tg_op = 'INSERT' then
    if new.post_id is not null then
      update public.posts set like_count = like_count + 1 where id = new.post_id returning author_id into owner;
      perform public.notify(owner, new.user_id, 'like', new.post_id);
    else
      update public.comments set like_count = like_count + 1 where id = new.comment_id;
    end if;
    return new;
  else
    if old.post_id is not null then
      update public.posts set like_count = greatest(like_count - 1, 0) where id = old.post_id;
    else
      update public.comments set like_count = greatest(like_count - 1, 0) where id = old.comment_id;
    end if;
    return old;
  end if;
end $$;
create trigger likes_counter after insert or delete on public.likes
  for each row execute function public.tg_likes();

create or replace function public.tg_comments()
returns trigger language plpgsql security definer set search_path = public as $$
declare post_owner uuid; parent_author uuid;
begin
  if tg_op = 'INSERT' then
    update public.posts set comment_count = comment_count + 1 where id = new.post_id returning author_id into post_owner;
    if new.parent_id is not null then
      select author_id into parent_author from public.comments where id = new.parent_id;
      perform public.notify(parent_author, new.author_id, 'reply', new.post_id, new.id);
    else
      perform public.notify(post_owner, new.author_id, 'comment', new.post_id, new.id);
    end if;
    return new;
  else
    update public.posts set comment_count = greatest(comment_count - 1, 0) where id = old.post_id;
    return old;
  end if;
end $$;
create trigger comments_counter after insert or delete on public.comments
  for each row execute function public.tg_comments();

create or replace function public.tg_repost_counter()
returns trigger language plpgsql security definer set search_path = public as $$
declare owner uuid;
begin
  if tg_op = 'INSERT' and new.original_post_id is not null and new.kind in ('repost', 'quote') then
    update public.posts set repost_count = repost_count + 1 where id = new.original_post_id returning author_id into owner;
    perform public.notify(owner, new.author_id, 'repost', new.original_post_id);
  end if;
  if tg_op = 'DELETE' and old.original_post_id is not null and old.kind in ('repost', 'quote') then
    update public.posts set repost_count = greatest(repost_count - 1, 0) where id = old.original_post_id;
  end if;
  return coalesce(new, old);
end $$;
create trigger repost_counter after insert or delete on public.posts
  for each row execute function public.tg_repost_counter();

create or replace function public.tg_group_members_counter()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.status = 'member' then
    update public.groups set member_count = member_count + 1 where id = new.group_id;
  elsif tg_op = 'DELETE' and old.status = 'member' then
    update public.groups set member_count = greatest(member_count - 1, 0) where id = old.group_id;
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status = 'member' then
      update public.groups set member_count = member_count + 1 where id = new.group_id;
    elsif old.status = 'member' then
      update public.groups set member_count = greatest(member_count - 1, 0) where id = old.group_id;
    end if;
  end if;
  return coalesce(new, old);
end $$;
create trigger group_members_counter after insert or update or delete on public.group_members
  for each row execute function public.tg_group_members_counter();

create or replace function public.tg_messages()
returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  update public.conversations set last_message_at = new.created_at where id = new.conversation_id;
  for r in
    select cm.user_id from public.conversation_members cm
    where cm.conversation_id = new.conversation_id and cm.user_id <> new.sender_id and not cm.is_muted
  loop
    perform public.notify(r.user_id, new.sender_id, 'message', null, null, null, new.conversation_id);
  end loop;
  return new;
end $$;
create trigger messages_after_insert after insert on public.messages
  for each row execute function public.tg_messages();

create or replace function public.tg_poll_votes()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.polls set total_votes = total_votes + 1 where id = new.poll_id;
  elsif tg_op = 'DELETE' then
    update public.polls set total_votes = greatest(total_votes - 1, 0) where id = old.poll_id;
  end if;
  return coalesce(new, old);
end $$;
create trigger poll_votes_counter after insert or delete on public.poll_votes
  for each row execute function public.tg_poll_votes();

create or replace function public.tg_story_views()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.stories set view_count = view_count + 1 where id = new.story_id;
  return new;
end $$;
create trigger story_views_counter after insert on public.story_views
  for each row execute function public.tg_story_views();

-- ============================================================================
-- TIME CAPSULE — publish scheduled posts whose time has come.
-- Call manually, from an Edge Function cron, or enable pg_cron:
--   select cron.schedule('rifav-time-capsule', '* * * * *',
--                        $$ select public.publish_due_posts(); $$);
-- ============================================================================
-- Video view counter. Clients call this once per session when a video post
-- starts playing. Never counts the author, and only counts posts the caller
-- is allowed to see.
create or replace function public.increment_post_view(p_post_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.posts
     set view_count = view_count + 1
   where id = p_post_id
     and author_id <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid)
     and public.can_view_post(p_post_id);
end $$;

create or replace function public.publish_due_posts()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.posts
     set published_at = now(), scheduled_for = null
   where scheduled_for is not null and scheduled_for <= now();
  get diagnostics n = row_count;
  return n;
end $$;

-- ============================================================================
-- STORAGE BUCKETS (files live under a folder named with the owner's user id)
-- ============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('avatars',       'avatars',       true,  2097152,  array['image/png','image/jpeg','image/webp']),
  ('covers',        'covers',        true,  4194304,  array['image/png','image/jpeg','image/webp']),
  ('post-media',    'post-media',    true,  52428800, array['image/png','image/jpeg','image/webp','video/mp4','video/webm']),
  ('stories',       'stories',       true,  20971520, array['image/png','image/jpeg','image/webp','video/mp4']),
  ('voice',         'voice',         true,  10485760, array['audio/webm','audio/mpeg','audio/ogg','audio/wav','audio/mp4','audio/x-m4a']),
  ('message-media', 'message-media', false, 20971520, array['image/png','image/jpeg','image/webp','audio/webm','audio/ogg','audio/mp4'])
on conflict (id) do nothing;

-- ============================================================================
-- ROW LEVEL SECURITY — enabled on every table
-- ============================================================================
alter table public.profiles             enable row level security;
alter table public.follows              enable row level security;
alter table public.follow_requests      enable row level security;
alter table public.blocks               enable row level security;
alter table public.mutes                enable row level security;
alter table public.close_circle         enable row level security;
alter table public.mood_statuses        enable row level security;
alter table public.badges               enable row level security;
alter table public.user_badges          enable row level security;
alter table public.posts                enable row level security;
alter table public.post_media           enable row level security;
alter table public.comments             enable row level security;
alter table public.likes                enable row level security;
alter table public.reactions            enable row level security;
alter table public.bookmarks            enable row level security;
alter table public.bookmark_collections enable row level security;
alter table public.polls                enable row level security;
alter table public.poll_votes           enable row level security;
alter table public.stories              enable row level security;
alter table public.story_views          enable row level security;
alter table public.story_likes          enable row level security;
alter table public.story_comments       enable row level security;
alter table public.daily_prompts        enable row level security;
alter table public.prompt_answers       enable row level security;
alter table public.groups               enable row level security;
alter table public.group_members        enable row level security;
alter table public.group_posts          enable row level security;
alter table public.group_invites        enable row level security;
alter table public.conversations        enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages             enable row level security;
alter table public.notifications        enable row level security;
alter table public.reports              enable row level security;
alter table public.push_subscriptions   enable row level security;

-- ---- profiles ---------------------------------------------------------------
create policy profiles_select on public.profiles for select using (true);
create policy profiles_insert on public.profiles for insert with check (id = auth.uid());
create policy profiles_update on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());
create policy profiles_admin_update on public.profiles for update
  using (public.is_admin_user(auth.uid())) with check (public.is_admin_user(auth.uid()));
create policy profiles_delete on public.profiles for delete using (id = auth.uid());

-- ---- follows / requests / blocks / mutes / close circle ---------------------
create policy follows_select on public.follows for select using (true);
create policy follows_insert on public.follows for insert with check (follower_id = auth.uid());
-- Accepting a follow request creates the follow row on the requester's
-- behalf, so the request target needs an insert path of their own.
create policy follows_insert_for_request_accept on public.follows for insert
  with check (
    exists (
      select 1 from public.follow_requests fr
      where fr.requester_id = follower_id
        and fr.target_id = following_id
        and fr.target_id = auth.uid()
        and fr.status in ('pending', 'accepted')
    )
  );
create policy follows_delete on public.follows for delete using (follower_id = auth.uid());

create policy follow_requests_select on public.follow_requests for select
  using (requester_id = auth.uid() or target_id = auth.uid());
create policy follow_requests_insert on public.follow_requests for insert
  with check (requester_id = auth.uid());
create policy follow_requests_update on public.follow_requests for update
  using (target_id = auth.uid()) with check (target_id = auth.uid());
create policy follow_requests_delete on public.follow_requests for delete
  using (requester_id = auth.uid() or target_id = auth.uid());

create policy blocks_all on public.blocks for all
  using (blocker_id = auth.uid()) with check (blocker_id = auth.uid());

create policy mutes_all on public.mutes for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy close_circle_select on public.close_circle for select
  using (owner_id = auth.uid() or member_id = auth.uid());
create policy close_circle_write on public.close_circle for insert
  with check (owner_id = auth.uid());
create policy close_circle_delete on public.close_circle for delete
  using (owner_id = auth.uid());

-- ---- mood statuses & badges --------------------------------------------------
create policy mood_select on public.mood_statuses for select
  using (expires_at > now() or user_id = auth.uid());
create policy mood_write on public.mood_statuses for insert with check (user_id = auth.uid());
create policy mood_update on public.mood_statuses for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy mood_delete on public.mood_statuses for delete using (user_id = auth.uid());

create policy badges_select on public.badges for select using (true);
create policy user_badges_select on public.user_badges for select using (true);

-- ---- posts & media -----------------------------------------------------------
-- The main SELECT policies are scoped to "authenticated"; logged-out guests
-- (role "anon") get only the strict public-content policies next to them.
create policy posts_select on public.posts for select to authenticated
  using (author_id = auth.uid() or public.can_view_post(id));
create policy posts_select_anon on public.posts for select to anon
  using (public.can_view_post_anon(id));
create policy posts_insert on public.posts for insert with check (author_id = auth.uid());
create policy posts_update on public.posts for update using (author_id = auth.uid()) with check (author_id = auth.uid());
create policy posts_delete on public.posts for delete using (author_id = auth.uid() or public.is_admin_user(auth.uid()));

create policy post_media_select on public.post_media for select to authenticated
  using (
    exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid())
    or public.can_view_post(post_id)
  );
create policy post_media_select_anon on public.post_media for select to anon
  using (public.can_view_post_anon(post_id));
create policy post_media_write on public.post_media for all
  using (exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()))
  with check (exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));

-- ---- comments, likes, reactions ----------------------------------------------
create policy comments_select on public.comments for select to authenticated
  using (
    author_id = auth.uid()
    or exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid())
    or public.can_view_post(post_id)
  );
create policy comments_select_anon on public.comments for select to anon
  using (public.can_view_post_anon(post_id));
create policy comments_insert on public.comments for insert
  with check (author_id = auth.uid() and public.can_view_post(post_id));
create policy comments_update on public.comments for update using (author_id = auth.uid()) with check (author_id = auth.uid());
create policy comments_delete on public.comments for delete using (author_id = auth.uid() or public.is_admin_user(auth.uid()));

create policy likes_select on public.likes for select using (true);
create policy likes_insert on public.likes for insert with check (user_id = auth.uid());
create policy likes_delete on public.likes for delete using (user_id = auth.uid());

create policy reactions_select on public.reactions for select using (true);
create policy reactions_write on public.reactions for insert with check (user_id = auth.uid());
create policy reactions_update on public.reactions for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy reactions_delete on public.reactions for delete using (user_id = auth.uid());

-- ---- bookmarks ----------------------------------------------------------------
create policy bookmark_collections_all on public.bookmark_collections for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy bookmarks_all on public.bookmarks for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---- polls ---------------------------------------------------------------------
create policy polls_select on public.polls for select to authenticated
  using (
    exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid())
    or public.can_view_post(post_id)
  );
create policy polls_select_anon on public.polls for select to anon
  using (public.can_view_post_anon(post_id));
create policy polls_insert on public.polls for insert
  with check (exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));
create policy polls_delete on public.polls for delete
  using (exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));

create policy poll_votes_select on public.poll_votes for select using (true);
create policy poll_votes_insert on public.poll_votes for insert
  with check (user_id = auth.uid() and exists (
    select 1 from public.polls pl where pl.id = poll_id and public.can_view_post(pl.post_id)));
create policy poll_votes_update on public.poll_votes for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy poll_votes_delete on public.poll_votes for delete using (user_id = auth.uid());

-- ---- stories (Vibes) ------------------------------------------------------------
create policy stories_select on public.stories for select to authenticated using (
  author_id = auth.uid()
  or (expires_at > now() and (
       exists (select 1 from public.profiles pr where pr.id = author_id and pr.is_private = false)
       or public.is_following(auth.uid(), author_id)))
);
create policy stories_select_anon on public.stories for select to anon using (
  expires_at > now()
  and exists (select 1 from public.profiles pr where pr.id = author_id and pr.is_private = false)
);
create policy stories_write on public.stories for insert with check (author_id = auth.uid());
create policy stories_delete on public.stories for delete using (author_id = auth.uid());

create policy story_views_select on public.story_views for select
  using (viewer_id = auth.uid() or exists (
    select 1 from public.stories s where s.id = story_id and s.author_id = auth.uid()));
create policy story_views_insert on public.story_views for insert with check (viewer_id = auth.uid());

create policy story_likes_select on public.story_likes for select to authenticated
  using (
    user_id = auth.uid()
    or public.can_view_story(story_id)
    or exists (select 1 from public.stories s where s.id = story_id and s.author_id = auth.uid())
  );
create policy story_likes_select_anon on public.story_likes for select to anon
  using (public.can_view_story_anon(story_id));
create policy story_likes_insert on public.story_likes for insert
  with check (user_id = auth.uid() and public.can_view_story(story_id));
create policy story_likes_delete on public.story_likes for delete
  using (user_id = auth.uid());

create policy story_comments_select on public.story_comments for select to authenticated
  using (
    user_id = auth.uid()
    or public.can_view_story(story_id)
    or exists (select 1 from public.stories s where s.id = story_id and s.author_id = auth.uid())
  );
create policy story_comments_select_anon on public.story_comments for select to anon
  using (public.can_view_story_anon(story_id));
create policy story_comments_insert on public.story_comments for insert
  with check (user_id = auth.uid() and public.can_view_story(story_id));
create policy story_comments_delete on public.story_comments for delete
  using (
    user_id = auth.uid()
    or exists (select 1 from public.stories s where s.id = story_id and s.author_id = auth.uid())
  );

-- ---- daily prompt -----------------------------------------------------------------
create policy daily_prompts_select on public.daily_prompts for select using (true);
create policy daily_prompts_admin on public.daily_prompts for all
  using (public.is_admin_user(auth.uid())) with check (public.is_admin_user(auth.uid()));
create policy prompt_answers_select on public.prompt_answers for select using (true);
create policy prompt_answers_write on public.prompt_answers for insert with check (user_id = auth.uid());
create policy prompt_answers_update on public.prompt_answers for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy prompt_answers_delete on public.prompt_answers for delete using (user_id = auth.uid());

-- ---- groups -------------------------------------------------------------------------
create policy groups_select on public.groups for select using (
  privacy = 'public' or owner_id = auth.uid() or public.is_group_member(id, auth.uid())
);
create policy groups_insert on public.groups for insert with check (owner_id = auth.uid());
create policy groups_update on public.groups for update
  using (owner_id = auth.uid() or public.group_role(id, auth.uid()) = 'admin')
  with check (owner_id = auth.uid() or public.group_role(id, auth.uid()) = 'admin');
create policy groups_delete on public.groups for delete using (owner_id = auth.uid());

create policy group_members_select on public.group_members for select using (
  user_id = auth.uid()
  or public.is_group_member(group_id, auth.uid())
  or exists (select 1 from public.groups g where g.id = group_id and g.privacy = 'public')
);
create policy group_members_insert on public.group_members for insert
  with check (
    user_id = auth.uid()
    or public.group_role(group_id, auth.uid()) in ('owner', 'admin')
    or public.is_group_member(group_id, auth.uid())  -- any member may invite others
  );
create policy group_members_update on public.group_members for update
  using (user_id = auth.uid() or public.group_role(group_id, auth.uid()) in ('owner', 'admin', 'moderator'))
  with check (user_id = auth.uid() or public.group_role(group_id, auth.uid()) in ('owner', 'admin', 'moderator'));
create policy group_members_delete on public.group_members for delete
  using (user_id = auth.uid() or public.group_role(group_id, auth.uid()) in ('owner', 'admin', 'moderator'));

create policy group_posts_select on public.group_posts for select
  using (public.can_view_post(post_id) or public.group_role(group_id, auth.uid()) in ('owner', 'admin', 'moderator'));
create policy group_posts_insert on public.group_posts for insert
  with check (public.is_group_member(group_id, auth.uid()));
create policy group_posts_update on public.group_posts for update
  using (public.group_role(group_id, auth.uid()) in ('owner', 'admin', 'moderator'))
  with check (public.group_role(group_id, auth.uid()) in ('owner', 'admin', 'moderator'));

create policy group_invites_select on public.group_invites for select
  using (public.is_group_member(group_id, auth.uid()));
create policy group_invites_write on public.group_invites for all
  using (public.group_role(group_id, auth.uid()) in ('owner', 'admin', 'moderator'))
  with check (public.group_role(group_id, auth.uid()) in ('owner', 'admin', 'moderator'));

-- ---- messaging -------------------------------------------------------------------------
create policy conversations_select on public.conversations for select
  using (created_by = auth.uid() or public.is_conversation_member(id, auth.uid()));
create policy conversations_insert on public.conversations for insert
  with check (created_by = auth.uid());
create policy conversations_update on public.conversations for update
  using (public.is_conversation_member(id, auth.uid()))
  with check (public.is_conversation_member(id, auth.uid()));
-- A conversation row may be removed by its creator, or once no members
-- remain (orphan cleanup after the last member leaves). The count uses a
-- security-definer helper because RLS hides other members' rows from a
-- user who has just left.
create policy conversations_delete on public.conversations for delete
  using (
    created_by = auth.uid()
    or public.conversation_member_count(id) = 0
  );

create policy conversation_members_select on public.conversation_members for select
  using (public.is_conversation_member(conversation_id, auth.uid()));
create policy conversation_members_insert on public.conversation_members for insert
  with check (user_id = auth.uid() or exists (
    select 1 from public.conversations c where c.id = conversation_id and c.created_by = auth.uid()));
create policy conversation_members_update on public.conversation_members for update
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy conversation_members_delete on public.conversation_members for delete
  using (user_id = auth.uid());

create policy messages_select on public.messages for select
  using (public.is_conversation_member(conversation_id, auth.uid()));
create policy messages_insert on public.messages for insert
  with check (sender_id = auth.uid() and public.is_conversation_member(conversation_id, auth.uid()));
create policy messages_update on public.messages for update
  using (sender_id = auth.uid()) with check (sender_id = auth.uid());
create policy messages_delete on public.messages for delete
  using (sender_id = auth.uid());

-- ---- notifications & reports --------------------------------------------------------------
create policy notifications_select on public.notifications for select using (user_id = auth.uid());
create policy notifications_update on public.notifications for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy notifications_delete on public.notifications for delete using (user_id = auth.uid());

create policy reports_insert on public.reports for insert with check (reporter_id = auth.uid());
create policy reports_select on public.reports for select
  using (reporter_id = auth.uid() or public.is_admin_user(auth.uid()));
create policy reports_update on public.reports for update
  using (public.is_admin_user(auth.uid())) with check (public.is_admin_user(auth.uid()));

create policy push_subs_select on public.push_subscriptions for select using (user_id = auth.uid());
create policy push_subs_insert on public.push_subscriptions for insert with check (user_id = auth.uid());
create policy push_subs_update on public.push_subscriptions for update
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy push_subs_delete on public.push_subscriptions for delete using (user_id = auth.uid());

-- ---- storage object policies ---------------------------------------------------------------
create policy storage_public_read on storage.objects for select
  using (bucket_id in ('avatars', 'covers', 'post-media', 'stories', 'voice'));
create policy storage_private_read on storage.objects for select
  using (bucket_id = 'message-media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy storage_write_own on storage.objects for insert
  with check ((storage.foldername(name))[1] = auth.uid()::text);
create policy storage_update_own on storage.objects for update
  using ((storage.foldername(name))[1] = auth.uid()::text)
  with check ((storage.foldername(name))[1] = auth.uid()::text);
create policy storage_delete_own on storage.objects for delete
  using ((storage.foldername(name))[1] = auth.uid()::text);

-- ============================================================================
-- REALTIME — stream changes for chat, notifications, comments, likes, stories
-- ============================================================================
alter publication supabase_realtime add table public.messages;
alter publication supabase_realtime add table public.notifications;
alter publication supabase_realtime add table public.comments;
alter publication supabase_realtime add table public.likes;
alter publication supabase_realtime add table public.posts;
alter publication supabase_realtime add table public.stories;
alter publication supabase_realtime add table public.conversation_members;

-- Done. Next: enable Google provider in Dashboard -> Authentication -> Providers,
-- and set your Site URL / redirect URLs in Authentication -> URL Configuration.


-- ============================================================================
-- API ROLE GRANTS (required: without these the Data API returns
-- "permission denied for table" even though RLS policies exist)
-- ============================================================================
grant usage on schema public to anon, authenticated, service_role;

grant select, insert, update, delete on all tables in schema public to anon, authenticated;
grant all privileges on all tables in schema public to service_role;

grant usage, select on all sequences in schema public to anon, authenticated;
grant all privileges on all sequences in schema public to service_role;

grant execute on all functions in schema public to anon, authenticated, service_role;

-- Apply the same grants automatically to any tables created later.
alter default privileges in schema public
  grant select, insert, update, delete on tables to anon, authenticated;
alter default privileges in schema public
  grant all privileges on tables to service_role;
alter default privileges in schema public
  grant usage, select on sequences to anon, authenticated;
alter default privileges in schema public
  grant execute on functions to anon, authenticated, service_role;
