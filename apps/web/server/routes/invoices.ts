import {
  addDays, daysBetween, GST_RATES, importInvoicesCsv, msmeInterest, parseIndianDate, splitGst, toneForStep, todayIST,
  toPaise, validateGstin,
} from "@paidup/core";
import { Hono } from "hono";
import { z } from "zod";
import { requireOrg, type Ctx, type Env } from "../context";
import { ApiError, badRequest, dbError, must, notFound, parse } from "../errors";
import { extractInvoiceFromPdf } from "../services/ai";
import { env } from "../env";
import { ctxOf, getOrg, jsonBody, page, readUpload } from "../util";
import { CustomerInput } from "./customers";

export const invoices = new Hono<Env>();
invoices.use("/invoices", requireOrg);
invoices.use("/invoices/*", requireOrg);

const isoDate = z.string().refine((d) => parseIndianDate(d) !== null, "Use a date like 2026-12-24").transform((d) => parseIndianDate(d)!);

/** Find a customer by name (case-insensitive) or GSTIN, or create one. */
async function findOrCreateCustomer(ctx: Ctx, input: { name: string; gstin?: string | null; email?: string | null; phone?: string | null }) {
  const { data: found, error } = await ctx.db.from("customers").select("id, state_code, payment_terms_days")
    .eq("org_id", ctx.orgId).or(`name.ilike.${input.name.replace(/[%,()]/g, "")}${input.gstin ? `,gstin.eq.${input.gstin}` : ""}`).limit(1);
  dbError(error);
  if (found?.[0]) return { ...found[0], created: false };
  const created = must(await ctx.db.from("customers").insert({
    org_id: ctx.orgId, name: input.name.trim(), gstin: input.gstin ?? null, state_code: input.gstin?.slice(0, 2) ?? null,
    email: input.email ?? null, phone: input.phone ?? null, whatsapp: input.phone ?? null,
  }).select("id, state_code, payment_terms_days").single());
  return { ...created, created: true };
}

/** CGST+SGST when seller and buyer are in the same state, otherwise IGST. Unknown states default to intra-state. */
function taxSplit(totalTax: number, sellerState: string | null, buyerState: string | null) {
  if (!sellerState || !buyerState || sellerState === buyerState) {
    const cgst = Math.floor(totalTax / 2);
    return { cgst_paise: cgst, sgst_paise: totalTax - cgst, igst_paise: 0 };
  }
  return { cgst_paise: 0, sgst_paise: 0, igst_paise: totalTax };
}

// ── List with filters
invoices.get("/invoices", async (c) => {
  const ctx = ctxOf(c);
  const { from, to } = page(c);
  let q = ctx.db.from("invoice_overview").select("*", { count: "exact" }).eq("org_id", ctx.orgId);
  const status = c.req.query("status");
  const today = todayIST();
  switch (status) {
    case undefined: case "": case "all": break;
    case "open": q = q.eq("state", "open").gt("outstanding_paise", 0); break;
    case "overdue": q = q.eq("state", "open").gt("outstanding_paise", 0).lt("due_date", today); break;
    case "current": q = q.eq("state", "open").gt("outstanding_paise", 0).gte("due_date", today); break;
    case "paid": case "partially_paid": case "unpaid": q = q.eq("payment_status", status); break;
    case "disputed": case "written_off": case "cancelled": q = q.eq("state", status); break;
    default: throw badRequest("status must be one of open, overdue, current, paid, partially_paid, unpaid, disputed, written_off, cancelled");
  }
  const bucket = c.req.query("bucket");
  if (bucket) q = q.eq("ageing_bucket", bucket);
  const customer = c.req.query("customer_id");
  if (customer) q = q.eq("customer_id", customer);
  const search = c.req.query("search")?.trim().replace(/[%,()]/g, "");
  if (search) q = q.or(`invoice_number.ilike.%${search}%,customer_name.ilike.%${search}%`);
  const sort = c.req.query("sort") ?? "due_date";
  const col = { due_date: "due_date", issue_date: "issue_date", amount: "outstanding_paise", overdue: "days_overdue", number: "invoice_number" }[sort] ?? "due_date";
  const asc = c.req.query("order") ? c.req.query("order") === "asc" : col === "due_date" || col === "invoice_number";
  const { data, error, count } = await q.order(col, { ascending: asc }).range(from, to);
  dbError(error);
  return c.json({ total: count, items: data });
});

