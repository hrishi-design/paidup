import { formatIndianDate, formatINR } from "@paidup/core";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { PaidUpError, qs, type Api } from "./api.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const inr = (paise: number | string | null | undefined) => formatINR(Number(paise ?? 0));
const date = (iso: string | null | undefined) => (iso ? formatIndianDate(iso) : "-");
const rupeesToPaise = (r: number) => Math.round(r * 100);

const INSTRUCTIONS = `PaidUp tracks unpaid invoices for an Indian business and chases them politely.
Amounts in tool inputs are rupees; tool outputs show ₹ with Indian digit grouping. Dates are IST.
Reminders are drafted first and only sent when send_reminders is called: always show the user the drafts
(recipient, tone and text) and get their go-ahead before sending. Demo organisations never send anything.
Prefer invoice numbers (e.g. KP/26-27/0092) and customer names when talking to the user; ids are for tool calls.`;

type Text = { content: { type: "text"; text: string }[]; isError?: boolean };
const text = (s: string): Text => ({ content: [{ type: "text", text: s }] });

/** Wrap a handler so API errors come back to Claude as readable tool errors instead of crashes. */
function safe<A>(fn: (args: A) => Promise<string>) {
  return async (args: A): Promise<Text> => {
    try { return text(await fn(args)); }
    catch (e) {
      const msg = e instanceof PaidUpError ? e.message : `Unexpected error: ${(e as Error).message}`;
      return { ...text(msg), isError: true };
    }
  };
}

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

