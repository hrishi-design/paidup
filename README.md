# PaidUp

**Open-source payment follow-ups for Indian startups and MSMEs.** PaidUp tracks who owes you, drafts polite
reminders on a schedule (English or Hindi, email or WhatsApp), matches bank credits to invoices, and tells you
what interest the MSMED Act lets you claim. Run it yourself on Supabase, or work with it from Claude through MCP.

**Live demo: [paidup-tau.vercel.app](https://paidup-tau.vercel.app)**. Press "Open the demo" to look around a fictional
company with 150 invoices. Nothing you do there sends real messages.

> Status: backend, database, MCP server and the web app (dark "Night ledger" design, 3D sign-in page) are working and tested. Sign in with email and password, an email code or Google (see [docs/sign-in.md](docs/sign-in.md)).

## Why

Small Indian businesses often wait months to get paid, even though the MSMED Act caps credit at 45 days for micro and small suppliers.
Chasing payments means spreadsheets, awkward phone calls and reconciling bank statements by hand. PaidUp automates
the boring part and keeps a human in charge of anything that goes out.

## What it does

- **Knows who owes what.** Outstanding and overdue totals, ageing buckets (not due, 1–30, 31–60, 61–90, 90+), DSO,
  top debtors, and an A–E payment-behaviour grade for every customer.
- **Drafts reminders on a schedule.** 3 days before the due date, on the day, then 7, 15 and 30 days late, then
  every 15 days. The tone escalates from friendly to firm to final. Nothing is sent until you approve it.
- **Email and WhatsApp.** Email goes out over any SMTP provider. WhatsApp opens a click-to-chat link with the
  message already typed, so no WhatsApp Business API is needed.
- **Indian tax and law built in.** GST (CGST/SGST vs IGST), GSTIN checksum validation, TDS deducted on payments,
  and MSMED Act Section 15/16 interest (compounded monthly at 3× the RBI bank rate) for Udyam-registered micro and
  small enterprises. Amounts display in lakh/crore format.
- **Bank reconciliation.** Upload HDFC, ICICI, SBI or generic CSV statements. PaidUp suggests matches, including
  TDS-short payments, part payments and several invoices paid together.
- **Import from Tally, Zoho or a spreadsheet.** CSV import with a preview first, or let AI read PDF invoices.
- **Cash forecast.** When money is likely to arrive, week by week, based on each customer's real payment history.
- **MCP server.** Ask Claude "who's late this month?" or "record ₹1.18L from Sharma Traders" (see
  [packages/mcp](packages/mcp)).
- **AI is optional.** With an Anthropic key, PaidUp reads PDF invoices and rewrites reminders in any tone or in
  Hindi. Without one, everything else works on built-in templates. Only the document being read or the message
  being rewritten is sent to the AI, never your customer list or bank data.

## Architecture

```
apps/web          Next.js app; the REST API (/api/v1) is a Hono app inside it
packages/core     Pure TypeScript business logic: GST, ageing, reminders, MSME interest, matching, parsers
packages/mcp      MCP server (stdio) that calls the REST API with an organisation API key
packages/demo-data  Generates realistic fictional demo data and bank-statement fixtures with an answer key
packages/db-tests   Database tests: row-level security, payments, reminders
supabase/         Postgres schema, row-level security, SQL functions, daily cron job, storage
```

- **Postgres does the heavy lifting.** Money is stored as integer paise. Payment totals and statuses are kept
  correct by triggers. Every table has row-level security, so a signed-in user can only ever see their own
  organisation, enforced by the database itself.
- **Daily reminder job.** `pg_cron` runs at 9:00 AM IST and drafts the reminders that are due.
- **Two ways in.** People sign in with Supabase Auth; scripts and the MCP server use hashed, revocable API keys.

## Run it

You need Node 20+, pnpm, and a Supabase project (the free tier is enough) or the Supabase CLI with Docker.

```bash
git clone https://github.com/hrishi-design/paidup.git
cd paidup
pnpm install

# Database: hosted Supabase project
supabase login
supabase link --project-ref <your-project-ref>
supabase db push --include-seed        # schema + demo data

# (or locally: supabase start && supabase db reset)

cp .env.example apps/web/.env.local    # fill in your project URL and keys
pnpm dev                               # http://localhost:3000, API at /api/v1
```

Demo sign-in: `demo@paidup.example` / `paidup-demo-2026`. The demo company, Kaveri Packaging Pvt Ltd, its 25
customers, GSTINs, phone numbers and emails are all fictional, and demo organisations never send real messages.

Optional settings in `.env.local`: SMTP details for email, `ANTHROPIC_API_KEY` for the AI features, and
`CRON_SECRET` if your host calls the daily job instead of pg_cron.

## Deploy

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fhrishi-design%2Fpaidup&root-directory=apps%2Fweb&project-name=paidup&env=NEXT_PUBLIC_SUPABASE_URL,NEXT_PUBLIC_SUPABASE_ANON_KEY,SUPABASE_SERVICE_ROLE_KEY&envDescription=Your%20Supabase%20project's%20URL%20and%20keys%20(Project%20Settings%20%E2%86%92%20API)&envLink=https%3A%2F%2Fgithub.com%2Fhrishi-design%2Fpaidup%2Fblob%2Fmain%2Fdocs%2Fdeploy.md)

The button copies the repo to your GitHub, sets the root directory to `apps/web`, and asks for your
Supabase URL and keys. Steps, and what to change in Supabase afterwards: [docs/deploy.md](docs/deploy.md).
Sign-in methods (Google, Apple, email code): [docs/sign-in.md](docs/sign-in.md).

## Tests

```bash
pnpm --filter @paidup/core test      # business logic (GST, interest, matching, parsers)
pnpm --filter @paidup/web test       # REST API end to end against Supabase
pnpm --filter @paidup/mcp test       # every MCP tool through a real MCP client
pnpm db:test                         # row-level security and SQL functions (local Supabase)
```

GitHub Actions runs the typecheck, the core tests and a production build on every push.
The API, MCP and database tests need a real Supabase project, so run those locally.

## Disclaimer

MSME interest figures are estimates based on the MSMED Act, 2006 and the RBI bank rate you configure. They are
not legal advice; check with your CA or lawyer before claiming interest or approaching an MSME Samadhaan council.

## License

MIT
