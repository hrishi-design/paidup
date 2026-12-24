import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { Env } from "./context";
import { env } from "./env";
import { ApiError } from "./errors";
import { account } from "./routes/account";
import { bank } from "./routes/bank";
import { customers } from "./routes/customers";
import { dashboard } from "./routes/dashboard";
import { hooks } from "./routes/hooks";
import { invoices } from "./routes/invoices";
import { payments } from "./routes/payments";
import { reminders } from "./routes/reminders";
import { serviceClient } from "./supabase";

/**
 * PaidUp REST API, mounted at /api/v1 (see app/api/[[...route]]/route.ts).
 * Money is always integer paise; dates are YYYY-MM-DD (IST).
 * Docs: docs/api.md
 */
export const app = new Hono<Env>().basePath("/api/v1");

app.get("/health", (c) => c.json({ ok: true, service: "paidup", ai: env.ai.enabled }));

// Daily job for hosts without pg_cron (e.g. Vercel Cron): Authorization: Bearer $CRON_SECRET
app.post("/cron/daily", async (c) => {
  if (!env.cronSecret || c.req.header("authorization") !== `Bearer ${env.cronSecret}`) throw new ApiError(401, "Bad cron secret");
  const { data, error } = await serviceClient().rpc("queue_due_reminders", {});
  if (error) throw new ApiError(500, error.message);
  return c.json({ queued: data });
});

app.route("/", account);
app.route("/", dashboard);
app.route("/", customers);
app.route("/", invoices);
app.route("/", payments);
app.route("/", reminders);
app.route("/", bank);
app.route("/", hooks);

app.notFound((c) => c.json({ error: "Not found" }, 404));

app.onError((err, c) => {
  if (err instanceof ApiError) {
    return c.json({ error: err.message, ...(err.details ? { details: err.details } : {}) }, err.status as 400);
  }
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  console.error("[paidup] unhandled error", err);
  return c.json({ error: "Something went wrong" }, 500);
});
