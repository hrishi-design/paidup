import { AGEING_BUCKETS, ageingBucket, cashForecast, todayIST, toCsv, toRupees } from "@paidup/core";
import { Hono } from "hono";
import { requireOrg, type Ctx, type Env } from "../context";
import { dbError } from "../errors";
import { ctxOf } from "../util";

export const dashboard = new Hono<Env>();
dashboard.use("/dashboard", requireOrg);
dashboard.use("/reports/*", requireOrg);

async function forecastFor(ctx: Ctx, horizonDays = 30) {
  const [{ data: open, error: e1 }, { data: customers, error: e2 }] = await Promise.all([
    ctx.db.from("invoices").select("id, customer_id, due_date, outstanding_paise")
      .eq("org_id", ctx.orgId).eq("state", "open").gt("outstanding_paise", 0),
    ctx.db.from("customer_overview").select("id, avg_days_late").eq("org_id", ctx.orgId),
  ]);
  dbError(e1); dbError(e2);
  const delays = Object.fromEntries((customers ?? []).map((c) => [c.id, c.avg_days_late ?? 0]));
  return cashForecast(
    (open ?? []).map((i) => ({ id: i.id, customerId: i.customer_id, dueDate: i.due_date, outstandingPaise: Number(i.outstanding_paise) })),
    delays, todayIST(), horizonDays);
}

// ── Everything the dashboard shows, in one call
dashboard.get("/dashboard", async (c) => {
  const ctx = ctxOf(c);
  const [{ data: summary, error }, forecast] = await Promise.all([
    ctx.db.rpc("dashboard_summary", { p_org: ctx.orgId }),
    forecastFor(ctx),
  ]);
  dbError(error);
  const { perInvoice: _omit, ...forecastSummary } = forecast;
  return c.json({ ...summary, forecast: forecastSummary });
});

dashboard.get("/reports/forecast", async (c) => {
  const days = Math.min(180, Math.max(7, Number(c.req.query("days") ?? 30) || 30));
  return c.json(await forecastFor(ctxOf(c), days));
});

// ── Ageing report: one row per customer, amounts per overdue bucket
dashboard.get("/reports/ageing", async (c) => {
  const ctx = ctxOf(c);
  const { data, error } = await ctx.db.from("invoice_overview")
    .select("customer_id, customer_name, due_date, outstanding_paise")
    .eq("org_id", ctx.orgId).eq("state", "open").gt("outstanding_paise", 0);
  dbError(error);
  const today = todayIST();
  const rows = new Map<string, Record<string, any>>();
  for (const r of data ?? []) {
    const row = rows.get(r.customer_id) ?? { customer_id: r.customer_id, customer: r.customer_name, total_paise: 0,
      ...Object.fromEntries(AGEING_BUCKETS.map((b) => [b, 0])) };
    const b = ageingBucket(r.due_date, today);
    row[b] = (row[b] as number) + Number(r.outstanding_paise);
    row.total_paise += Number(r.outstanding_paise);
    rows.set(r.customer_id, row);
  }
  const list = [...rows.values()].sort((a, b) => b.total_paise - a.total_paise);

  if (c.req.query("format") === "csv") {
    const csv = toCsv([["Customer", "Not yet due", "1-30 days", "31-60 days", "61-90 days", "90+ days", "Total"],
      ...list.map((r) => [r.customer, ...AGEING_BUCKETS.map((b) => toRupees(r[b] as number)), toRupees(r.total_paise)])]);
    return c.body(csv, 200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="ageing-${today}.csv"` });
  }
  return c.json({ as_of: today, buckets: AGEING_BUCKETS, rows: list });
});

// ── All invoices as CSV (for your CA or Tally)
dashboard.get("/reports/invoices.csv", async (c) => {
  const ctx = ctxOf(c);
  const { data, error } = await ctx.db.from("invoice_overview")
    .select("invoice_number, customer_name, issue_date, due_date, taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise, amount_paid_paise, tds_paise, outstanding_paise, payment_status, state, days_overdue")
    .eq("org_id", ctx.orgId).order("issue_date");
  dbError(error);
  const csv = toCsv([
    ["Invoice", "Customer", "Invoice date", "Due date", "Taxable", "CGST", "SGST", "IGST", "Total", "Received (incl. TDS)", "TDS", "Outstanding", "Payment status", "State", "Days overdue"],
    ...(data ?? []).map((r) => [r.invoice_number, r.customer_name, r.issue_date, r.due_date,
      ...[r.taxable_paise, r.cgst_paise, r.sgst_paise, r.igst_paise, r.total_paise, r.amount_paid_paise, r.tds_paise, r.outstanding_paise].map((p) => toRupees(Number(p))),
      r.payment_status, r.state, r.days_overdue]),
  ]);
  return c.body(csv, 200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="invoices-${todayIST()}.csv"` });
});
