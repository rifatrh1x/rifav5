-- Rifav small group calling, 2-5 people (2026-12-15) — idempotent.
-- Mesh WebRTC: media flows directly between participants, never stored.
-- These rows are only the room record, invites, join/leave state and
-- the trigger that pushes "X is calling" to invitees.
create table if not exists public.group_calls (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid references public.conversations(id) on delete set null,
  host_id uuid not null references public.profiles(id) on delete cascade,
  title text not null default 'Group call',
  kind text not null default 'video' check (kind in ('voice','video')),
  status text not null default 'active' check (status in ('active','ended')),
  created_at timestamptz not null default now(),
  ended_at timestamptz
);
create table if not exists public.group_call_participants (
  group_call_id uuid not null references public.group_calls(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'invited'
    check (status in ('invited','joined','declined','left','missed')),
  joined_at timestamptz,
  left_at timestamptz,
  primary key (group_call_id, user_id)
);
create index if not exists group_calls_host_idx on public.group_calls(host_id, created_at desc);
create index if not exists group_call_participants_user_idx
  on public.group_call_participants(user_id, status);
alter table public.group_calls enable row level security;
alter table public.group_call_participants enable row level security;

drop policy if exists "group_calls participant select" on public.group_calls;
create policy "group_calls participant select" on public.group_calls
  for select to authenticated using (
    auth.uid() = host_id or exists (
      select 1 from public.group_call_participants p
      where p.group_call_id = id and p.user_id = auth.uid()));
drop policy if exists "group_calls host insert" on public.group_calls;
create policy "group_calls host insert" on public.group_calls
  for insert to authenticated with check (
    auth.uid() = host_id and (
      conversation_id is null or exists (
        select 1 from public.conversation_members m
        where m.conversation_id = group_calls.conversation_id
          and m.user_id = auth.uid())));
drop policy if exists "group_calls participant update" on public.group_calls;
create policy "group_calls participant update" on public.group_calls
  for update to authenticated using (
    auth.uid() = host_id or exists (
      select 1 from public.group_call_participants p
      where p.group_call_id = id and p.user_id = auth.uid()))
  with check (true);

drop policy if exists "group_call_participants select" on public.group_call_participants;
create policy "group_call_participants select" on public.group_call_participants
  for select to authenticated using (
    auth.uid() = user_id or exists (
      select 1 from public.group_calls g
      where g.id = group_call_id and g.host_id = auth.uid())
    or exists (
      select 1 from public.group_call_participants me
      where me.group_call_id = group_call_participants.group_call_id
        and me.user_id = auth.uid()));
drop policy if exists "group_call_participants host insert" on public.group_call_participants;
create policy "group_call_participants host insert" on public.group_call_participants
  for insert to authenticated with check (
    auth.uid() = user_id or exists (
      select 1 from public.group_calls g
      where g.id = group_call_id and g.host_id = auth.uid()));
drop policy if exists "group_call_participants own update" on public.group_call_participants;
create policy "group_call_participants own update" on public.group_call_participants
  for update to authenticated using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

do $$ begin
  if not exists (select 1 from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public' and tablename='group_calls') then
    alter publication supabase_realtime add table public.group_calls;
  end if;
  if not exists (select 1 from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public' and tablename='group_call_participants') then
    alter publication supabase_realtime add table public.group_call_participants;
  end if;
end $$;

-- Push invitees through the existing notifications -> send-push pipe.
create or replace function public.tg_group_call_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_host uuid;
begin
  select host_id into v_host from public.group_calls where id = new.group_call_id;
  if new.status = 'invited' and new.user_id <> v_host then
    insert into public.notifications (user_id, actor_id, type)
    values (new.user_id, v_host, 'call');
  end if;
  return new;
end $$;
drop trigger if exists group_call_participants_notify on public.group_call_participants;
create trigger group_call_participants_notify
  after insert on public.group_call_participants
  for each row execute function public.tg_group_call_notify();
