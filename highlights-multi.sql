-- Rifav Highlights like Facebook/Instagram (2026-12-15) — idempotent.
-- A highlight now holds MANY stories (snapshot items, so they survive the
-- 24h story expiry) plus a chosen cover. Legacy single-story columns stay
-- as the cover/first item for backward compatibility.
alter table public.story_highlights
  add column if not exists items jsonb not null default '[]'::jsonb;
alter table public.story_highlights
  add column if not exists cover_url text;

-- Backfill: old one-story highlights become one-item highlights.
update public.story_highlights
set items = jsonb_build_array(jsonb_build_object(
      'story_id', null,
      'media_url', media_url,
      'media_type', media_type,
      'text_content', text_content,
      'background', background,
      'music_url', null, 'music_title', null, 'music_artist', null,
      'music_start_sec', null, 'music_volume', null, 'music_cover_url', null,
      'created_at', created_at
    )),
    cover_url = coalesce(cover_url, media_url)
where items = '[]'::jsonb;

-- items must always be a JSON array.
do $$
begin
  alter table public.story_highlights
    add constraint story_highlights_items_array
    check (jsonb_typeof(items) = 'array');
exception when duplicate_object then null;
end $$;
