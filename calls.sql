-- Rifav voice + video calling (2026-12-15) — idempotent.
-- WebRTC peer-to-peer media; Supabase Realtime broadcast carries the
-- signaling (offer/answer/ICE), this table is the call record used for
-- history, missed calls and the incoming-call push notification.
-- No call media or recording is stored anywhere — storage cost is one
-- small row per call.

create table if not exists public.calls (
  id uuid primary key default gen_random_uuid(),
  caller_id uuid not null references public.profiles (id) on delete cascade,
  callee_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null default 'voice' check (kind in ('voice', 'video')),
  status text not null default 'ringing'
    check (status in ('ringing', 'accepted', 'declined', 'missed', 'cancelled', 'busy', 'ended', 'failed')),
  answered_at timestamptz,
  ended_at timestamptz,
  duration_sec integer not null default 0,
  created_at timestamptz not null default now(),
  check (caller_id <> callee_id)
);

create index if not exists calls_caller_idx on public.calls (caller_id, created_at desc);
create index if not exists calls_callee_idx on public.calls (callee_id, created_at desc);
create index if not exists calls_callee_status_idx on public.calls (callee_id, status, created_at desc);

alter table public.calls enable row level security;

drop policy if exists "calls participants select" on public.calls;
create policy "calls participants select" on public.calls
  for select to authenticated
  using (auth.uid() = caller_id or auth.uid() = callee_id);

-- Only the caller can create a call, and never to someone either side blocked.
drop policy if exists "calls caller insert" on public.calls;
create policy "calls caller insert" on public.calls
  for insert to authenticated
  with check (
    auth.uid() = caller_id
    and not public.blocked_either_way(caller_id, callee_id)
  );

-- Either participant can move the call through its lifecycle
-- (accept / decline / end / missed …).
drop policy if exists "calls participants update" on public.calls;
create policy "calls participants update" on public.calls
  for update to authenticated
  using (auth.uid() = caller_id or auth.uid() = callee_id)
  with check (auth.uid() = caller_id or auth.uid() = callee_id);

-- Realtime: clients listen for INSERT/UPDATE on their calls (incoming
-- ring fallback + multi-tab dismiss + status sync).
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'calls'
  ) then
    alter publication supabase_realtime add table public.calls;
  end if;
end $$;

-- Incoming-call push: reuse the existing notifications -> send-push
-- pipeline. Allow the new 'call' notification type, then notify the
-- callee the moment a ringing call row lands. This is what reaches the
-- phone when Rifav is closed (a PWA cannot ring full-screen closed —
-- that needs the Play Store app; the push opens Rifav to answer).
-- Drop whatever the existing type check is named, then re-add with 'call'.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.notifications'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%type%'
  loop
    execute format('alter table public.notifications drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.notifications add constraint notifications_type_check
  check (type in ('like','comment','reply','follow','follow_request','mention','repost','group_invite','message','badge','call'));

create or replace function public.tg_call_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'ringing' then
    insert into public.notifications (user_id, actor_id, type)
    values (new.callee_id, new.caller_id, 'call');
  end if;
  return new;
end $$;

drop trigger if exists calls_notify on public.calls;
create trigger calls_notify
  after insert on public.calls
  for each row execute function public.tg_call_notify();