// ── Create one invoice
const InvoiceInput = z.object({
  customer_id: z.uuid().optional(),
  customer: CustomerInput.optional(),
  invoice_number: z.string().trim().min(1).max(60),
  issue_date: isoDate,
  due_date: isoDate.optional(),
  taxable_paise: z.number().int().min(0),
  gst_rate: z.union(GST_RATES.map((r) => z.literal(r)) as unknown as [z.ZodLiteral<number>, z.ZodLiteral<number>]).optional(),
  total_paise: z.number().int().positive().optional(),
  notes: z.string().max(2000).nullable().optional(),
  pdf_path: z.string().max(300).nullable().optional(),
}).refine((v) => v.customer_id || v.customer, "Give customer_id or a new customer")
  .refine((v) => v.gst_rate !== undefined || v.total_paise !== undefined, "Give gst_rate or total_paise");

invoices.post("/invoices", async (c) => {
  const ctx = ctxOf(c);
  const body = parse(InvoiceInput, await jsonBody(c));
  const org = await getOrg(ctx);
  const customer = body.customer_id
    ? must(await ctx.db.from("customers").select("id, state_code, payment_terms_days").eq("org_id", ctx.orgId).eq("id", body.customer_id).maybeSingle(), "Customer")
    : await findOrCreateCustomer(ctx, body.customer!);

  let tax: { cgst_paise: number; sgst_paise: number; igst_paise: number };
  let total: number;
  if (body.gst_rate !== undefined) {
    const s = splitGst(body.taxable_paise, body.gst_rate, org.state_code ?? "", customer.state_code ?? org.state_code ?? "");
    tax = { cgst_paise: s.cgst, sgst_paise: s.sgst, igst_paise: s.igst };
    total = s.total;
  } else {
    total = body.total_paise!;
    if (total < body.taxable_paise) throw badRequest("total_paise cannot be less than taxable_paise");
    tax = taxSplit(total - body.taxable_paise, org.state_code, customer.state_code);
  }
  const due = body.due_date ?? addDays(body.issue_date, customer.payment_terms_days ?? org.default_payment_terms_days);
  const data = must(await ctx.db.from("invoices").insert({
    org_id: ctx.orgId, customer_id: customer.id, invoice_number: body.invoice_number, issue_date: body.issue_date, due_date: due,
    taxable_paise: body.taxable_paise, ...tax, total_paise: total, notes: body.notes ?? null, pdf_path: body.pdf_path ?? null,
    source: ctx.via === "api_key" ? "api" : body.pdf_path ? "pdf" : "manual",
  }).select().single());
  return c.json(data, 201);
});

