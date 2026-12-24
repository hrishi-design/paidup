-- PaidUp schema: organisations, customers, invoices, payments, reminders, bank matching.
-- Money is stored as bigint paise (1 rupee = 100 paise). Dates are calendar dates in IST.

-- ─────────────────────────────────────────────────────────────── types
create type public.member_role as enum ('owner', 'admin', 'member');
create type public.enterprise_category as enum ('micro', 'small', 'medium', 'none');
create type public.invoice_state as enum ('open', 'disputed', 'written_off', 'cancelled');
create type public.payment_status as enum ('unpaid', 'partially_paid', 'paid');
create type public.reminder_tone as enum ('friendly', 'firm', 'final');
create type public.reminder_channel as enum ('email', 'whatsapp');
create type public.reminder_status as enum ('draft', 'approved', 'sent', 'skipped', 'failed');
create type public.payment_method as enum ('upi', 'neft', 'rtgs', 'imps', 'cheque', 'cash', 'other');
create type public.bank_txn_status as enum ('unmatched', 'suggested', 'matched', 'ignored');

-- ─────────────────────────────────────────────────────────────── helpers
create or replace function public.today_ist() returns date
language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end $$;

-- ─────────────────────────────────────────────────────────────── organisations & members
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  legal_name text,
  gstin text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  state_code text check (state_code is null or state_code ~ '^[0-9]{2}$'),
  address text,
  udyam_number text,
  enterprise_category public.enterprise_category not null default 'none',
  email_from_name text,
  reply_to_email text,
  -- Bank account / UPI ID printed at the bottom of every reminder.
  payment_details text,
  default_payment_terms_days int not null default 30 check (default_payment_terms_days between 0 and 365),
  -- Days relative to due date: -3 = 3 days before, 30 = a month late. After the last step, repeats every 15 days.
  reminder_schedule int[] not null default '{-3,0,7,15,30}',
  reminder_channels public.reminder_channel[] not null default '{email,whatsapp}',
  reminder_language text not null default 'en' check (reminder_language in ('en', 'hi')),
  -- RBI bank rate (percent) for MSMED Act interest. Set from the RBI policy of Dec 2026; update when RBI changes it.
  rbi_bank_rate numeric(5,2) not null default 6.25 check (rbi_bank_rate between 0 and 30),
  ai_enabled boolean not null default false,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger organizations_updated before update on public.organizations
  for each row execute function public.set_updated_at();

