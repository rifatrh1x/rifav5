-- Story music sticker size/position (2026-12-15) — idempotent.
alter table public.stories add column if not exists music_scale real;
alter table public.stories add column if not exists music_pos_x real;
alter table public.stories add column if not exists music_pos_y real;