// ── Bulk import from CSV (Zoho / Tally / spreadsheet export). ?dry_run=true previews without saving.
invoices.post("/invoices/import", async (c) => {
  const ctx = ctxOf(c);
  const up = await readUpload(c);
  const dryRun = c.req.query("dry_run") === "true" || up.fields.dry_run === "true";
  const org = await getOrg(ctx);
  const parsed = importInvoicesCsv(up.text(), { defaultTermsDays: org.default_payment_terms_days });

  const numbers = parsed.invoices.map((i) => i.invoiceNumber);
  const { data: existing, error } = numbers.length
    ? await ctx.db.from("invoices").select("invoice_number").eq("org_id", ctx.orgId).in("invoice_number", numbers)
    : { data: [], error: null };
  dbError(error);
  const taken = new Set((existing ?? []).map((e) => e.invoice_number));
  const fresh = parsed.invoices.filter((i) => !taken.has(i.invoiceNumber));
  const duplicates = parsed.invoices.filter((i) => taken.has(i.invoiceNumber)).map((i) => i.invoiceNumber);

  if (dryRun) {
    return c.json({ dry_run: true, to_create: fresh, duplicates, errors: parsed.errors, unmapped_columns: parsed.unmappedColumns });
  }

  const created: string[] = [];
  const customersCreated = new Set<string>();
  const rowErrors = [...parsed.errors];
  for (const inv of fresh) {
    try {
      const customer = await findOrCreateCustomer(ctx, { name: inv.customerName, gstin: inv.customerGstin, email: inv.customerEmail, phone: inv.customerPhone });
      if (customer.created) customersCreated.add(inv.customerName);
      const tax = taxSplit(inv.totalPaise - Math.min(inv.taxablePaise, inv.totalPaise), org.state_code, customer.state_code);
      const row = must(await ctx.db.from("invoices").insert({
        org_id: ctx.orgId, customer_id: customer.id, invoice_number: inv.invoiceNumber, issue_date: inv.issueDate, due_date: inv.dueDate,
        taxable_paise: Math.min(inv.taxablePaise, inv.totalPaise), ...tax, total_paise: inv.totalPaise, source: "csv",
      }).select("id").single());
      if (inv.amountPaidPaise > 0) {
        const { error: pe } = await ctx.db.rpc("record_payment", {
          p_org: ctx.orgId, p_customer: customer.id, p_received_on: inv.issueDate, p_amount_paise: inv.amountPaidPaise,
          p_allocations: [{ invoice_id: row.id, amount_paise: inv.amountPaidPaise }], p_method: "other",
          p_reference: "Paid before import", p_notes: `Imported from ${up.name}`,
        });
        dbError(pe);
      }
      created.push(inv.invoiceNumber);
    } catch (e) {
      rowErrors.push({ row: 0, message: `${inv.invoiceNumber}: ${(e as Error).message}` });
    }
  }
  return c.json({ created: created.length, invoice_numbers: created, customers_created: [...customersCreated], duplicates, errors: rowErrors }, 201);
});

// ── Read a PDF invoice with AI. Returns a draft to review; nothing is saved except the PDF itself.
invoices.post("/invoices/extract", async (c) => {
  const ctx = ctxOf(c);
  const org = await getOrg(ctx);
  if (!org.ai_enabled) throw new ApiError(403, "Turn on AI features in Settings to read PDF invoices.");
  if (!env.ai.enabled) throw new ApiError(503, "AI is not configured on this server (ANTHROPIC_API_KEY).");
  const up = await readUpload(c);
  if (!(up.bytes[0] === 0x25 && up.bytes[1] === 0x50 && up.bytes[2] === 0x44 && up.bytes[3] === 0x46)) throw badRequest("That file is not a PDF");

  const pdfPath = `${ctx.orgId}/invoices/${crypto.randomUUID()}.pdf`;
  const { error: se } = await ctx.db.storage.from("documents").upload(pdfPath, up.bytes, { contentType: "application/pdf" });
  if (se) throw new ApiError(500, `Could not store the PDF: ${se.message}`);

  const draft = await extractInvoiceFromPdf(up.bytes);
  const gstin = draft.buyer_gstin?.replace(/\s/g, "").toUpperCase() ?? null;
  const { data: match } = draft.buyer_name || gstin
    ? await ctx.db.from("customers").select("id, name").eq("org_id", ctx.orgId)
        .or([draft.buyer_name ? `name.ilike.${draft.buyer_name.replace(/[%,()]/g, "")}` : "", gstin ? `gstin.eq.${gstin}` : ""].filter(Boolean).join(","))
        .limit(1)
    : { data: [] };
  const issue = draft.issue_date ? parseIndianDate(draft.issue_date) : null;
  return c.json({
    pdf_path: pdfPath,
    draft,
    suggested: {
      invoice_number: draft.invoice_number,
      issue_date: issue,
      due_date: draft.due_date ? parseIndianDate(draft.due_date) : issue && draft.payment_terms_days != null ? addDays(issue, draft.payment_terms_days) : null,
      taxable_paise: draft.taxable_value != null ? toPaise(draft.taxable_value) : null,
      total_paise: draft.total != null ? toPaise(draft.total) : null,
      customer_id: match?.[0]?.id ?? null,
      customer: match?.[0] ? null : { name: draft.buyer_name, gstin: gstin && validateGstin(gstin).valid ? gstin : null, email: draft.buyer_email, phone: draft.buyer_phone },
    },
    warnings: [
      ...(gstin && !validateGstin(gstin).valid ? [`Buyer GSTIN ${gstin} failed the checksum. Check it against the PDF.`] : []),
      ...(draft.notes ? [draft.notes] : []),
      ...(draft.is_invoice ? [] : ["This does not look like a sales invoice."]),
    ],
  });
});

