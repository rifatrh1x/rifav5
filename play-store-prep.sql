-- Rifav Play Store prep (2026-12-15) — idempotent.
-- Music/song reporting + admin moderation (Play UGC + copyright policy):
-- reports gain a music target; admins can remove a song everywhere.
alter table public.reports add column if not exists music_track_id uuid
  references public.music_tracks(id) on delete set null;
alter table public.reports add column if not exists music_title text;
alter table public.reports add column if not exists music_url text;
create index if not exists reports_music_idx on public.reports(music_track_id);

-- Admins may delete any community track (owner delete policy already exists).
drop policy if exists "music_tracks admin delete" on public.music_tracks;
create policy "music_tracks admin delete" on public.music_tracks
  for delete to authenticated using (public.is_admin_user(auth.uid()));

-- Remove a reported song everywhere: track row, music on posts/stories,
-- saved copies; mark its open reports actioned. Admin-only.
create or replace function public.admin_remove_music(p_track_id uuid, p_music_url text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_url text := p_music_url;
begin
  if not public.is_admin_user(auth.uid()) then raise exception 'Admins only'; end if;
  if v_url is null and p_track_id is not null then
    select audio_url into v_url from public.music_tracks where id = p_track_id;
  end if;
  if v_url is not null then
    update public.posts set music_url=null, music_title=null, music_artist=null,
      music_cover_url=null where music_url = v_url;
    update public.stories set music_url=null, music_title=null, music_artist=null,
      music_cover_url=null where music_url = v_url;
    delete from public.saved_music where music_url = v_url;
  end if;
  if p_track_id is not null then
    delete from public.music_tracks where id = p_track_id;
  end if;
  update public.reports set status='actioned', reviewed_by=auth.uid()
    where status='open' and (music_track_id = p_track_id or (v_url is not null and music_url = v_url));
end $$;
revoke all on function public.admin_remove_music(uuid, text) from public, anon;
grant execute on function public.admin_remove_music(uuid, text) to authenticated;
