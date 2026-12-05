-- ============================================================================
-- Rifav fix round 6 — run ONCE in the Supabase SQL Editor.
-- Safe to run more than once (every statement is idempotent).
--
-- Contents:
--   A. Post-delete fix. Deleting your own post failed with a database error
--      because, in the originally deployed schema, some foreign keys that
--      point at posts/comments do not cascade — as soon as a post has media,
--      likes, comments or notifications attached, Postgres refuses to delete
--      it (foreign-key violation). This section rewrites EVERY foreign key
--      that references posts(id) or comments(id) to the intended behaviour
--      (ON DELETE CASCADE; posts.original_post_id keeps ON DELETE SET NULL),
--      re-creates the counter triggers on the cascade path as AFTER triggers
--      running as security definer, and re-asserts the post UPDATE/DELETE
--      policies.
--   B. Guest mode. Logged-out visitors (Postgres role "anon") may read only
--      genuinely public content: public posts from public accounts, their
--      media/comments/polls, public-group posts, public profiles' Vibes and
--      Vibe likes/comments. The existing SELECT policies are re-scoped to the
--      "authenticated" role (same expressions — logged-in behaviour is
--      unchanged) and strict anon SELECT policies are added alongside.
-- ============================================================================

-- ============================================================================
-- A1. Normalise every FK referencing posts(id) / comments(id) ----------------
-- Catalog-driven: finds the constraints by their real names in THIS database
-- (whatever the original deployment created) and rebuilds them with the
-- correct ON DELETE action, preserving tables, columns and constraint names.
-- ============================================================================
do $$
declare
  fk record;
  col_list text;
  ref_col_list text;
  delete_action text;
begin
  for fk in
    select con.conname as constraint_name,
           rel.relname as table_name,
           ref.relname as ref_table_name,
           con.conrelid as rel_oid,
           con.confrelid as ref_oid,
           con.conkey as conkey,
           con.confkey as confkey
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_class ref on ref.oid = con.confrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where con.contype = 'f'
      and nsp.nspname = 'public'
      and ref.relname in ('posts', 'comments')
  loop
    select string_agg(a.attname, ', ' order by k.ord),
           string_agg(ra.attname, ', ' order by k.ord)
      into col_list, ref_col_list
    from unnest(fk.conkey, fk.confkey) with ordinality as k(attnum, rattnum, ord)
    join pg_attribute a  on a.attrelid  = fk.rel_oid and a.attnum  = k.attnum
    join pg_attribute ra on ra.attrelid = fk.ref_oid and ra.attnum = k.rattnum;

    -- A repost/quote keeps existing (with a cleared source) when its original
    -- post is deleted; every other reference is owned by the post/comment and
    -- must disappear with it.
    if fk.table_name = 'posts' and col_list = 'original_post_id' then
      delete_action := 'set null';
    else
      delete_action := 'cascade';
    end if;

    execute format('alter table public.%I drop constraint %I',
                   fk.table_name, fk.constraint_name);
    execute format('alter table public.%I add constraint %I foreign key (%s) references public.%I (%s) on delete %s',
                   fk.table_name, fk.constraint_name, col_list,
                   fk.ref_table_name, ref_col_list, delete_action);
  end loop;
end $$;

-- ============================================================================
-- A2. Counter triggers on the delete-cascade path ----------------------------
-- Re-created exactly as designed: AFTER triggers whose functions run as
-- security definer (they update counters on rows the deleting user may not
-- be able to touch directly under RLS). create-or-replace + drop/create
-- trigger makes the timing and the function body canonical again.
-- ============================================================================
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
drop trigger if exists posts_counter on public.posts;
create trigger posts_counter after insert or delete on public.posts
  for each row execute function public.tg_posts_counter();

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
drop trigger if exists repost_counter on public.posts;
create trigger repost_counter after insert or delete on public.posts
  for each row execute function public.tg_repost_counter();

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
drop trigger if exists likes_counter on public.likes;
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
drop trigger if exists comments_counter on public.comments;
create trigger comments_counter after insert or delete on public.comments
  for each row execute function public.tg_comments();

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
drop trigger if exists poll_votes_counter on public.poll_votes;
create trigger poll_votes_counter after insert or delete on public.poll_votes
  for each row execute function public.tg_poll_votes();

-- ============================================================================
-- A3. Re-assert the post UPDATE / DELETE policies ----------------------------
-- ============================================================================
drop policy if exists posts_update on public.posts;
create policy posts_update on public.posts for update
  using (author_id = auth.uid()) with check (author_id = auth.uid());
drop policy if exists posts_delete on public.posts;
create policy posts_delete on public.posts for delete
  using (author_id = auth.uid() or public.is_admin_user(auth.uid()));

-- ============================================================================
-- B1. Strict public-visibility helpers for logged-out visitors ---------------
-- ============================================================================
-- What a guest may see of a post: not scheduled for the future; group posts
-- only when the group is public; otherwise only visibility = 'public' posts
-- whose author runs a public account. Followers-only, Close-Circle and
-- private posts — and everything from private accounts — stay hidden.
create or replace function public.can_view_post_anon(p_id uuid)
returns boolean language plpgsql security definer set search_path = public stable as $$
declare
  p public.posts%rowtype;
