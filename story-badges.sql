-- Rifav story live counts + nav badges (2026-12-15) — idempotent.
-- Story viewer Like/Comment/View counts update live, so the story
-- interaction tables join the realtime publication (messages, calls,
-- conversation_members and notifications are already published).
do $$
begin
  alter publication supabase_realtime add table public.story_views;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.story_likes;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.story_comments;
exception when duplicate_object then null;
end $$;
