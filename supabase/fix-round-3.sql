-- ============================================================================
-- Rifav fix round 3 — run ONCE in the Supabase SQL Editor.
-- Safe to run more than once (every statement is idempotent).
--
-- Contents:
--   1. profiles.is_verified column (verified badge feature)
--   2. profiles_admin_update policy (lets admins verify/unverify users)
--   3. follows_insert_for_request_accept policy (fixes follow-request
--      acceptance: the request target creates the follow row on the
--      requester's behalf, which the plain follows_insert policy blocked)
--   4. Post visibility SELECT policy fast-paths (same as fix-post-policies.sql;
--      harmless if that file was already run)
--   5. Grants the owner accounts admin + verified status
-- ============================================================================

-- 1. Verified badge column ---------------------------------------------------
alter table public.profiles
  add column if not exists is_verified boolean not null default false;

-- 2. Admins may update other profiles (used for verification toggles) -------
drop policy if exists profiles_admin_update on public.profiles;
create policy profiles_admin_update on public.profiles for update
  using (public.is_admin_user(auth.uid()))
  with check (public.is_admin_user(auth.uid()));

-- 3. Follow-request acceptance ----------------------------------------------
drop policy if exists follows_insert_for_request_accept on public.follows;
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

-- 4. Post visibility SELECT fast-paths ---------------------------------------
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

-- 5. Owner accounts: admin + verified ----------------------------------------
update public.profiles
  set is_admin = true, is_verified = true
  where username in ('rifathosen', 'rifathosen24x', 'rifathosen.2007x');
