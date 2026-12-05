-- ============================================================================
-- Rifav fix: give the Supabase API roles access to the public tables.
-- Run this once in the Supabase SQL Editor.
-- The RLS policies already in schema.sql still decide which rows each
-- user can see or change -- these grants only open the door to the tables.
-- ============================================================================

grant usage on schema public to anon, authenticated, service_role;

grant select, insert, update, delete on all tables in schema public to anon, authenticated;
grant all privileges on all tables in schema public to service_role;

grant usage, select on all sequences in schema public to anon, authenticated;
grant all privileges on all sequences in schema public to service_role;

grant execute on all functions in schema public to anon, authenticated, service_role;

-- Apply the same grants automatically to any tables created later.
alter default privileges in schema public
  grant select, insert, update, delete on tables to anon, authenticated;
alter default privileges in schema public
  grant all privileges on tables to service_role;
alter default privileges in schema public
  grant usage, select on sequences to anon, authenticated;
alter default privileges in schema public
  grant execute on functions to anon, authenticated, service_role;