// ── One invoice with payments, reminders and MSME interest
invoices.get("/invoices/:id", async (c) => {
  const ctx = ctxOf(c);
  const id = c.req.param("id");
  const inv = must(await ctx.db.from("invoice_overview").select("*").eq("org_id", ctx.orgId).eq("id", id).maybeSingle(), "Invoice");
  const [{ data: allocations, error: e1 }, { data: reminders, error: e2 }] = await Promise.all([
    ctx.db.from("payment_allocations").select("amount_paise, tds_paise, payments(id, received_on, method, reference, amount_paise)")
      .eq("org_id", ctx.orgId).eq("invoice_id", id),
    ctx.db.from("reminders").select("id, step, tone, channel, recipient, subject, status, scheduled_for, sent_at, error")
      .eq("org_id", ctx.orgId).eq("invoice_id", id).order("created_at", { ascending: false }),
  ]);
  dbError(e1); dbError(e2);
  return c.json({ ...inv, payments: allocations, reminders, msme_interest: await interestFor(ctx, inv) });
});

async function interestFor(ctx: Ctx, inv: { issue_date: string; due_date: string; outstanding_paise: number | string }, asOf = todayIST()) {
  const org = await getOrg(ctx);
  return msmeInterest({
    outstandingPaise: Number(inv.outstanding_paise), invoiceDate: inv.issue_date,
    agreedTermsDays: daysBetween(inv.issue_date, inv.due_date), asOf,
    rbiBankRatePercent: Number(org.rbi_bank_rate), supplierCategory: org.enterprise_category,
    udyamRegistered: Boolean(org.udyam_number),
  });
}

invoices.get("/invoices/:id/interest", async (c) => {
  const ctx = ctxOf(c);
  const inv = must(await ctx.db.from("invoices").select("issue_date, due_date, outstanding_paise").eq("org_id", ctx.orgId).eq("id", c.req.param("id")).maybeSingle(), "Invoice");
  const asOf = c.req.query("as_of") ? parseIndianDate(c.req.query("as_of")!) : todayIST();
  if (!asOf) throw badRequest("as_of must be a date");
  return c.json(await interestFor(ctx, inv, asOf));
});

invoices.get("/invoices/:id/timeline", async (c) => {
  const ctx = ctxOf(c);
  const { data, error } = await ctx.db.from("activity_log").select("id, kind, message, meta, created_at")
    .eq("org_id", ctx.orgId).eq("invoice_id", c.req.param("id")).order("created_at", { ascending: false }).limit(200);
  dbError(error);
  return c.json(data);
});

// ── Actions: snooze, dispute, write off, cancel, re-open, edit notes/due date
const InvoiceAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("snooze"), until: isoDate }),
  z.object({ action: z.literal("dispute"), reason: z.string().trim().min(3).max(500) }),
  z.object({ action: z.literal("write_off") }),
  z.object({ action: z.literal("cancel") }),
  z.object({ action: z.literal("reopen") }),
  z.object({ action: z.literal("edit"), notes: z.string().max(2000).nullable().optional(), due_date: isoDate.optional() }),
]);

