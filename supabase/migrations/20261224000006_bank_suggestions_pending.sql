-- suggestions = null means "matching has not run for this credit yet" (e.g. rows inserted by the demo seed
-- or straight into the database). The API computes them the first time the credit is listed.
-- '[]' keeps meaning "matching ran and found nothing".
alter table public.bank_transactions
  alter column suggestions drop not null,
  alter column suggestions set default null;

update public.bank_transactions
   set suggestions = null
 where status = 'unmatched' and suggestions = '[]'::jsonb;
