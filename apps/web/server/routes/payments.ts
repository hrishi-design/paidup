import { parseIndianDate, todayIST } from "@paidup/core";
import { Hono } from "hono";
import { z } from "zod";
import { requireOrg, type Env } from "../context";
import { dbError, must, notFound, parse } from "../errors";
import { ctxOf, jsonBody, page } from "../util";

export const payments = new Hono<Env>();
payments.use("/payments", requireOrg);
payments.use("/payments/*", requireOrg);

export const Allocation = z.object({
  invoice_id: z.uuid(),
  amount_paise: z.number().int().min(0),
  tds_paise: z.number().int().min(0).default(0),
});

payments.get("/payments", async (c) => {
  const ctx = ctxOf(c);
  const { from, to } = page(c);
  let q = ctx.db.from("payments")
    .select("*, customers(name), payment_allocations(invoice_id, amount_paise, tds_paise, invoices(invoice_number))", { count: "exact" })
    .eq("org_id", ctx.orgId);
  if (c.req.query("customer_id")) q = q.eq("customer_id", c.req.query("customer_id")!);
  const { data, error, count } = await q.order("received_on", { ascending: false }).range(from, to);
  dbError(error);
  return c.json({ total: count, items: data });
});

// ── Record a payment and apply it to one or more invoices (with optional TDS per invoice)
payments.post("/payments", async (c) => {
  const ctx = ctxOf(c);
  const body = parse(z.object({
    customer_id: z.uuid(),
    received_on: z.string().refine((d) => parseIndianDate(d), "Use a date like 2026-12-24").transform((d) => parseIndianDate(d)!).default(todayIST()),
    amount_paise: z.number().int().positive(),
    method: z.enum(["upi", "neft", "rtgs", "imps", "cheque", "cash", "other"]).default("other"),
    reference: z.string().max(100).nullable().optional(),
    notes: z.string().max(1000).nullable().optional(),
    allocations: z.array(Allocation).min(1),
  }), await jsonBody(c));
  const { data: id, error } = await ctx.db.rpc("record_payment", {
    p_org: ctx.orgId, p_customer: body.customer_id, p_received_on: body.received_on, p_amount_paise: body.amount_paise,
    p_allocations: body.allocations, p_method: body.method, p_reference: body.reference ?? null, p_notes: body.notes ?? null,
  });
  dbError(error);
  return c.json(must(await ctx.db.from("payments").select("*, payment_allocations(*)").eq("id", id).single()), 201);
});

// ── Undo a payment (its invoices become unpaid again; a matched bank credit is freed)
payments.delete("/payments/:id", async (c) => {
  const ctx = ctxOf(c);
  const { error, count } = await ctx.db.from("payments").delete({ count: "exact" }).eq("org_id", ctx.orgId).eq("id", c.req.param("id"));
  dbError(error);
  if (!count) throw notFound("Payment");
  return c.body(null, 204);
});