export function createServer(api: Api): McpServer {
  const server = new McpServer({ name: "paidup", version: "0.1.0" }, { instructions: INSTRUCTIONS });

  // ── lookups by name/number so Claude can use what the user says ──────────────────────────
  async function resolveCustomer(ref: string): Promise<{ id: string; name: string }> {
    if (UUID.test(ref)) return { id: ref, name: (await api.get(`/customers/${ref}`)).name };
    const { items } = await api.get(`/customers${qs({ search: ref, limit: 10 })}`);
    const exact = items.filter((c: any) => c.name.toLowerCase() === ref.toLowerCase());
    const pick = exact.length === 1 ? exact[0] : items.length === 1 ? items[0] : null;
    if (pick) return { id: pick.id, name: pick.name };
    if (!items.length) throw new PaidUpError(404, `No customer matches "${ref}".`);
    throw new PaidUpError(400, `"${ref}" matches several customers: ${items.map((c: any) => c.name).join(", ")}. Which one?`);
  }

  async function resolveInvoice(ref: string): Promise<string> {
    if (UUID.test(ref)) return ref;
    const { items } = await api.get(`/invoices${qs({ search: ref, limit: 10 })}`);
    const exact = items.find((i: any) => i.invoice_number.toLowerCase() === ref.toLowerCase());
    if (exact) return exact.id;
    if (items.length === 1) return items[0].id;
    if (!items.length) throw new PaidUpError(404, `No invoice matches "${ref}".`);
    throw new PaidUpError(400, `"${ref}" matches several invoices: ${items.map((i: any) => i.invoice_number).join(", ")}.`);
  }

  const invoiceLine = (i: any) =>
    `• ${i.invoice_number} | ${i.customer_name} | ${inr(i.outstanding_paise)} of ${inr(i.total_paise)} | due ${date(i.due_date)}` +
    (i.days_overdue > 0 ? ` | ${i.days_overdue} days overdue` : "") +
    (i.state !== "open" ? ` | ${i.state}` : "") + ` | id ${i.id}`;

  const reminderBlock = (r: any) => [
    `── Reminder ${r.id}`,
    `Invoice ${r.invoices?.invoice_number ?? "?"} · ${r.customers?.name ?? "?"} · ${r.tone} · ${r.channel} → ${r.recipient ?? "(no recipient)"}`,
    ...(r.subject ? [`Subject: ${r.subject}`] : []),
    r.body,
  ].join("\n");

  // ── overview ─────────────────────────────────────────────────────────────────────────────
  server.registerTool("paidup_overview", {
    title: "Receivables overview",
    description: "Snapshot of money owed: total outstanding and overdue, ageing buckets, DSO, cash expected in the next 30 days, top debtors, reminders awaiting approval and unmatched bank credits. Start here.",
    annotations: READ,
  }, safe(async () => {
    const d = await api.get("/dashboard");
    const ageing = Object.entries(d.ageing ?? {}).map(([b, v]: [string, any]) => `${b}: ${inr(v.amount_paise)} (${v.count})`).join(" · ");
    return [
      `Outstanding ${inr(d.total_outstanding_paise)} across ${d.open_invoices} invoices; overdue ${inr(d.total_overdue_paise)} (${d.overdue_invoices} invoices).`,
      `Ageing: ${ageing || "none"}`,
      `DSO: ${d.dso_days ?? "-"} days. Collected this month ${inr(d.collected_this_month_paise)}; last 30 days ${inr(d.collected_last_30_days_paise)}.`,
      `Expected in the next ${d.forecast?.horizonDays ?? 30} days: ${inr(d.forecast?.expectedPaise)}; at risk: ${inr(d.forecast?.atRiskPaise)}.`,
      `Reminders awaiting approval: ${d.reminders_awaiting_approval}. Unmatched bank credits: ${d.unmatched_bank_credits}.`,
      "Top debtors:",
      ...(d.top_debtors ?? []).map((t: any) => `• ${t.name}: ${inr(t.outstanding_paise)} outstanding, ${inr(t.overdue_paise)} overdue, oldest ${t.oldest_days_overdue ?? 0} days`),
    ].join("\n");
  }));

  // ── invoices ─────────────────────────────────────────────────────────────────────────────
  server.registerTool("list_invoices", {
    title: "List invoices",
    description: "List invoices, most urgent first. Use status 'overdue' to see who is late.",
    inputSchema: {
      status: z.enum(["open", "overdue", "current", "paid", "partially_paid", "unpaid", "disputed", "written_off", "all"]).default("open"),
      customer: z.string().optional().describe("Customer name or id"),
      search: z.string().optional().describe("Invoice number or customer name fragment"),
      sort: z.enum(["due_date", "overdue", "amount", "issue_date"]).default("due_date"),
      limit: z.number().int().min(1).max(100).default(25),
    },
    annotations: READ,
  }, safe(async (a) => {
    const customer_id = a.customer ? (await resolveCustomer(a.customer)).id : undefined;
    const { total, items } = await api.get(`/invoices${qs({ status: a.status, customer_id, search: a.search, sort: a.sort, limit: a.limit })}`);
    if (!items.length) return "No invoices match.";
    const sum = items.reduce((s: number, i: any) => s + Number(i.outstanding_paise), 0);
    return [`${total} invoice(s); showing ${items.length}, outstanding ${inr(sum)}:`, ...items.map(invoiceLine)].join("\n");
  }));

  server.registerTool("get_invoice", {
    title: "Invoice details",
    description: "Full details of one invoice: amounts, GST, payments received (with TDS), reminders sent, and statutory MSME interest if applicable.",
    inputSchema: { invoice: z.string().describe("Invoice number (e.g. KP/26-27/0092) or id") },
    annotations: READ,
  }, safe(async ({ invoice }) => {
    const i = await api.get(`/invoices/${await resolveInvoice(invoice)}`);
    return [
      invoiceLine(i),
      `Issued ${date(i.issue_date)}; taxable ${inr(i.taxable_paise)}; GST ${inr(Number(i.cgst_paise) + Number(i.sgst_paise) + Number(i.igst_paise))}; received ${inr(i.amount_paid_paise)} (TDS ${inr(i.tds_paise)}); status ${i.payment_status}.`,
      ...(i.dispute_reason ? [`Disputed: ${i.dispute_reason}`] : []),
      ...(i.snoozed_until ? [`Reminders snoozed until ${date(i.snoozed_until)}`] : []),
      "Payments:",
      ...(i.payments?.length ? i.payments.map((p: any) => `• ${date(p.payments?.received_on)} ${inr(p.amount_paise)}${Number(p.tds_paise) ? ` + TDS ${inr(p.tds_paise)}` : ""} via ${p.payments?.method ?? "?"} ${p.payments?.reference ?? ""}`) : ["• none"]),
      `Reminders: ${i.reminders?.length ? i.reminders.map((r: any) => `${r.tone}/${r.channel} ${r.status}${r.sent_at ? " " + date(r.sent_at.slice(0, 10)) : ""}`).join("; ") : "none"}`,
      `MSME interest: ${i.msme_interest?.explanation ?? "n/a"}`,
    ].join("\n");
  }));

  server.registerTool("msme_interest", {
    title: "MSME late-payment interest",
    description: "Interest a buyer owes under Section 16 of the MSMED Act (compound monthly at 3x the RBI bank rate after the appointed day) on an overdue invoice, as of today or a given date.",
    inputSchema: { invoice: z.string(), as_of: z.string().optional().describe("YYYY-MM-DD; default today") },
    annotations: READ,
  }, safe(async ({ invoice, as_of }) => {
    const r = await api.get(`/invoices/${await resolveInvoice(invoice)}/interest${qs({ as_of })}`);
    return r.eligible
      ? `${inr(r.interestPaise)} interest: ${r.daysLate} days past the appointed day (${date(r.appointedDay)}) at ${r.annualRatePercent}% a year.\n${r.explanation}`
      : `Not eligible: ${r.ineligibleReason ?? r.explanation}`;
  }));

  server.registerTool("update_invoice", {
    title: "Snooze, dispute, write off or reopen an invoice",
    description: "Change an invoice's state. Disputing or writing off cancels its pending reminders; snoozing pauses reminders until a date.",
    inputSchema: {
      invoice: z.string(),
      action: z.enum(["snooze", "dispute", "write_off", "reopen"]),
      until: z.string().optional().describe("For snooze: YYYY-MM-DD"),
      reason: z.string().optional().describe("For dispute: what the customer disputes"),
    },
    annotations: WRITE,
  }, safe(async (a) => {
    const id = await resolveInvoice(a.invoice);
    const body = a.action === "snooze" ? { action: "snooze", until: a.until } : a.action === "dispute" ? { action: "dispute", reason: a.reason } : { action: a.action };
    const r = await api.patch(`/invoices/${id}`, body);
    return `${r.invoice_number} is now ${r.state}${r.snoozed_until ? `, reminders snoozed until ${date(r.snoozed_until)}` : ""}.`;
  }));

  // ── customers ────────────────────────────────────────────────────────────────────────────
  server.registerTool("list_customers", {
    title: "List customers",
    description: "Customers with what they owe and a payment-behaviour grade (A pays on time … E high risk).",
    inputSchema: {
      sort: z.enum(["overdue", "outstanding", "late", "name"]).default("overdue"),
      has_overdue: z.boolean().default(false),
      search: z.string().optional(),
      limit: z.number().int().min(1).max(100).default(25),
    },
    annotations: READ,
  }, safe(async (a) => {
    const { total, items } = await api.get(`/customers${qs({ sort: a.sort, has_overdue: a.has_overdue || undefined, search: a.search, limit: a.limit })}`);
    if (!items.length) return "No customers match.";
    return [`${total} customer(s):`, ...items.map((c: any) =>
      `• ${c.name} | owes ${inr(c.outstanding_paise)} (overdue ${inr(c.overdue_paise)}) | grade ${c.behaviour.grade}: ${c.behaviour.label}, avg ${c.behaviour.avgDaysLate} days late | id ${c.id}`)].join("\n");
  }));

  server.registerTool("get_customer", {
    title: "Customer details",
    description: "One customer's contacts, payment behaviour, open invoices and recent payments.",
    inputSchema: { customer: z.string().describe("Customer name or id") },
    annotations: READ,
  }, safe(async ({ customer }) => {
    const c = await api.get(`/customers/${(await resolveCustomer(customer)).id}`);
    const open = (c.invoices ?? []).filter((i: any) => i.state === "open" && Number(i.outstanding_paise) > 0);
    return [
      `${c.name}${c.city ? `, ${c.city}` : ""}${c.gstin ? ` | GSTIN ${c.gstin}` : ""}`,
      `Contact: ${[c.contact_name, c.email, c.whatsapp ?? c.phone].filter(Boolean).join(" · ") || "none on file"}${c.reminders_paused ? " | reminders paused" : ""}`,
      `Owes ${inr(c.outstanding_paise)} (overdue ${inr(c.overdue_paise)}). Grade ${c.behaviour.grade}: ${c.behaviour.label}; ${c.behaviour.invoicesPaid} paid invoices, avg ${c.behaviour.avgDaysLate} days late, ${Math.round(c.behaviour.onTimeRate * 100)}% on time.`,
      "Open invoices:", ...(open.length ? open.map((i: any) => invoiceLine({ ...i, customer_name: c.name })) : ["• none"]),
      "Recent payments:", ...((c.payments ?? []).slice(0, 5).map((p: any) => `• ${date(p.received_on)} ${inr(p.amount_paise)} via ${p.method}`)),
    ].join("\n");
  }));

  server.registerTool("customer_statement", {
    title: "Account statement",
    description: "A ready-to-send statement of everything a customer owes (text, plus a WhatsApp link outside demo mode). Does not send anything.",
    inputSchema: { customer: z.string() },
    annotations: READ,
  }, safe(async ({ customer }) => {
    const s = await api.get(`/customers/${(await resolveCustomer(customer)).id}/statement`);
    return `Subject: ${s.subject}\n\n${s.text}${s.whatsapp_link ? `\n\nWhatsApp: ${s.whatsapp_link}` : ""}`;
  }));

  // ── reminders ────────────────────────────────────────────────────────────────────────────
  server.registerTool("list_reminder_drafts", {
    title: "Reminder drafts awaiting approval",
    description: "Drafted reminders (email and WhatsApp) waiting for the user's approval, with full text.",
    inputSchema: { limit: z.number().int().min(1).max(100).default(20) },
    annotations: READ,
  }, safe(async ({ limit }) => {
    const { total, items } = await api.get(`/reminders${qs({ status: "draft", limit })}`);
    if (!items.length) return "No drafts waiting. Use queue_due_reminders to draft today's reminders.";
    return [`${total} draft(s) awaiting approval; showing ${items.length}.`, ...items.map(reminderBlock)].join("\n\n");
  }));

  server.registerTool("queue_due_reminders", {
    title: "Draft today's reminders",
    description: "Run the reminder schedule now (it also runs daily at 9 AM IST): drafts reminders for invoices that reached a reminder step. Nothing is sent.",
    annotations: WRITE,
  }, safe(async () => {
    const { queued } = await api.post("/reminders/queue");
    return `${queued} new draft(s) created. Review them with list_reminder_drafts.`;
  }));

  server.registerTool("remind_now", {
    title: "Draft a reminder for one invoice",
    description: "Draft a reminder for an invoice outside the schedule. Tone defaults to how overdue it is. Nothing is sent until send_reminders.",
    inputSchema: {
      invoice: z.string(),
      channel: z.enum(["email", "whatsapp"]).default("email"),
      tone: z.enum(["friendly", "firm", "final"]).optional(),
    },
    annotations: WRITE,
  }, safe(async (a) => {
    const r = await api.post(`/invoices/${await resolveInvoice(a.invoice)}/remind`, { channel: a.channel, tone: a.tone });
    const full = (await api.get(`/reminders${qs({ status: "draft", invoice_id: r.invoice_id, limit: 50 })}`)).items.find((x: any) => x.id === r.id) ?? r;
    return `Draft created (not sent):\n\n${reminderBlock(full)}`;
  }));

  server.registerTool("rewrite_reminder", {
    title: "Rewrite a reminder draft",
    description: "Change a draft's tone or language (en/hi) or follow an instruction like 'mention the PO number'. Uses AI when the server has it, otherwise the built-in templates.",
    inputSchema: {
      reminder_id: z.string(),
      tone: z.enum(["friendly", "firm", "final"]).optional(),
      language: z.enum(["en", "hi"]).optional(),
      instructions: z.string().max(300).optional(),
    },
    annotations: WRITE,
  }, safe(async ({ reminder_id, ...body }) => reminderBlock(await api.post(`/reminders/${reminder_id}/regenerate`, body))));

  server.registerTool("skip_reminder", {
    title: "Skip a reminder draft",
    description: "Discard a draft without sending it.",
    inputSchema: { reminder_id: z.string() },
    annotations: WRITE,
  }, safe(async ({ reminder_id }) => { await api.post(`/reminders/${reminder_id}/skip`); return "Skipped."; }));

  server.registerTool("send_reminders", {
    title: "Approve and send reminders",
    description: "Approve and send the listed reminder drafts. Email is sent immediately; WhatsApp returns a click-to-chat link the user opens to send. Only call after the user has seen the drafts and said yes. In demo mode nothing leaves the app.",
    inputSchema: { reminder_ids: z.array(z.string()).min(1).max(50) },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, safe(async ({ reminder_ids }) => {
    const r = await api.post("/reminders/approve-all", { ids: reminder_ids });
    const lines = r.results.map((x: any) =>
      `• ${x.id}: ${x.status}${x.demo ? " (demo, nothing sent)" : ""}${x.whatsapp_link ? ` → open to send: ${x.whatsapp_link}` : ""}${x.error ? ` (${x.error})` : ""}`);
    const missing = reminder_ids.length - r.processed;
    return [`Sent ${r.sent}, failed ${r.failed}.${missing > 0 ? ` ${missing} id(s) were not drafts (already sent, skipped or unknown).` : ""}`, ...lines].join("\n");
  }));

  // ── payments & bank ─────────────────────────────────────────────────────────────────────
  server.registerTool("record_payment", {
    title: "Record a payment",
    description: "Record money received from a customer. Give allocations to say which invoices it pays (with any TDS deducted); without them it is applied to the oldest open invoices first. Paid invoices stop getting reminders.",
    inputSchema: {
      customer: z.string().describe("Customer name or id"),
      amount_rupees: z.number().positive().describe("Cash actually received, in rupees"),
      received_on: z.string().optional().describe("YYYY-MM-DD; default today"),
      method: z.enum(["upi", "neft", "rtgs", "imps", "cheque", "cash", "other"]).default("other"),
      reference: z.string().optional().describe("UTR / cheque number"),
      allocations: z.array(z.object({
        invoice: z.string().describe("Invoice number or id"),
        amount_rupees: z.number().min(0),
        tds_rupees: z.number().min(0).default(0),
      })).optional(),
    },
    annotations: WRITE,
  }, safe(async (a) => {
    const customer = await resolveCustomer(a.customer);
    const amount = rupeesToPaise(a.amount_rupees);
    let allocations: { invoice_id: string; amount_paise: number; tds_paise: number }[];
    if (a.allocations?.length) {
      allocations = await Promise.all(a.allocations.map(async (x) => ({
        invoice_id: await resolveInvoice(x.invoice), amount_paise: rupeesToPaise(x.amount_rupees), tds_paise: rupeesToPaise(x.tds_rupees),
      })));
    } else {
      const { items } = await api.get(`/invoices${qs({ status: "open", customer_id: customer.id, sort: "due_date", order: "asc", limit: 100 })}`);
      let left = amount;
      allocations = [];
      for (const i of items) {
        if (left <= 0) break;
        const take = Math.min(left, Number(i.outstanding_paise));
        allocations.push({ invoice_id: i.id, amount_paise: take, tds_paise: 0 });
        left -= take;
      }
      if (!allocations.length) throw new PaidUpError(400, `${customer.name} has no open invoices to apply this payment to.`);
      if (left > 0) throw new PaidUpError(400, `${inr(amount)} is more than ${customer.name}'s open invoices (${inr(amount - left)}). Say which invoices it covers, or record only the matching amount.`);
    }
    const p = await api.post("/payments", {
      customer_id: customer.id, amount_paise: amount, received_on: a.received_on, method: a.method, reference: a.reference, allocations,
    });
    return `Recorded ${inr(p.amount_paise)} from ${customer.name} on ${date(p.received_on)} (payment ${p.id}), applied to ${p.payment_allocations.length} invoice(s).`;
  }));

  server.registerTool("list_unmatched_bank_credits", {
    title: "Unmatched bank credits",
    description: "Money that arrived in the bank but is not yet linked to invoices, with suggested matches (handles TDS deductions, part payments and several invoices paid together).",
    inputSchema: { limit: z.number().int().min(1).max(100).default(20) },
    annotations: READ,
  }, safe(async ({ limit }) => {
    const { total, items } = await api.get(`/bank/transactions${qs({ status: "pending", limit })}`);
    if (!items.length) return "No unmatched bank credits.";
    return [`${total} unmatched credit(s):`, ...items.map((t: any) => {
      const s = (t.suggestions ?? []).slice(0, 2).map((x: any, n: number) =>
        `    [${n}] ${x.confidence}: ${x.customerName}, ${x.allocations.map((al: any) => `${al.invoiceNumber} ${inr(al.amountPaise)}${al.tdsPaise ? ` + TDS ${inr(al.tdsPaise)}` : ""}`).join(", ")} (${x.reasons.join("; ")})`);
      return [`• ${date(t.txn_date)} ${inr(t.amount_paise)} "${t.narration}" | id ${t.id}`, ...(s.length ? s : ["    no suggestion"])].join("\n");
    })].join("\n");
  }));

  server.registerTool("confirm_bank_match", {
    title: "Confirm a bank match",
    description: "Accept a suggested match for a bank credit: records the payment against those invoices and marks the credit matched.",
    inputSchema: { transaction_id: z.string(), suggestion: z.number().int().min(0).default(0).describe("Index from list_unmatched_bank_credits") },
    annotations: WRITE,
  }, safe(async ({ transaction_id, suggestion }) => {
    const r = await api.post(`/bank/transactions/${transaction_id}/confirm`, { suggestion });
    return `Matched. Payment ${r.payment_id} recorded.`;
  }));

  server.registerTool("cash_forecast", {
    title: "Cash-in forecast",
    description: "When open invoices are likely to be paid, week by week, based on each customer's past delays. Invoices 90+ days late are counted as at risk.",
    inputSchema: { days: z.number().int().min(7).max(180).default(30) },
    annotations: READ,
  }, safe(async ({ days }) => {
    const f = await api.get(`/reports/forecast${qs({ days })}`);
    return [
      `Next ${f.horizonDays} days: expect ${inr(f.expectedPaise)}; at risk ${inr(f.atRiskPaise)}.`,
      ...f.weeks.map((w: any) => `• week of ${date(w.weekStart)}: ${inr(w.expectedPaise)} (${w.invoiceIds.length} invoice(s))`),
    ].join("\n");
  }));

  return server;
}