begin
  select * into p from public.posts where id = p_id;
  if not found then return false; end if;
  -- Time Capsule: future-scheduled posts are visible only to their author
  if p.scheduled_for is not null and p.scheduled_for > now() then return false; end if;
  if p.group_id is not null then
    return exists (select 1 from public.groups g where g.id = p.group_id and g.privacy = 'public');
  end if;
  if p.visibility <> 'public' then return false; end if;
  return exists (select 1 from public.profiles pr where pr.id = p.author_id and pr.is_private = false);
end $$;

-- Same idea for Vibes: a live story from a public account.
create or replace function public.can_view_story_anon(s_id uuid)
returns boolean language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.stories s
    where s.id = s_id
      and s.expires_at > now()
      and exists (select 1 from public.profiles pr where pr.id = s.author_id and pr.is_private = false)
  );
$$;

grant execute on function public.can_view_post_anon(uuid) to anon, authenticated;
grant execute on function public.can_view_story_anon(uuid) to anon, authenticated;

-- ============================================================================
-- B2. Re-scope the existing SELECT policies to "authenticated" ---------------
-- Identical expressions — logged-in users see exactly what they saw before.
-- The anon role is then governed only by the strict *_select_anon policies
-- in B3 (Postgres ORs permissive policies together per role).
-- ============================================================================
drop policy if exists posts_select on public.posts;
create policy posts_select on public.posts for select to authenticated
  using (author_id = auth.uid() or public.can_view_post(id));

drop policy if exists post_media_select on public.post_media;
create policy post_media_select on public.post_media for select to authenticated
  using (
    exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid())
    or public.can_view_post(post_id)
  );

drop policy if exists comments_select on public.comments;
create policy comments_select on public.comments for select to authenticated
  using (
    author_id = auth.uid()
    or exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid())
    or public.can_view_post(post_id)
  );

drop policy if exists polls_select on public.polls;
create policy polls_select on public.polls for select to authenticated
  using (
    exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid())
    or public.can_view_post(post_id)
  );

drop policy if exists stories_select on public.stories;
create policy stories_select on public.stories for select to authenticated
  using (
    author_id = auth.uid()
    or (expires_at > now() and (
         exists (select 1 from public.profiles pr where pr.id = author_id and pr.is_private = false)
         or public.is_following(auth.uid(), author_id)))
  );

drop policy if exists story_likes_select on public.story_likes;
create policy story_likes_select on public.story_likes for select to authenticated
  using (
    user_id = auth.uid()
    or public.can_view_story(story_id)
    or exists (select 1 from public.stories s where s.id = story_id and s.author_id = auth.uid())
  );

drop policy if exists story_comments_select on public.story_comments;
create policy story_comments_select on public.story_comments for select to authenticated
  using (
    user_id = auth.uid()
    or public.can_view_story(story_id)
    or exists (select 1 from public.stories s where s.id = story_id and s.author_id = auth.uid())
  );

-- ============================================================================
-- B3. Anon (guest) SELECT policies — public content only ---------------------
-- ============================================================================
drop policy if exists posts_select_anon on public.posts;
create policy posts_select_anon on public.posts for select to anon
  using (public.can_view_post_anon(id));

drop policy if exists post_media_select_anon on public.post_media;
create policy post_media_select_anon on public.post_media for select to anon
  using (public.can_view_post_anon(post_id));

drop policy if exists comments_select_anon on public.comments;
create policy comments_select_anon on public.comments for select to anon
  using (public.can_view_post_anon(post_id));

drop policy if exists polls_select_anon on public.polls;
create policy polls_select_anon on public.polls for select to anon
  using (public.can_view_post_anon(post_id));

drop policy if exists stories_select_anon on public.stories;
create policy stories_select_anon on public.stories for select to anon
  using (
    expires_at > now()
    and exists (select 1 from public.profiles pr where pr.id = author_id and pr.is_private = false)
  );

drop policy if exists story_likes_select_anon on public.story_likes;
create policy story_likes_select_anon on public.story_likes for select to anon
  using (public.can_view_story_anon(story_id));

drop policy if exists story_comments_select_anon on public.story_comments;
create policy story_comments_select_anon on public.story_comments for select to anon
  using (public.can_view_story_anon(story_id));

-- Guests read through the same table grants as everyone else; re-assert the
-- SELECT grant for anon on the guest-visible tables in case a deployment
-- tightened them.
grant select on public.posts, public.post_media, public.comments, public.polls,
  public.poll_votes, public.profiles, public.stories, public.story_likes,
  public.story_comments, public.groups, public.group_posts, public.likes,
  public.reactions, public.mood_statuses, public.badges, public.user_badges,
  public.daily_prompts, public.prompt_answers, public.follows
  to anon;
