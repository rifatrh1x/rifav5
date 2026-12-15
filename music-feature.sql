-- Rifav music feature (2026-12-15) — idempotent
alter table public.posts add column if not exists music_url text;
alter table public.posts add column if not exists music_title text;
alter table public.posts add column if not exists music_artist text;
alter table public.posts add column if not exists music_start_sec int default 0;
alter table public.posts add column if not exists music_volume real default 0.8;
alter table public.stories add column if not exists music_url text;
alter table public.stories add column if not exists music_title text;
alter table public.stories add column if not exists music_artist text;
alter table public.stories add column if not exists music_start_sec int default 0;
alter table public.stories add column if not exists music_volume real default 0.8;
insert into storage.buckets (id, name, public) values ('music','music',true)
on conflict (id) do nothing;
drop policy if exists "music public read" on storage.objects;
create policy "music public read" on storage.objects for select using (bucket_id='music');
drop policy if exists "music owner upload" on storage.objects;
create policy "music owner upload" on storage.objects for insert to authenticated
  with check (bucket_id='music' and (storage.foldername(name))[1]=auth.uid()::text);
drop policy if exists "music owner delete" on storage.objects;
create policy "music owner delete" on storage.objects for delete to authenticated
  using (bucket_id='music' and (storage.foldername(name))[1]=auth.uid()::text);
