-- ============================================================================
-- Rifav fix round 7 — run ONCE in the Supabase SQL Editor.
-- Safe to run more than once (every statement is idempotent).
--
-- Contents:
--   1. THE post-delete bug. Deleting a post that has likes failed with:
--        cannot delete from table "likes" because it does not have a
--        replica identity and publishes deletes
--      The `likes` table is a member of the `supabase_realtime` publication
--      (so Postgres logs its DELETEs for Realtime), but the table has NO
--      primary key — a like targets either a post OR a comment, so its two
--      target columns are mutually-exclusive and nullable and cannot form
--      a primary key (uniqueness is enforced by two partial unique indexes
--      instead). With the default replica identity and no PK, Postgres
--      refuses EVERY delete that touches a likes row. That one defect
--      blocked: deleting a liked post, deleting a liked comment, unliking,
--      deleting a group that contains liked posts, and deleting your own
--      account (all of them cascade into `likes`).
--      Fix: REPLICA IDENTITY FULL on `likes` — Postgres then logs the whole
--      old row for DELETEs, which always works, needs no data change, and
--      cannot fail on existing rows. (Adding a PK is not an option here:
--      PK columns must be NOT NULL, and post_id/comment_id are nullable
--      by design.)
--   2. A defensive sweep: any OTHER public table that is in the
--      supabase_realtime publication, has no primary key and does not
--      already use REPLICA IDENTITY FULL gets it too, so the same latent
--      bug can never bite another delete path (comment likes, follows,
--      members, views...). In the current schema `likes` is the only such
--      table; the sweep keeps it that way even if the live publication
--      has drifted from schema.sql.
--   3. `mutes` had no `id` column at all, but Settings selects and deletes
--      muted words by `id` — so the muted-words list never loaded and a
--      muted word could never be removed. Adds a surrogate `id` primary
--      key (existing rows are backfilled; no data is deleted).
-- ============================================================================

-- 1. likes: replica identity full ---------------------------------------------
alter table public.likes replica identity full;

-- 2. Sweep: every published public table without a PK gets the same fix -----
do $$
declare
  t record;
begin
  for t in
    select c.relname as table_name
    from pg_publication_tables pt
    join pg_namespace n on n.nspname = pt.schemaname
    join pg_class c on c.relname = pt.tablename and c.relnamespace = n.oid
    where pt.pubname = 'supabase_realtime'
      and pt.schemaname = 'public'
      and c.relreplident <> 'f'               -- not already REPLICA IDENTITY FULL
      and not exists (                        -- and no primary key to log by
        select 1 from pg_index i
        where i.indrelid = c.oid and i.indisprimary
      )
  loop
    execute format('alter table public.%I replica identity full', t.table_name);
    raise notice 'fix-round-7: replica identity full set on public.%', t.table_name;
  end loop;
end $$;

-- 3. mutes: add the surrogate id primary key the client already expects ------
alter table public.mutes add column if not exists id uuid default gen_random_uuid();
update public.mutes set id = gen_random_uuid() where id is null;
alter table public.mutes alter column id set not null;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.mutes'::regclass and contype = 'p'
  ) then
    alter table public.mutes add primary key (id);
  end if;
end $$;
