-- Rifav fix round 4: messaging + group chat could not start a conversation.
-- Root cause: conversations_select only allowed members to see a conversation,
-- but members are added AFTER the conversation row is created. The app's
-- INSERT ... RETURNING therefore saw no row and silently stopped, so no
-- direct chat and no group chat could ever be created.
-- Fix: the creator can always see their own conversation.
-- Idempotent: safe to run more than once.

drop policy if exists conversations_select on public.conversations;
create policy conversations_select on public.conversations for select
  using (created_by = auth.uid() or public.is_conversation_member(id, auth.uid()));
