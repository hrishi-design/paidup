-- Hosted Supabase runs CLI commands (db push, seeding) through temporary login roles such as
-- cli_login_postgres, which are granted the postgres role rather than being it. Treat any session
-- whose login role is a member of postgres as trusted, alongside service_role API calls.
-- API users connect as `authenticator`, which is never a member of postgres, so this does not widen
-- access for signed-in users or the anon key.
create or replace function public.is_trusted_session() returns boolean
language sql stable as $$
  select coalesce(auth.role(), '') = 'service_role'
      or session_user in ('postgres', 'supabase_admin')
      or pg_has_role(session_user, 'postgres', 'member')
$$;