create table public.org_members (
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.member_role not null default 'member',
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index org_members_user_idx on public.org_members(user_id);

-- security definer so RLS policies can call them without recursing into org_members' own policies
create or replace function public.is_member(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.org_members m where m.org_id = p_org and m.user_id = auth.uid())
$$;

create or replace function public.has_role(p_org uuid, p_roles public.member_role[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.org_members m where m.org_id = p_org and m.user_id = auth.uid() and m.role = any(p_roles))
$$;

-- True for a signed-in member, for trusted server code using the service role (API keys),
-- or for a direct database session (migrations, seed, pg_cron). session_user, not current_user:
-- inside a security definer function current_user is always the function owner.
create or replace function public.is_trusted_session() returns boolean
language sql stable as $$
  select coalesce(auth.role(), '') = 'service_role' or session_user in ('postgres', 'supabase_admin')
$$;

create or replace function public.can_access(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_trusted_session() or public.is_member(p_org)
$$;

-- ─────────────────────────────────────────────────────────────── customers
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  gstin text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  state_code text check (state_code is null or state_code ~ '^[0-9]{2}$'),
  contact_name text,
  email text,
  phone text,
  whatsapp text,
  city text,
  -- Overrides the organisation default when set.
  payment_terms_days int check (payment_terms_days between 0 and 365),
  reminders_paused boolean not null default false,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index customers_org_name_uq on public.customers(org_id, lower(name));
create index customers_org_idx on public.customers(org_id);
create trigger customers_updated before update on public.customers
  for each row execute function public.set_updated_at();

-- ─────────────────────────────────────────────────────────────── invoices
create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete restrict,
  invoice_number text not null check (length(trim(invoice_number)) > 0),
  issue_date date not null,
  due_date date not null,
  taxable_paise bigint not null default 0 check (taxable_paise >= 0),
  cgst_paise bigint not null default 0 check (cgst_paise >= 0),
  sgst_paise bigint not null default 0 check (sgst_paise >= 0),
  igst_paise bigint not null default 0 check (igst_paise >= 0),
  total_paise bigint not null check (total_paise > 0),
  -- Maintained by trigger from payment_allocations: cash received + TDS deducted.
  amount_paid_paise bigint not null default 0,
  tds_paise bigint not null default 0,
  outstanding_paise bigint generated always as (greatest(total_paise - amount_paid_paise, 0)) stored,
  payment_status public.payment_status not null default 'unpaid',
  paid_at date,
  state public.invoice_state not null default 'open',
  snoozed_until date,
  dispute_reason text,
  notes text,
  source text not null default 'manual' check (source in ('manual', 'csv', 'pdf', 'api', 'demo')),
  pdf_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, invoice_number),
  check (due_date >= issue_date)
);
create index invoices_org_status_idx on public.invoices(org_id, payment_status, state);
create index invoices_customer_idx on public.invoices(customer_id);
create index invoices_due_idx on public.invoices(org_id, due_date);
create trigger invoices_updated before update on public.invoices
  for each row execute function public.set_updated_at();

-- ─────────────────────────────────────────────────────────────── payments
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete restrict,
  received_on date not null,
  amount_paise bigint not null check (amount_paise > 0),
  method public.payment_method not null default 'other',
  reference text,
  bank_transaction_id uuid,
  notes text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index payments_org_idx on public.payments(org_id, received_on);
create index payments_customer_idx on public.payments(customer_id);

create table public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  payment_id uuid not null references public.payments(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  amount_paise bigint not null default 0 check (amount_paise >= 0),
  tds_paise bigint not null default 0 check (tds_paise >= 0),
  check (amount_paise + tds_paise > 0)
);
create index payment_allocations_invoice_idx on public.payment_allocations(invoice_id);
create index payment_allocations_payment_idx on public.payment_allocations(payment_id);

-- Keep invoice paid/outstanding/status in step with its allocations.
create or replace function public.refresh_invoice_payments(p_invoice uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_paid bigint; v_tds bigint; v_last date; v_total bigint;
begin
  select coalesce(sum(a.amount_paise + a.tds_paise), 0), coalesce(sum(a.tds_paise), 0), max(p.received_on)
    into v_paid, v_tds, v_last
    from public.payment_allocations a join public.payments p on p.id = a.payment_id
   where a.invoice_id = p_invoice;
  select total_paise into v_total from public.invoices where id = p_invoice;
  update public.invoices set
    amount_paid_paise = v_paid,
    tds_paise = v_tds,
    payment_status = case when v_paid >= v_total then 'paid'::public.payment_status
                          when v_paid > 0 then 'partially_paid'::public.payment_status
                          else 'unpaid'::public.payment_status end,
    paid_at = case when v_paid >= v_total then v_last else null end
  where id = p_invoice;
end $$;

create or replace function public.payment_allocations_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('INSERT', 'UPDATE') then perform public.refresh_invoice_payments(new.invoice_id); end if;
  if tg_op in ('DELETE', 'UPDATE') then perform public.refresh_invoice_payments(old.invoice_id); end if;
  return null;
end $$;
create trigger payment_allocations_sync after insert or update or delete on public.payment_allocations
  for each row execute function public.payment_allocations_changed();

-- ─────────────────────────────────────────────────────────────── reminders & templates
create table public.default_message_templates (
  tone public.reminder_tone not null,
  channel public.reminder_channel not null,
  language text not null check (language in ('en', 'hi')),
  subject text,
  body text not null,
  primary key (tone, channel, language)
);

create table public.message_templates (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  tone public.reminder_tone not null,
  channel public.reminder_channel not null,
  language text not null check (language in ('en', 'hi')),
  subject text,
  body text not null,
  updated_at timestamptz not null default now(),
  unique (org_id, tone, channel, language)
);
create trigger message_templates_updated before update on public.message_templates
  for each row execute function public.set_updated_at();

create table public.reminders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  -- Schedule step (days relative to due date) that created this reminder; null for manual "send now".
  step int,
  tone public.reminder_tone not null,
  channel public.reminder_channel not null,
  recipient text,
  subject text,
  body text not null,
  status public.reminder_status not null default 'draft',
  scheduled_for date not null default public.today_ist(),
  ai_generated boolean not null default false,
  approved_by uuid,
  approved_at timestamptz,
  sent_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index reminders_step_uq on public.reminders(invoice_id, step, channel) where step is not null;
create index reminders_org_status_idx on public.reminders(org_id, status);
create trigger reminders_updated before update on public.reminders
  for each row execute function public.set_updated_at();

-- ─────────────────────────────────────────────────────────────── bank statements
create table public.bank_statements (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  bank text not null,
  file_name text,
  file_path text,
  period_start date,
  period_end date,
  transaction_count int not null default 0,
  uploaded_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.bank_transactions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  statement_id uuid references public.bank_statements(id) on delete cascade,
  txn_date date not null,
  narration text not null,
  reference text,
  amount_paise bigint not null check (amount_paise > 0),
  balance_paise bigint,
  status public.bank_txn_status not null default 'unmatched',
  suggestions jsonb not null default '[]',
  payment_id uuid references public.payments(id) on delete set null,
  created_at timestamptz not null default now()
);
create index bank_transactions_org_status_idx on public.bank_transactions(org_id, status);
-- The same credit uploaded twice (overlapping statements) is stored once.
create unique index bank_transactions_dedupe_uq
  on public.bank_transactions(org_id, txn_date, amount_paise, md5(narration), coalesce(reference, ''));

alter table public.payments add constraint payments_bank_transaction_fk
  foreign key (bank_transaction_id) references public.bank_transactions(id) on delete set null;

-- ─────────────────────────────────────────────────────────────── activity log
create table public.activity_log (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  invoice_id uuid references public.invoices(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete cascade,
  kind text not null,
  message text not null,
  meta jsonb not null default '{}',
  actor uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index activity_log_invoice_idx on public.activity_log(invoice_id, created_at desc);
create index activity_log_org_idx on public.activity_log(org_id, created_at desc);

create or replace function public.log_activity(p_org uuid, p_invoice uuid, p_customer uuid, p_kind text, p_message text, p_meta jsonb default '{}')
returns void language sql security definer set search_path = '' as $$
  insert into public.activity_log(org_id, invoice_id, customer_id, kind, message, meta)
  values (p_org, p_invoice, p_customer, p_kind, p_message, coalesce(p_meta, '{}'))
$$;

-- ─────────────────────────────────────────────────────────────── API keys (for the MCP server / scripts)
create table public.api_keys (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  -- sha256 of the full key; the key itself is shown once and never stored.
  key_hash text not null unique,
  prefix text not null,
  created_by uuid default auth.uid(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
