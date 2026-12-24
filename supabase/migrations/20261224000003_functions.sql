-- Business functions: org setup, payments, reminder drafting, dashboard, API keys.

-- ─────────────────────────────────────────────────────────────── formatting
create or replace function public.format_inr(p_paise bigint) returns text
language plpgsql immutable as $$
declare
  s text := round(abs(p_paise) / 100.0)::bigint::text;
  head text; tail text;
begin
  if length(s) > 3 then
    tail := right(s, 3);
    head := regexp_replace(left(s, length(s) - 3), '(\d)(?=(\d\d)+$)', '\1,', 'g');
    s := head || ',' || tail;
  end if;
  return case when p_paise < 0 then '-' else '' end || '₹' || s;
end $$;

create or replace function public.format_date_in(p_date date) returns text
language sql immutable as $$ select to_char(p_date, 'FMDD Mon YYYY') $$;

-- Mirrors toneForStep() in packages/core/src/reminders.ts
create or replace function public.tone_for_step(p_step int) returns public.reminder_tone
language sql immutable as $$
  select case when p_step <= 7 then 'friendly' when p_step <= 15 then 'firm' else 'final' end::public.reminder_tone
$$;

-- Replace {{placeholders}}; a line holding only an empty placeholder is removed. Mirrors renderTemplate().
create or replace function public.render_template(p_template text, p_vars jsonb) returns text
language plpgsql immutable as $$
declare
  k text; v text; result text := coalesce(p_template, '');
