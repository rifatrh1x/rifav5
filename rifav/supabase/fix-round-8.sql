-- ============================================================================
-- Rifav fix round 8 — run ONCE in the Supabase SQL Editor.
-- Safe to run more than once (every statement is idempotent).
--
-- Contents:
--   1. push_subscriptions — the browser-push subscription table. It already
--      exists on databases built from schema.sql; this block simply makes
--      round 8 self-contained (create-if-missing + owner-only RLS), so the
--      push pipeline below can never fail on a missing table.
--   2. The push sender hook: an AFTER INSERT trigger on `notifications`
--      that asks the `send-push` Edge Function (via pg_net) to deliver a
--      Web Push to the recipient's subscribed devices.
--      SAFETY: the whole call is wrapped in an exception handler and pg_net
--      is asynchronous (it only queues the HTTP request) — a push problem
--      can NEVER block or roll back a notification insert, so likes,
--      comments, follows and messages keep working even before the Edge
--      Function is deployed, and forever if it is ever down.
--      NOTE: the function URL below carries THIS project's ref
--      (jkihhncmgsnxkvvpqhug). If the app is ever moved to another
--      Supabase project, update the ref in tg_send_push() to match.
-- ============================================================================

-- 1. push_subscriptions (create-if-missing + owner-only policies) ------------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
drop policy if exists push_subscriptions_select on public.push_subscriptions;
drop policy if exists push_subscriptions_insert on public.push_subscriptions;
drop policy if exists push_subscriptions_update on public.push_subscriptions;
drop policy if exists push_subscriptions_delete on public.push_subscriptions;
create policy push_subscriptions_select on public.push_subscriptions
  for select using (user_id = auth.uid());
create policy push_subscriptions_insert on public.push_subscriptions
  for insert with check (user_id = auth.uid());
create policy push_subscriptions_update on public.push_subscriptions
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy push_subscriptions_delete on public.push_subscriptions
  for delete using (user_id = auth.uid());

-- 2. pg_net + the notifications → send-push trigger ---------------------------
create extension if not exists pg_net;

create or replace function public.tg_send_push()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform net.http_post(
      url := 'https://jkihhncmgsnxkvvpqhug.supabase.co/functions/v1/send-push',
      body := jsonb_build_object('record', to_jsonb(new)),
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 3000
    );
  exception when others then
    -- Push is best-effort: never let it break the notification itself.
    null;
  end;
  return new;
end $$;

drop trigger if exists notifications_send_push on public.notifications;
create trigger notifications_send_push
  after insert on public.notifications
  for each row execute function public.tg_send_push();
