-- Activity timeline triggers, the 9 AM IST reminder job, and private document storage.

-- ─────────────────────────────────────────────────────────────── timeline
create or replace function public.invoices_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform public.log_activity(new.org_id, new.id, new.customer_id, 'invoice.created',
      'Invoice ' || new.invoice_number || ' for ' || public.format_inr(new.total_paise) || ' added', jsonb_build_object('source', new.source));
  elsif new.state is distinct from old.state then
    perform public.log_activity(new.org_id, new.id, new.customer_id, 'invoice.' || new.state::text,
      case new.state
        when 'disputed' then 'Marked as disputed' || coalesce(': ' || new.dispute_reason, '')
        when 'written_off' then 'Written off (' || public.format_inr(new.outstanding_paise) || ')'
        when 'cancelled' then 'Invoice cancelled'
        else 'Re-opened' end);
  elsif new.snoozed_until is distinct from old.snoozed_until and new.snoozed_until is not null then
    perform public.log_activity(new.org_id, new.id, new.customer_id, 'invoice.snoozed', 'Reminders snoozed until ' || public.format_date_in(new.snoozed_until));
  elsif new.payment_status is distinct from old.payment_status and new.payment_status = 'paid' then
    perform public.log_activity(new.org_id, new.id, new.customer_id, 'invoice.paid', 'Fully paid');
  end if;
  return null;
end $$;
create trigger invoices_activity_log after insert or update on public.invoices
  for each row execute function public.invoices_activity();

create or replace function public.reminders_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status and new.status in ('sent', 'failed') then
    perform public.log_activity(new.org_id, new.invoice_id, new.customer_id, 'reminder.' || new.status::text,
      initcap(new.tone::text) || ' ' || case new.channel when 'email' then 'email' else 'WhatsApp' end || ' reminder '
        || case new.status when 'sent' then 'sent' else 'failed' || coalesce(': ' || new.error, '') end
        || coalesce(' to ' || new.recipient, ''),
      jsonb_build_object('reminder_id', new.id, 'step', new.step));
  end if;
  return null;
end $$;
create trigger reminders_activity_log after update on public.reminders
  for each row execute function public.reminders_activity();

-- ─────────────────────────────────────────────────────────────── daily job (9:00 AM IST = 03:30 UTC)
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('paidup-queue-reminders', '30 3 * * *', 'select public.queue_due_reminders()');
  else
    raise notice 'pg_cron not available: schedule public.queue_due_reminders() another way (e.g. Vercel Cron).';
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────── storage: invoice PDFs & bank statements
-- Files live at documents/<org_id>/<kind>/<file>. Only that org's members can read or write them.
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('documents', 'documents', false, 10485760,
            array['application/pdf', 'text/csv', 'application/vnd.ms-excel', 'image/png', 'image/jpeg'])
    on conflict (id) do nothing;

    create policy documents_select on storage.objects for select to authenticated
      using (bucket_id = 'documents' and public.is_member(((storage.foldername(name))[1])::uuid));
    create policy documents_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'documents' and public.is_member(((storage.foldername(name))[1])::uuid));
    create policy documents_delete on storage.objects for delete to authenticated
      using (bucket_id = 'documents' and public.is_member(((storage.foldername(name))[1])::uuid));
  end if;
end $$;