begin
  for k, v in select key, value from jsonb_each_text(coalesce(p_vars, '{}')) loop
    if coalesce(v, '') = '' then
      result := regexp_replace(result, '^[ \t]*\{\{\s*' || k || '\s*\}\}[ \t]*\n?', '', 'gn');
    end if;
    result := regexp_replace(result, '\{\{\s*' || k || '\s*\}\}', replace(coalesce(v, ''), '\', '\\'), 'g');
  end loop;
  result := regexp_replace(result, '\{\{\s*\w+\s*\}\}', '', 'g');
  result := regexp_replace(result, E'\n{3,}', E'\n\n', 'g');
  return btrim(result, E' \n\t');
end $$;

-- ─────────────────────────────────────────────────────────────── default message templates
insert into public.default_message_templates (tone, channel, language, subject, body) values
('friendly', 'email', 'en', 'Payment reminder: Invoice {{invoice_number}} ({{amount}})',
E'Hi {{contact_name}},\n\nHope you are doing well. This is a friendly reminder that invoice {{invoice_number}} for {{amount}} (due {{due_date}}) is pending in our records.\n\n{{payment_details}}\n\nIf you have already paid, please ignore this message, or reply with the payment reference so we can update our records.\n\nThanks,\n{{company_name}}'),
('firm', 'email', 'en', 'Overdue: Invoice {{invoice_number}} is {{days_overdue}} days past due',
E'Dear {{contact_name}},\n\nOur records show that invoice {{invoice_number}} for {{amount}}, due on {{due_date}}, is now {{days_overdue}} days overdue.\n\nWe would appreciate it if you could arrange the payment this week, or let us know the expected payment date.\n\n{{payment_details}}\n\nRegards,\n{{company_name}}'),
('final', 'email', 'en', 'Final reminder: Invoice {{invoice_number}} is {{days_overdue}} days overdue',
E'Dear {{contact_name}},\n\nDespite our earlier reminders, invoice {{invoice_number}} for {{amount}} (due {{due_date}}) remains unpaid {{days_overdue}} days after the due date.\n\nPlease clear the payment within 7 days, or call us if there is any issue with the invoice.\n\n{{interest_line}}\n\n{{payment_details}}\n\nRegards,\n{{company_name}}'),
('friendly', 'whatsapp', 'en', null,
E'Hi {{contact_name}}, a gentle reminder from {{company_name}}: invoice {{invoice_number}} for {{amount}} (due {{due_date}}) is pending.\n{{payment_details}}\nIf already paid, please share the UTR/reference. Thank you!'),
('firm', 'whatsapp', 'en', null,
E'Hello {{contact_name}}, invoice {{invoice_number}} for {{amount}} from {{company_name}} is {{days_overdue}} days overdue (due {{due_date}}). Could you please confirm the payment date?\n{{payment_details}}'),
('final', 'whatsapp', 'en', null,
E'Dear {{contact_name}}, final reminder from {{company_name}}: invoice {{invoice_number}} for {{amount}} is {{days_overdue}} days overdue. Please clear it within 7 days or call us to discuss.\n{{interest_line}}\n{{payment_details}}'),
('friendly', 'email', 'hi', 'भुगतान रिमाइंडर: इनवॉइस {{invoice_number}} ({{amount}})',
E'नमस्ते {{contact_name}} जी,\n\nआशा है आप कुशल हैं। यह एक विनम्र रिमाइंडर है कि इनवॉइस {{invoice_number}} की राशि {{amount}} (देय तिथि {{due_date}}) हमारे रिकॉर्ड में अभी बकाया है।\n\n{{payment_details}}\n\nयदि आप भुगतान कर चुके हैं, तो कृपया भुगतान का रेफ़रेंस नंबर भेज दें ताकि हम अपना रिकॉर्ड अपडेट कर सकें।\n\nधन्यवाद,\n{{company_name}}'),
('firm', 'email', 'hi', 'बकाया भुगतान: इनवॉइस {{invoice_number}}, {{days_overdue}} दिन से लंबित',
E'नमस्ते {{contact_name}} जी,\n\nहमारे रिकॉर्ड के अनुसार इनवॉइस {{invoice_number}} की राशि {{amount}}, जिसकी देय तिथि {{due_date}} थी, अब {{days_overdue}} दिन से बकाया है।\n\nकृपया इस सप्ताह भुगतान की व्यवस्था करें, या भुगतान की संभावित तारीख बताएं।\n\n{{payment_details}}\n\nसादर,\n{{company_name}}'),
('final', 'email', 'hi', 'अंतिम रिमाइंडर: इनवॉइस {{invoice_number}}, {{days_overdue}} दिन से बकाया',
E'नमस्ते {{contact_name}} जी,\n\nपिछले रिमाइंडर के बावजूद इनवॉइस {{invoice_number}} की राशि {{amount}} (देय तिथि {{due_date}}) {{days_overdue}} दिन से बकाया है।\n\nकृपया 7 दिनों के भीतर भुगतान करें, या यदि इनवॉइस में कोई समस्या है तो हमसे बात करें।\n\n{{interest_line}}\n\n{{payment_details}}\n\nसादर,\n{{company_name}}'),
('friendly', 'whatsapp', 'hi', null,
E'नमस्ते {{contact_name}} जी, {{company_name}} की ओर से विनम्र रिमाइंडर: इनवॉइस {{invoice_number}} की राशि {{amount}} (देय तिथि {{due_date}}) बकाया है।\n{{payment_details}}\nयदि भुगतान हो चुका है तो कृपया UTR/रेफ़रेंस भेज दें। धन्यवाद!'),
('firm', 'whatsapp', 'hi', null,
E'नमस्ते {{contact_name}} जी, {{company_name}} का इनवॉइस {{invoice_number}} ({{amount}}) {{days_overdue}} दिन से बकाया है (देय तिथि {{due_date}})। कृपया भुगतान की तारीख बताएं।\n{{payment_details}}'),
('final', 'whatsapp', 'hi', null,
E'नमस्ते {{contact_name}} जी, {{company_name}} की ओर से अंतिम रिमाइंडर: इनवॉइस {{invoice_number}} ({{amount}}) {{days_overdue}} दिन से बकाया है। कृपया 7 दिनों में भुगतान करें या हमसे बात करें।\n{{interest_line}}\n{{payment_details}}');

-- ─────────────────────────────────────────────────────────────── organisation setup
create or replace function public.create_organization(
  p_name text,
  p_state_code text default null,
  p_gstin text default null,
  p_is_demo boolean default false
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to create an organisation' using errcode = '42501'; end if;
  insert into public.organizations(name, state_code, gstin, is_demo)
  values (p_name, coalesce(p_state_code, substr(p_gstin, 1, 2)), p_gstin, p_is_demo)
  returning id into v_org;
  insert into public.org_members(org_id, user_id, role) values (v_org, auth.uid(), 'owner');
  perform public.log_activity(v_org, null, null, 'org.created', 'Organisation created');
  return v_org;
end $$;

-- ─────────────────────────────────────────────────────────────── reminder drafting
-- Build the subject/body/recipient for one invoice reminder (used by the daily job and by "send reminder now").
create or replace function public.build_reminder(
  p_invoice uuid,
  p_tone public.reminder_tone,
  p_channel public.reminder_channel,
  p_as_of date default public.today_ist()
) returns table (subject text, body text, recipient text)
language plpgsql stable security definer set search_path = '' as $$
declare
  r record; v_lang text; v_subject text; v_body text; v_vars jsonb; v_interest text; v_payment text;
begin
  select i.*, c.name as cname, c.contact_name, c.email, coalesce(nullif(c.whatsapp, ''), c.phone) as wa,
         o.name as oname, o.reminder_language, o.payment_details, o.udyam_number, o.enterprise_category
    into r
    from public.invoices i
    join public.customers c on c.id = i.customer_id
    join public.organizations o on o.id = i.org_id
   where i.id = p_invoice;
  if not found then raise exception 'Invoice not found'; end if;
  if not public.can_access(r.org_id) then raise exception 'Not allowed' using errcode = '42501'; end if;

  v_lang := r.reminder_language;
  select coalesce(mt.subject, d.subject), coalesce(mt.body, d.body) into v_subject, v_body
    from public.default_message_templates d
    left join public.message_templates mt
      on mt.org_id = r.org_id and mt.tone = d.tone and mt.channel = d.channel and mt.language = d.language
   where d.tone = p_tone and d.channel = p_channel and d.language = v_lang;

  if p_tone = 'final' and r.enterprise_category in ('micro', 'small') and coalesce(r.udyam_number, '') <> '' then
    v_interest := case v_lang
      when 'hi' then 'एक पंजीकृत MSME (उद्यम: ' || r.udyam_number || ') होने के नाते, MSMED अधिनियम, 2006 की धारा 16 के तहत तय अवधि (अधिकतम 45 दिन) के बाद देर से भुगतान पर हम ब्याज के हकदार हैं।'
      else 'As a registered MSME (Udyam: ' || r.udyam_number || '), we are entitled to interest under Section 16 of the MSMED Act, 2006 on payments delayed beyond the agreed period (maximum 45 days).'
    end;
  end if;
  if coalesce(r.payment_details, '') <> '' then
    v_payment := case v_lang when 'hi' then 'भुगतान विवरण: ' else 'Payment details: ' end || r.payment_details;
  end if;

  v_vars := jsonb_build_object(
    'customer_name', r.cname,
    'contact_name', coalesce(nullif(r.contact_name, ''), r.cname),
    'invoice_number', r.invoice_number,
    'amount', public.format_inr(r.outstanding_paise),
    'due_date', public.format_date_in(r.due_date),
    'days_overdue', greatest(0, p_as_of - r.due_date),
    'company_name', r.oname,
    'payment_details', v_payment,
    'interest_line', v_interest
  );
  subject := public.render_template(v_subject, v_vars);
  body := public.render_template(v_body, v_vars);
  recipient := case p_channel when 'email' then r.email else r.wa end;
  return next;
end $$;

-- Daily job: draft the reminders that are due today. Runs from pg_cron for every org,
-- or on demand for one org. Drafts wait in the approval queue; nothing is sent from here.
create or replace function public.queue_due_reminders(p_as_of date default public.today_ist(), p_org uuid default null)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  r record; v_sched int[]; v_step int; v_last int; v_offset int; v_ch public.reminder_channel;
  v_tone public.reminder_tone; b record; v_count int := 0; v_id uuid;
begin
  if not (public.is_trusted_session() or (p_org is not null and public.is_member(p_org))) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  for r in
    select i.id, i.org_id, i.customer_id, i.due_date, o.reminder_schedule, o.reminder_channels,
           c.email, coalesce(nullif(c.whatsapp, ''), c.phone) as wa
      from public.invoices i
      join public.customers c on c.id = i.customer_id
      join public.organizations o on o.id = i.org_id
     where i.state = 'open' and i.payment_status <> 'paid' and i.outstanding_paise > 0
       and not c.reminders_paused
       and (i.snoozed_until is null or i.snoozed_until < p_as_of)
       and (p_org is null or i.org_id = p_org)
  loop
    v_offset := p_as_of - r.due_date;
    select array_agg(s order by s) into v_sched from unnest(r.reminder_schedule) s;
    select max(s) into v_step from unnest(v_sched) s where s <= v_offset;
    continue when v_step is null;
    -- After the last step, keep nudging every 15 days.
    v_last := v_sched[array_length(v_sched, 1)];
    if v_offset > v_last then v_step := v_last + 15 * ((v_offset - v_last) / 15); end if;
    v_tone := public.tone_for_step(v_step);

    foreach v_ch in array r.reminder_channels loop
      continue when (case v_ch when 'email' then r.email else r.wa end) is null
                 or btrim(case v_ch when 'email' then r.email else r.wa end) = '';
      continue when exists (select 1 from public.reminders x where x.invoice_id = r.id and x.step = v_step and x.channel = v_ch);

      -- An older draft nobody approved is superseded by the new, firmer one.
      update public.reminders set status = 'skipped', error = 'Superseded by a later reminder'
       where invoice_id = r.id and channel = v_ch and status = 'draft';

      select * into b from public.build_reminder(r.id, v_tone, v_ch, p_as_of);
      insert into public.reminders(org_id, invoice_id, customer_id, step, tone, channel, recipient, subject, body, scheduled_for)
      values (r.org_id, r.id, r.customer_id, v_step, v_tone, v_ch, b.recipient, b.subject, b.body, p_as_of)
      on conflict (invoice_id, step, channel) where step is not null do nothing
      returning id into v_id;
      if v_id is not null then v_count := v_count + 1; v_id := null; end if;
    end loop;
  end loop;
  return v_count;
end $$;

-- ─────────────────────────────────────────────────────────────── payments
-- Record a payment and apply it to invoices in one transaction.
-- p_allocations: [{"invoice_id": "...", "amount_paise": 11600000, "tds_paise": 200000}, ...]
create or replace function public.record_payment(
  p_org uuid,
  p_customer uuid,
  p_received_on date,
  p_amount_paise bigint,
  p_allocations jsonb,
  p_method public.payment_method default 'other',
  p_reference text default null,
  p_bank_transaction uuid default null,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_payment uuid; a jsonb; v_inv record; v_alloc_cash bigint := 0; v_amt bigint; v_tds bigint; v_numbers text[] := '{}';
begin
  if not public.can_access(p_org) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_amount_paise is null or p_amount_paise <= 0 then raise exception 'Payment amount must be more than zero'; end if;
  if not exists (select 1 from public.customers where id = p_customer and org_id = p_org) then
    raise exception 'Customer not found in this organisation';
  end if;

  insert into public.payments(org_id, customer_id, received_on, amount_paise, method, reference, bank_transaction_id, notes)
  values (p_org, p_customer, p_received_on, p_amount_paise, p_method, p_reference, p_bank_transaction, p_notes)
  returning id into v_payment;

  for a in select * from jsonb_array_elements(coalesce(p_allocations, '[]')) loop
    v_amt := coalesce((a->>'amount_paise')::bigint, 0);
    v_tds := coalesce((a->>'tds_paise')::bigint, 0);
    if v_amt < 0 or v_tds < 0 or v_amt + v_tds = 0 then raise exception 'Each allocation needs a positive amount'; end if;
    select id, invoice_number, outstanding_paise, customer_id into v_inv
      from public.invoices where id = (a->>'invoice_id')::uuid and org_id = p_org for update;
    if not found then raise exception 'Invoice % not found in this organisation', a->>'invoice_id'; end if;
    if v_inv.customer_id <> p_customer then raise exception 'Invoice % belongs to a different customer', v_inv.invoice_number; end if;
    if v_amt + v_tds > v_inv.outstanding_paise then
      raise exception 'Allocation of % is more than the % outstanding on %',
        public.format_inr(v_amt + v_tds), public.format_inr(v_inv.outstanding_paise), v_inv.invoice_number;
    end if;
    insert into public.payment_allocations(org_id, payment_id, invoice_id, amount_paise, tds_paise)
    values (p_org, v_payment, v_inv.id, v_amt, v_tds);
    v_alloc_cash := v_alloc_cash + v_amt;
    v_numbers := v_numbers || v_inv.invoice_number;
    perform public.log_activity(p_org, v_inv.id, p_customer, 'payment.recorded',
      'Payment of ' || public.format_inr(v_amt) || case when v_tds > 0 then ' (+ ' || public.format_inr(v_tds) || ' TDS)' else '' end || ' recorded',
      jsonb_build_object('payment_id', v_payment, 'amount_paise', v_amt, 'tds_paise', v_tds));
  end loop;

  if v_alloc_cash > p_amount_paise then
    raise exception 'Allocated % but the payment is only %', public.format_inr(v_alloc_cash), public.format_inr(p_amount_paise);
  end if;

  if p_bank_transaction is not null then
    update public.bank_transactions set status = 'matched', payment_id = v_payment
     where id = p_bank_transaction and org_id = p_org;
    if not found then raise exception 'Bank transaction not found'; end if;
  end if;

  -- Paid invoices no longer need their queued reminders.
  update public.reminders r set status = 'skipped', error = 'Invoice paid'
    from public.invoices i
   where r.invoice_id = i.id and i.payment_status = 'paid' and r.status in ('draft', 'approved')
     and i.id in (select invoice_id from public.payment_allocations where payment_id = v_payment);

  return v_payment;
end $$;

-- Deleting a payment frees its bank transaction for re-matching.
create or replace function public.payments_before_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.bank_transactions set status = 'unmatched', payment_id = null where payment_id = old.id;
  return old;
end $$;
create trigger payments_unmatch before delete on public.payments
  for each row execute function public.payments_before_delete();

-- ─────────────────────────────────────────────────────────────── views
create or replace view public.invoice_overview with (security_invoker = on) as
select
  i.*,
  c.name as customer_name, c.contact_name, c.email as customer_email,
  coalesce(nullif(c.whatsapp, ''), c.phone) as customer_whatsapp, c.reminders_paused,
  greatest(0, public.today_ist() - i.due_date) as days_overdue,
  case
    when i.outstanding_paise = 0 then 'settled'
    when public.today_ist() <= i.due_date then 'current'
    when public.today_ist() - i.due_date <= 30 then '1-30'
    when public.today_ist() - i.due_date <= 60 then '31-60'
    when public.today_ist() - i.due_date <= 90 then '61-90'
    else '90+'
  end as ageing_bucket,
  (select count(*) from public.reminders r where r.invoice_id = i.id and r.status = 'sent') as reminders_sent,
  (select max(r.sent_at) from public.reminders r where r.invoice_id = i.id and r.status = 'sent') as last_reminded_at
from public.invoices i
join public.customers c on c.id = i.customer_id;

create or replace view public.customer_overview with (security_invoker = on) as
select
  c.*,
  coalesce(s.open_invoices, 0) as open_invoices,
  coalesce(s.outstanding_paise, 0) as outstanding_paise,
  coalesce(s.overdue_paise, 0) as overdue_paise,
  coalesce(s.max_days_overdue, 0) as max_days_overdue,
  coalesce(h.paid_invoices, 0) as paid_invoices,
  h.avg_days_late,
  h.on_time_rate,
  (select max(p.received_on) from public.payments p where p.customer_id = c.id) as last_payment_on
from public.customers c
left join lateral (
  select count(*) as open_invoices, sum(i.outstanding_paise) as outstanding_paise,
         sum(i.outstanding_paise) filter (where i.due_date < public.today_ist()) as overdue_paise,
         max(greatest(0, public.today_ist() - i.due_date)) as max_days_overdue
    from public.invoices i
   where i.customer_id = c.id and i.state in ('open', 'disputed') and i.outstanding_paise > 0
) s on true
left join lateral (
  select count(*) as paid_invoices, round(avg(i.paid_at - i.due_date))::int as avg_days_late,
         round(avg(case when i.paid_at <= i.due_date then 1.0 else 0.0 end), 2) as on_time_rate
    from public.invoices i
   where i.customer_id = c.id and i.payment_status = 'paid' and i.paid_at is not null
) h on true;

-- ─────────────────────────────────────────────────────────────── dashboard
create or replace function public.dashboard_summary(p_org uuid, p_as_of date default public.today_ist())
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  if not public.can_access(p_org) then raise exception 'Not allowed' using errcode = '42501'; end if;

  with open_inv as (
    select i.*, p_as_of - i.due_date as late
      from public.invoices i
     where i.org_id = p_org and i.state in ('open', 'disputed') and i.outstanding_paise > 0
  ), buckets as (
    select b.bucket,
           count(o.id) as cnt,
           coalesce(sum(o.outstanding_paise), 0) as amt
      from (values ('current', 1), ('1-30', 2), ('31-60', 3), ('61-90', 4), ('90+', 5)) as b(bucket, ord)
      left join open_inv o on o.state = 'open' and b.bucket = case
           when o.late <= 0 then 'current' when o.late <= 30 then '1-30'
           when o.late <= 60 then '31-60' when o.late <= 90 then '61-90' else '90+' end
     group by b.bucket, b.ord
  ), sales90 as (
    select coalesce(sum(total_paise), 0) as amt from public.invoices
     where org_id = p_org and state <> 'cancelled' and issue_date > p_as_of - 90 and issue_date <= p_as_of
  ), debtors as (
    select c.id, c.name,
           sum(o.outstanding_paise) as outstanding,
           coalesce(sum(o.outstanding_paise) filter (where o.late > 0), 0) as overdue,
           max(greatest(o.late, 0)) as oldest
      from open_inv o join public.customers c on c.id = o.customer_id
     where o.state = 'open'
     group by c.id, c.name
     order by overdue desc, outstanding desc
     limit 5
  )
  select jsonb_build_object(
    'as_of', p_as_of,
    'total_outstanding_paise', coalesce((select sum(outstanding_paise) from open_inv where state = 'open'), 0),
    'total_overdue_paise', coalesce((select sum(outstanding_paise) from open_inv where state = 'open' and late > 0), 0),
    'disputed_paise', coalesce((select sum(outstanding_paise) from open_inv where state = 'disputed'), 0),
    'open_invoices', (select count(*) from open_inv where state = 'open'),
    'overdue_invoices', (select count(*) from open_inv where state = 'open' and late > 0),
    'ageing', (select jsonb_object_agg(bucket, jsonb_build_object('count', cnt, 'amount_paise', amt)) from buckets),
    'collected_this_month_paise', coalesce((select sum(amount_paise) from public.payments
        where org_id = p_org and received_on >= date_trunc('month', p_as_of)::date and received_on <= p_as_of), 0),
    'collected_last_30_days_paise', coalesce((select sum(amount_paise) from public.payments
        where org_id = p_org and received_on > p_as_of - 30 and received_on <= p_as_of), 0),
    'dso_days', case when (select amt from sales90) > 0
        then round(coalesce((select sum(outstanding_paise) from open_inv where state = 'open'), 0)::numeric
                   / (select amt from sales90) * 90)::int else 0 end,
    'reminders_awaiting_approval', (select count(*) from public.reminders where org_id = p_org and status = 'draft'),
    'unmatched_bank_credits', (select count(*) from public.bank_transactions where org_id = p_org and status in ('unmatched', 'suggested')),
    'top_debtors', coalesce((select jsonb_agg(jsonb_build_object(
        'customer_id', id, 'name', name, 'outstanding_paise', outstanding, 'overdue_paise', overdue, 'oldest_days_overdue', oldest))
        from debtors), '[]')
  ) into v;
  return v;
end $$;

-- ─────────────────────────────────────────────────────────────── API keys
-- Returns the full key once ("pu_live_..."); only its sha256 is stored.
create or replace function public.create_api_key(p_org uuid, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_key text;
begin
  if not public.has_role(p_org, '{owner,admin}') then raise exception 'Only owners and admins can create API keys' using errcode = '42501'; end if;
  v_key := 'pu_live_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.api_keys(org_id, name, key_hash, prefix)
  values (p_org, p_name, encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), left(v_key, 12));
  perform public.log_activity(p_org, null, null, 'api_key.created', 'API key "' || p_name || '" created');
  return v_key;
end $$;

-- Server-side only: map an API key to its organisation.
create or replace function public.resolve_api_key(p_key text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  update public.api_keys set last_used_at = now()
   where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex') and revoked_at is null
  returning org_id into v_org;
  return v_org;
end $$;

-- ─────────────────────────────────────────────────────────────── grants
-- Postgres lets PUBLIC execute every function by default; only signed-in users and the server may call ours.
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated, service_role;
alter default privileges in schema public revoke execute on functions from public, anon;
revoke execute on function public.resolve_api_key(text) from public, authenticated;
grant execute on function public.resolve_api_key(text) to service_role;
revoke execute on function public.refresh_invoice_payments(uuid) from public, authenticated;
revoke execute on function public.log_activity(uuid, uuid, uuid, text, text, jsonb) from public, authenticated;
grant execute on function public.log_activity(uuid, uuid, uuid, text, text, jsonb) to service_role;
