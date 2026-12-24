# Deploy PaidUp

PaidUp is one Next.js app (web pages and the `/api/v1` REST API) plus a Supabase project. Vercel's free
Hobby plan is enough to run it.

## 1. Supabase

You need a Supabase project with the schema applied (see "Run it" in the README). Daily reminder drafts
are queued inside the database by pg_cron at 9 AM IST, so you don't need a cron job on the host.

## 2. Vercel

Use the **Deploy with Vercel** button in the README, or import the repo at vercel.com/new:

- **Root directory:** `apps/web` (the button sets this). Vercel detects Next.js and pnpm on its own.
- **Environment variables** (Project Settings → Environment Variables):

| Variable | Required | Where to find it |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Supabase → Project Settings → API |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Same page, anon / publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Same page, service_role / secret key. Server only, never expose it. |
| `APP_URL` | Recommended | Your live address, e.g. `https://paidup.vercel.app` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | For email reminders | Your SMTP provider (Brevo's free plan works) |
| `ANTHROPIC_API_KEY` | For AI features | console.anthropic.com |
| `SEND_SMS_HOOK_SECRET`, `TEXTBEE_API_KEY`, `TEXTBEE_DEVICE_ID` | For phone sign-in | See docs/sign-in.md |

## 3. Point Supabase at the live app

In Supabase → **Authentication → URL Configuration**:

- **Site URL:** your live address, e.g. `https://paidup.vercel.app`
- **Redirect URLs:** add `https://paidup.vercel.app/**` (and keep `http://localhost:3000/**` for local work)

Without this, sign-in emails and Google/Apple sign-in send people back to localhost.

## 4. Check it

- `https://<your-app>/api/v1/health` should return `{"ok":true,...}`.
- Open the site, wait for the intro, and press **Open the demo**.

## Keeping the public demo clean

Anyone can use the demo login, and its changes are saved. To restore the demo data, run
`supabase db reset --remote` from your machine (this wipes the whole database, so only do it on a
project used for the demo).
