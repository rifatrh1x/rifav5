-- Rifav saved music / original audio reuse (2026-12-15) — idempotent
create table if not exists public.saved_music (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  music_url text not null,
  title text not null,
  artist text not null default 'Rifav Beats',
  created_at timestamptz not null default now(),
  unique (user_id, music_url)
);
alter table public.saved_music enable row level security;
drop policy if exists "saved_music owner select" on public.saved_music;
create policy "saved_music owner select" on public.saved_music
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists "saved_music owner insert" on public.saved_music;
create policy "saved_music owner insert" on public.saved_music
  for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "saved_music owner delete" on public.saved_music;
create policy "saved_music owner delete" on public.saved_music
  for delete to authenticated using (auth.uid() = user_id);
create index if not exists saved_music_user_idx on public.saved_music (user_id, created_at desc);
-- Audio page lookups: posts/stories using a given track
create index if not exists posts_music_url_idx on public.posts (music_url) where music_url is not null;
create index if not exists stories_music_url_idx on public.stories (music_url) where music_url is not null;
