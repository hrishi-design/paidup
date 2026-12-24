# PaidUp MCP server

Chase unpaid invoices by talking to Claude:

> "Who owes me the most, and how late are they?"
> "Draft reminders for everything overdue more than 15 days, in Hindi for the WhatsApp ones."
> "Sharma Traders paid ₹1,18,000 by NEFT today, UTR HDFC123. Record it."
> "Match this week's bank credits."
> "How much interest can I claim under the MSME Act on KP/26-27/0092?"

The server talks to the PaidUp REST API with an organisation API key. It never touches the database
directly, so every rule PaidUp enforces (organisation scoping, demo mode, payment validation) applies.
**Reminders are only drafted until you approve them**: Claude shows you the drafts and sends them only
when you say so. Demo organisations never send anything.

## Tools

| Tool | What it does |
|---|---|
| `paidup_overview` | Outstanding, overdue, ageing, DSO, 30-day cash forecast, top debtors |
| `list_invoices` · `get_invoice` | Find invoices by status, customer or number; full detail with payments and reminders |
| `update_invoice` | Snooze, dispute, write off or reopen |
| `msme_interest` | Statutory interest under Sec 16 of the MSMED Act |
| `list_customers` · `get_customer` | What each customer owes, with a payment-behaviour grade (A–E) |
| `customer_statement` | Ready-to-send account statement |
| `list_reminder_drafts` · `queue_due_reminders` · `remind_now` | See and create reminder drafts |
| `rewrite_reminder` · `skip_reminder` | Change tone or language (English/Hindi), or discard |
| `send_reminders` | Approve and send (email) or get a WhatsApp click-to-chat link |
| `record_payment` | Record money received, with TDS; applies oldest-first if you don't say which invoices |
| `list_unmatched_bank_credits` · `confirm_bank_match` | Match bank credits to invoices |
| `cash_forecast` | Expected collections week by week |

## Setup

You need PaidUp running somewhere the server can reach (`PAIDUP_API_URL`) and an API key (`PAIDUP_API_KEY`).

1. **Run PaidUp.** Either your deployed URL, or locally:
   ```bash
   pnpm install
   pnpm --filter @paidup/web dev        # http://localhost:3000
   ```
2. **Get an API key.** For your organisation: Settings → API keys in PaidUp. To try the demo data:
   ```bash
   pnpm --filter @paidup/mcp demo-key
   ```
3. **Add the server to Claude.**

   **Claude Desktop**: Settings → Developer → Edit Config, and add (use your own path to the repo):
   ```json
   {
     "mcpServers": {
       "paidup": {
         "command": "pnpm",
         "args": ["--silent", "--dir", "C:/path/to/PaidUp/packages/mcp", "start"],
         "env": {
           "PAIDUP_API_URL": "http://localhost:3000",
           "PAIDUP_API_KEY": "pu_live_..."
         }
       }
     }
   }
   ```
   Restart Claude Desktop. `--silent` matters: anything else printed on stdout breaks the MCP connection.

   **Claude Code**:
   ```bash
   claude mcp add paidup --env PAIDUP_API_URL=http://localhost:3000 --env PAIDUP_API_KEY=pu_live_... \
     -- pnpm --silent --dir /path/to/PaidUp/packages/mcp start
   ```

Keep the API key private: it can read and change everything in its organisation. Revoke it any time in
Settings → API keys.

## Development

```bash
pnpm --filter @paidup/mcp test        # drives every tool through a real MCP client against the API
pnpm --filter @paidup/mcp typecheck
```

The tests route the client's HTTP calls in-process to the PaidUp API and use the demo organisation in the
Supabase project from `apps/web/.env.local`. They change demo data, so reset it afterwards
(`supabase db reset --remote` for the hosted project).
