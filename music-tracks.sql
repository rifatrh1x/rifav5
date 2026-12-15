-- Rifav community music / original audio (2026-12-15) — idempotent
-- Songs users upload (title + artist credit + cover) and audio taken from
-- their music videos become public tracks everyone can reuse, FB/IG style.
create table if not exists public.music_tracks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  artist text not null default '',
  audio_url text not null,
  cover_url text,
  source text not null default 'upload' check (source in ('upload', 'video')),
  created_at timestamptz not null default now()
);
alter table public.music_tracks enable row level security;
drop policy if exists "music_tracks public read" on public.music_tracks;
create policy "music_tracks public read" on public.music_tracks
  for select using (true);
drop policy if exists "music_tracks owner insert" on public.music_tracks;
create policy "music_tracks owner insert" on public.music_tracks
  for insert to authenticated with check (auth.uid() = owner_id);
drop policy if exists "music_tracks owner delete" on public.music_tracks;
create policy "music_tracks owner delete" on public.music_tracks
  for delete to authenticated using (auth.uid() = owner_id);
create index if not exists music_tracks_created_idx
  on public.music_tracks (created_at desc);
create index if not exists music_tracks_audio_url_idx
  on public.music_tracks (audio_url);
-- Cover art travels with the post/story that uses the song.
alter table public.posts add column if not exists music_cover_url text;
alter table public.stories add column if not exists music_cover_url text;
alter table public.saved_music add column if not exists cover_url text;
-- Audio + cover files live in the existing public 'music' bucket
-- (owner-folder upload/delete policies from music-feature.sql).
insert into storage.buckets (id, name, public) values ('music','music',true)
on conflict (id) do nothing;
