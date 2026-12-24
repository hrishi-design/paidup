-- The demo login is public. It must not be able to create real (non-demo) organisations, which would let
-- anyone send real emails through this deployment. Enforced here so it also covers direct PostgREST calls.
create or replace function public.is_demo_user() returns boolean
language sql stable as $$
  select coalesce(auth.jwt() ->> 'email', '') = 'demo@paidup.example'
$$;

create or replace function public.block_demo_org_creation() returns trigger
language plpgsql as $$
begin
  if public.is_demo_user() then
    raise exception 'The demo account cannot create businesses. Sign up for your own free account.' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists organizations_block_demo on public.organizations;
create trigger organizations_block_demo before insert on public.organizations
  for each row execute function public.block_demo_org_creation();

-- Nor can it add people to organisations.
create or replace function public.block_demo_member_changes() returns trigger
language plpgsql as $$
begin
  if public.is_demo_user() then
    raise exception 'The demo account cannot change team members.' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists org_members_block_demo on public.org_members;
create trigger org_members_block_demo before insert or update or delete on public.org_members
  for each row execute function public.block_demo_member_changes();
