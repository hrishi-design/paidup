-- Row Level Security: every row belongs to an organisation, and only its members can see or change it.
-- Server code that authenticates with an API key uses the service role and always filters by org_id itself.

alter table public.organizations enable row level security;
alter table public.org_members enable row level security;
alter table public.customers enable row level security;
alter table public.invoices enable row level security;
alter table public.payments enable row level security;
alter table public.payment_allocations enable row level security;
alter table public.default_message_templates enable row level security;
alter table public.message_templates enable row level security;
alter table public.reminders enable row level security;
alter table public.bank_statements enable row level security;
alter table public.bank_transactions enable row level security;
alter table public.activity_log enable row level security;
alter table public.api_keys enable row level security;

-- Organisations: members read; owners/admins update; created only through create_organization().
create policy org_select on public.organizations for select to authenticated using (public.is_member(id));
create policy org_update on public.organizations for update to authenticated
  using (public.has_role(id, '{owner,admin}')) with check (public.has_role(id, '{owner,admin}'));
create policy org_delete on public.organizations for delete to authenticated using (public.has_role(id, '{owner}'));

-- Members: everyone in the org can see the team; owners/admins manage it.
create policy members_select on public.org_members for select to authenticated using (public.is_member(org_id));
create policy members_insert on public.org_members for insert to authenticated with check (public.has_role(org_id, '{owner,admin}'));
create policy members_update on public.org_members for update to authenticated
  using (public.has_role(org_id, '{owner,admin}')) with check (public.has_role(org_id, '{owner,admin}'));
create policy members_delete on public.org_members for delete to authenticated
  using (public.has_role(org_id, '{owner,admin}') or user_id = auth.uid());

-- Day-to-day data: any member can read and write.
do $$
declare t text;
begin
  foreach t in array array['customers', 'invoices', 'payments', 'payment_allocations', 'message_templates',
                           'reminders', 'bank_statements', 'bank_transactions']
  loop
    execute format('create policy %1$s_select on public.%1$s for select to authenticated using (public.is_member(org_id))', t);
    execute format('create policy %1$s_insert on public.%1$s for insert to authenticated with check (public.is_member(org_id))', t);
    execute format('create policy %1$s_update on public.%1$s for update to authenticated using (public.is_member(org_id)) with check (public.is_member(org_id))', t);
    execute format('create policy %1$s_delete on public.%1$s for delete to authenticated using (public.is_member(org_id))', t);
  end loop;
end $$;

-- Activity log is append-only from the app's point of view (written by functions).
create policy activity_select on public.activity_log for select to authenticated using (public.is_member(org_id));

-- Default templates are shared reference data.
create policy default_templates_select on public.default_message_templates for select to authenticated using (true);

-- API keys: only owners/admins.
create policy api_keys_select on public.api_keys for select to authenticated using (public.has_role(org_id, '{owner,admin}'));
create policy api_keys_update on public.api_keys for update to authenticated
  using (public.has_role(org_id, '{owner,admin}')) with check (public.has_role(org_id, '{owner,admin}'));
create policy api_keys_delete on public.api_keys for delete to authenticated using (public.has_role(org_id, '{owner,admin}'));

-- Anonymous visitors get nothing.
revoke all on all tables in schema public from anon;
