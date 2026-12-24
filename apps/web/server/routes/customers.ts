import { formatINR, formatIndianDate, scoreCustomer, todayIST, validateGstin, whatsappLink } from "@paidup/core";
import { Hono } from "hono";
import { z } from "zod";
import { requireOrg, type Env } from "../context";
import { dbError, must, notFound, parse } from "../errors";
import { ctxOf, getOrg, jsonBody, page } from "../util";

export const customers = new Hono<Env>();
customers.use("/customers", requireOrg);
customers.use("/customers/*", requireOrg);

function withScore<T extends { paid_invoices: number; avg_days_late: number | null; on_time_rate: number | string | null; max_days_overdue: number }>(c: T) {
  return { ...c, behaviour: scoreCustomer({
    invoicesPaid: Number(c.paid_invoices), avgDaysLate: c.avg_days_late,
    onTimeRate: c.on_time_rate === null ? null : Number(c.on_time_rate), maxDaysOverdue: Number(c.max_days_overdue),
  }) };
}

export const CustomerInput = z.object({
  name: z.string().trim().min(1).max(200),
  gstin: z.string().trim().toUpperCase().refine((g) => validateGstin(g).valid, "Invalid GSTIN").nullable().optional(),
  state_code: z.string().regex(/^\d{2}$/).nullable().optional(),
  contact_name: z.string().max(120).nullable().optional(),
  email: z.email().nullable().optional(),
  phone: z.string().max(20).nullable().optional(),
  whatsapp: z.string().max(20).nullable().optional(),
  city: z.string().max(80).nullable().optional(),
  payment_terms_days: z.number().int().min(0).max(365).nullable().optional(),
  reminders_paused: z.boolean().optional(),
  notes: z.string().max(2000).nullable().optional(),
});

customers.get("/customers", async (c) => {
  const ctx = ctxOf(c);
  const { from, to } = page(c, 100);
  const sort = c.req.query("sort") ?? "overdue";
  const column = { overdue: "overdue_paise", outstanding: "outstanding_paise", name: "name", late: "max_days_overdue" }[sort] ?? "overdue_paise";
  let q = ctx.db.from("customer_overview").select("*", { count: "exact" }).eq("org_id", ctx.orgId);
  const search = c.req.query("search")?.trim();
  if (search) q = q.or(`name.ilike.%${search.replace(/[%,()]/g, "")}%,city.ilike.%${search.replace(/[%,()]/g, "")}%`);
  if (c.req.query("has_overdue") === "true") q = q.gt("overdue_paise", 0);
  const { data, error, count } = await q.order(column, { ascending: column === "name" }).range(from, to);
  dbError(error);
  return c.json({ total: count, items: (data ?? []).map(withScore) });
});

customers.post("/customers", async (c) => {
  const ctx = ctxOf(c);
  const body = parse(CustomerInput, await jsonBody(c));
  const data = must(await ctx.db.from("customers")
    .insert({ ...body, org_id: ctx.orgId, state_code: body.state_code ?? body.gstin?.slice(0, 2) ?? null }).select().single());
  return c.json(data, 201);
});

customers.get("/customers/:id", async (c) => {
  const ctx = ctxOf(c);
  const id = c.req.param("id");
  const customer = must(await ctx.db.from("customer_overview").select("*").eq("org_id", ctx.orgId).eq("id", id).maybeSingle(), "Customer");
  const [{ data: invoices, error: e1 }, { data: payments, error: e2 }] = await Promise.all([
    ctx.db.from("invoice_overview").select("id, invoice_number, issue_date, due_date, total_paise, outstanding_paise, payment_status, state, days_overdue, ageing_bucket, reminders_sent")
      .eq("org_id", ctx.orgId).eq("customer_id", id).order("issue_date", { ascending: false }),
    ctx.db.from("payments").select("id, received_on, amount_paise, method, reference, payment_allocations(invoice_id, amount_paise, tds_paise)")
      .eq("org_id", ctx.orgId).eq("customer_id", id).order("received_on", { ascending: false }).limit(50),
  ]);
  dbError(e1); dbError(e2);
  return c.json({ ...withScore(customer), invoices, payments });
});

customers.patch("/customers/:id", async (c) => {
  const ctx = ctxOf(c);
  const body = parse(CustomerInput.partial().strict(), await jsonBody(c));
  if (body.gstin && !body.state_code) body.state_code = body.gstin.slice(0, 2);
  const data = must(await ctx.db.from("customers").update(body).eq("org_id", ctx.orgId).eq("id", c.req.param("id")).select().maybeSingle(), "Customer");
  return c.json(data);
});

customers.delete("/customers/:id", async (c) => {
  const ctx = ctxOf(c);
  const { error, count } = await ctx.db.from("customers").delete({ count: "exact" }).eq("org_id", ctx.orgId).eq("id", c.req.param("id"));
  if (error?.code === "23503") return c.json({ error: "This customer has invoices or payments. Delete those first, or pause reminders instead." }, 409);
  dbError(error);
  if (!count) throw notFound("Customer");
  return c.body(null, 204);
});

// ── Account statement: every open invoice, as a message ready to send
customers.get("/customers/:id/statement", async (c) => {
  const ctx = ctxOf(c);
  const id = c.req.param("id");
  const [org, customer]: [any, any] = await Promise.all([
    getOrg(ctx),
    must(await ctx.db.from("customers").select("*").eq("org_id", ctx.orgId).eq("id", id).maybeSingle(), "Customer"),
  ]);
  const { data: open, error } = await ctx.db.from("invoice_overview")
    .select("invoice_number, issue_date, due_date, outstanding_paise, days_overdue")
    .eq("org_id", ctx.orgId).eq("customer_id", id).eq("state", "open").gt("outstanding_paise", 0).order("due_date");
  dbError(error);
  const total = (open ?? []).reduce((s, i) => s + Number(i.outstanding_paise), 0);
  const lines = (open ?? []).map((i) =>
    `• ${i.invoice_number} dated ${formatIndianDate(i.issue_date)}: ${formatINR(Number(i.outstanding_paise))}` +
    (i.days_overdue > 0 ? ` (${i.days_overdue} days overdue)` : ` (due ${formatIndianDate(i.due_date)})`));
  const text = [
    `Dear ${customer.contact_name || customer.name},`, "",
    `Here is your account statement with ${org.name} as on ${formatIndianDate(todayIST())}:`, "",
    ...lines, "", `Total outstanding: ${formatINR(total)}`,
    ...(org.payment_details ? ["", `Payment details: ${org.payment_details}`] : []),
    "", "Please let us know if anything doesn't match your records.", "", "Thank you,", org.name,
  ].join("\n");
  const phone = customer.whatsapp || customer.phone;
  return c.json({
    customer_id: id, total_outstanding_paise: total, invoices: open, subject: `Account statement from ${org.name}`, text,
    whatsapp_link: org.is_demo || !phone ? null : whatsappLink(phone, text),
  });
});