invoices.patch("/invoices/:id", async (c) => {
  const ctx = ctxOf(c);
  const id = c.req.param("id");
  const body = parse(InvoiceAction, await jsonBody(c));
  const current = must(await ctx.db.from("invoices").select("state, issue_date, amount_paid_paise").eq("org_id", ctx.orgId).eq("id", id).maybeSingle(), "Invoice");
  let patch: Record<string, unknown>;
  switch (body.action) {
    case "snooze":
      if (body.until <= todayIST()) throw badRequest("Snooze until a future date");
      patch = { snoozed_until: body.until }; break;
    case "dispute": patch = { state: "disputed", dispute_reason: body.reason }; break;
    case "write_off": patch = { state: "written_off" }; break;
    case "cancel":
      if (Number(current.amount_paid_paise) > 0) throw badRequest("This invoice has payments recorded. Delete them before cancelling, or write it off instead.");
      patch = { state: "cancelled" }; break;
    case "reopen": patch = { state: "open", dispute_reason: null, snoozed_until: null }; break;
    case "edit":
      if (body.due_date && body.due_date < current.issue_date) throw badRequest("Due date cannot be before the invoice date");
      patch = { ...(body.notes !== undefined ? { notes: body.notes } : {}), ...(body.due_date ? { due_date: body.due_date } : {}) }; break;
  }
  const data = must(await ctx.db.from("invoices").update(patch).eq("org_id", ctx.orgId).eq("id", id).select().single());
  // Pending reminders make no sense for an invoice that is no longer open.
  if (["disputed", "written_off", "cancelled"].includes(String(patch.state ?? ""))) {
    await ctx.db.from("reminders").update({ status: "skipped", error: `Invoice ${String(patch.state).replace("_", " ")}` })
      .eq("org_id", ctx.orgId).eq("invoice_id", id).in("status", ["draft", "approved"]);
  }
  return c.json(data);
});

invoices.delete("/invoices/:id", async (c) => {
  const ctx = ctxOf(c);
  const id = c.req.param("id");
  const { count } = await ctx.db.from("payment_allocations").select("id", { count: "exact", head: true }).eq("org_id", ctx.orgId).eq("invoice_id", id);
  if (count) return c.json({ error: "This invoice has payments recorded. Cancel or write it off instead." }, 409);
  const { error, count: deleted } = await ctx.db.from("invoices").delete({ count: "exact" }).eq("org_id", ctx.orgId).eq("id", id);
  dbError(error);
  if (!deleted) throw notFound("Invoice");
  return c.body(null, 204);
});

// ── "Send reminder now": draft a reminder outside the schedule
invoices.post("/invoices/:id/remind", async (c) => {
  const ctx = ctxOf(c);
  const id = c.req.param("id");
  const body = parse(z.object({
    channel: z.enum(["email", "whatsapp"]).default("email"),
    tone: z.enum(["friendly", "firm", "final"]).optional(),
  }), await jsonBody(c));
  const inv = must(await ctx.db.from("invoice_overview").select("id, customer_id, state, outstanding_paise, days_overdue").eq("org_id", ctx.orgId).eq("id", id).maybeSingle(), "Invoice");
  if (inv.state !== "open" || Number(inv.outstanding_paise) <= 0) throw badRequest("Only open, unpaid invoices can be reminded");
  const tone = body.tone ?? toneForStep(inv.days_overdue);
  const built = must(await ctx.db.rpc("build_reminder", { p_invoice: id, p_tone: tone, p_channel: body.channel }).single<{ subject: string; body: string; recipient: string | null }>());
  if (!built.recipient) throw badRequest(`This customer has no ${body.channel === "email" ? "email address" : "WhatsApp or phone number"}`);
  const data = must(await ctx.db.from("reminders").insert({
    org_id: ctx.orgId, invoice_id: id, customer_id: inv.customer_id, step: null, tone, channel: body.channel,
    recipient: built.recipient, subject: built.subject, body: built.body,
  }).select().single());
  return c.json(data, 201);
});
