-- ============================================================================
-- Rifav fix #2: post visibility policies.
-- Symptom: posting fails with
--   "new row violates row-level security policy for table posts"
-- Cause: the SELECT policy on posts depends only on can_view_post(), and
-- Postgres checks that policy again when a newly inserted post is returned
-- to the app (INSERT ... RETURNING). These policies add a direct
-- "the author can always see their own post" path, which is the rule
-- can_view_post() itself starts with -- so behaviour for everyone else
-- is unchanged.
-- Run once in the Supabase SQL Editor.
-- ============================================================================

drop policy if exists posts_select on public.posts;
create policy posts_select on public.posts for select
  using (author_id = auth.uid() or public.can_view_post(id));

drop policy if exists post_media_select on public.post_media;
create policy post_media_select on public.post_media for select
  using (
    exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid())
    or public.can_view_post(post_id)
  );

drop policy if exists comments_select on public.comments;
create policy comments_select on public.comments for select
  using (
    author_id = auth.uid()
    or exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid())
    or public.can_view_post(post_id)
  );

drop policy if exists polls_select on public.polls;
create policy polls_select on public.polls for select
  using (
    exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid())
    or public.can_view_post(post_id)
  );
