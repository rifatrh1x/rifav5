-- ============================================================================
-- Rifav — Big Update 2026-12-14 (run once in Supabase SQL Editor; safe to re-run)
-- ----------------------------------------------------------------------------
-- What this does:
--  1. Message reactions table (Messenger-style emoji reactions on chat
--     messages) with row-level security + realtime. REQUIRED for chat
--     reactions; until it runs, tapping a reaction shows a friendly
--     "needs the latest database update" message and chat works normally.
--  2. Voice-message duration column on messages (optional; voice messages
--     send/play without it, duration then comes from the audio file itself).
--  3. Safety-net columns/index/bucket for features that already exist in
--     supabase/schema.sql (group cover photo, profile lock = is_private,
--     comment likes/replies) in case the live database lags the schema.
-- Everything else in the big update is frontend-only and needs no SQL.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Message reactions
-- ----------------------------------------------------------------------------
create table if not exists public.message_reactions (
  message_id uuid not null references public.messages (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  emoji text not null check (char_length(emoji) <= 16),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);
create index if not exists message_reactions_conversation_idx
  on public.message_reactions (conversation_id);
alter table public.message_reactions enable row level security;
grant select, insert, update, delete on public.message_reactions to authenticated;

drop policy if exists message_reactions_select on public.message_reactions;
create policy message_reactions_select on public.message_reactions
  for select using (exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = message_reactions.conversation_id
      and cm.user_id = auth.uid()));

drop policy if exists message_reactions_insert on public.message_reactions;
create policy message_reactions_insert on public.message_reactions
  for insert with check (user_id = auth.uid() and exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = message_reactions.conversation_id
      and cm.user_id = auth.uid()));

drop policy if exists message_reactions_update on public.message_reactions;
create policy message_reactions_update on public.message_reactions
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists message_reactions_delete on public.message_reactions;
create policy message_reactions_delete on public.message_reactions
  for delete using (user_id = auth.uid());

-- Live reaction updates for other members (ignore error if already added).
do $$
begin
  alter publication supabase_realtime add table public.message_reactions;
exception
  when duplicate_object then null;
end $$;

-- ----------------------------------------------------------------------------
-- 2. Voice-message duration (optional)
-- ----------------------------------------------------------------------------
alter table public.messages
  add column if not exists audio_duration_sec integer;

-- ----------------------------------------------------------------------------
-- 3. Safety net (already in schema.sql; harmless if present)
--    Group cover photo, profile lock, comment likes/replies, covers bucket.
--    NOTE: do not recreate the likes counter trigger here — if tg_likes
--    already exists, a second trigger would double-count comment likes.
-- ----------------------------------------------------------------------------
alter table public.groups   add column if not exists cover_url text;
alter table public.profiles add column if not exists is_private boolean not null default false;
alter table public.comments add column if not exists like_count integer not null default 0;
alter table public.comments add column if not exists parent_id uuid references public.comments(id) on delete cascade;
create unique index if not exists likes_comment_unique
  on public.likes (user_id, comment_id) where comment_id is not null;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('covers', 'covers', true, 4194304, array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;
