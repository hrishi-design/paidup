import { parseBankStatement, type BankFormat, type MatchSuggestion } from "@paidup/core";
import { Hono } from "hono";
import { z } from "zod";
import { requireOrg, type Env } from "../context";
import { badRequest, dbError, must, parse } from "../errors";
import { methodFromNarration, refreshSuggestions } from "../services/matching";
import { ctxOf, jsonBody, page, readUpload } from "../util";
import { Allocation } from "./payments";

export const bank = new Hono<Env>();
bank.use("/bank/*", requireOrg);

// ── Upload a bank statement CSV: credits are stored (duplicates skipped) and matched to open invoices
bank.post("/bank/statements", async (c) => {
  const ctx = ctxOf(c);
  const up = await readUpload(c);
  const force = (c.req.query("bank") ?? up.fields.bank) as BankFormat | undefined;
  if (force && !["hdfc", "icici", "sbi", "generic"].includes(force)) throw badRequest("bank must be hdfc, icici, sbi or generic");
  let parsed;
  try { parsed = parseBankStatement(up.text(), force); } catch (e) { throw badRequest((e as Error).message); }
  const credits = parsed.transactions.filter((t) => t.creditPaise > 0);
  if (!credits.length) throw badRequest("No credits (money received) found in this statement", { errors: parsed.errors });

  const dates = credits.map((t) => t.date).sort();
  const filePath = `${ctx.orgId}/statements/${crypto.randomUUID()}.csv`;
  await ctx.db.storage.from("documents").upload(filePath, up.bytes, { contentType: "text/csv" });
  const statement = must(await ctx.db.from("bank_statements").insert({
    org_id: ctx.orgId, bank: parsed.bank, file_name: up.name, file_path: filePath,
    period_start: dates[0], period_end: dates[dates.length - 1], transaction_count: credits.length,
  }).select().single());

  const inserted: string[] = [];
  let duplicates = 0;
  for (const t of credits) {
    const { data, error } = await ctx.db.from("bank_transactions").insert({
      org_id: ctx.orgId, statement_id: statement.id, txn_date: t.date, narration: t.narration, reference: t.reference,
      amount_paise: t.creditPaise, balance_paise: t.balancePaise,
    }).select("id").single();
    if (error?.code === "23505") { duplicates++; continue; }
    dbError(error);
    inserted.push(data!.id);
  }
  const suggested = await refreshSuggestions(ctx, inserted);
  return c.json({
    statement_id: statement.id, bank: parsed.bank, credits_found: credits.length, added: inserted.length,
    duplicates_skipped: duplicates, with_suggestions: suggested, debits_ignored: parsed.transactions.length - credits.length,
    errors: parsed.errors,
  }, 201);
});

bank.get("/bank/transactions", async (c) => {
  const ctx = ctxOf(c);
  const { from, to } = page(c, 100);
  const status = c.req.query("status") ?? "pending";
  let q = ctx.db.from("bank_transactions").select("*, payments!bank_transactions_payment_id_fkey(id, received_on, payment_allocations(invoice_id, amount_paise, tds_paise))", { count: "exact" })
    .eq("org_id", ctx.orgId);
  if (status === "pending") q = q.in("status", ["unmatched", "suggested"]);
  else if (status !== "all") q = q.eq("status", status);
  let { data, error, count } = await q.order("txn_date", { ascending: false }).range(from, to);
  dbError(error);
  // Credits that never went through matching (suggestions null): compute once, then re-read.
  const fresh = (data ?? []).filter((t) => t.suggestions === null && t.status === "unmatched").map((t) => t.id);
  if (fresh.length) {
    await refreshSuggestions(ctx, fresh);
    ({ data, error, count } = await q);
    dbError(error);
  }
  return c.json({ total: count, items: data });
});

// ── Recompute suggestions (e.g. after adding invoices)
bank.post("/bank/rematch", async (c) => c.json({ with_suggestions: await refreshSuggestions(ctxOf(c)) }));

// ── Confirm a match: pick a suggestion by index, or give your own allocations
bank.post("/bank/transactions/:id/confirm", async (c) => {
  const ctx = ctxOf(c);
  const body = parse(z.union([
    z.object({ suggestion: z.number().int().min(0) }),
    z.object({ customer_id: z.uuid(), allocations: z.array(Allocation).min(1) }),
  ]), await jsonBody(c));
  const txn = must(await ctx.db.from("bank_transactions").select("*").eq("org_id", ctx.orgId).eq("id", c.req.param("id")).maybeSingle(), "Bank transaction");
  if (txn.status === "matched" || txn.status === "ignored") throw badRequest(`This transaction is already ${txn.status}`);

  let customerId: string;
  let allocations: z.infer<typeof Allocation>[];
  if ("suggestion" in body) {
    const s = ((txn.suggestions ?? []) as MatchSuggestion[])[body.suggestion];
    if (!s) throw badRequest("No suggestion at that index. Call POST /bank/rematch to refresh suggestions.");
    customerId = s.customerId;
    allocations = s.allocations.map((a) => ({ invoice_id: a.invoiceId, amount_paise: a.amountPaise, tds_paise: a.tdsPaise }));
  } else {
    customerId = body.customer_id;
    allocations = body.allocations;
  }
  const { data: paymentId, error } = await ctx.db.rpc("record_payment", {
    p_org: ctx.orgId, p_customer: customerId, p_received_on: txn.txn_date, p_amount_paise: Number(txn.amount_paise),
    p_allocations: allocations, p_method: methodFromNarration(txn.narration), p_reference: txn.reference,
    p_bank_transaction: txn.id, p_notes: `Matched from bank: ${txn.narration}`.slice(0, 1000),
  });
  dbError(error);
  // Other credits may have pointed at the same invoices: refresh what's still pending.
  await refreshSuggestions(ctx);
  return c.json({ payment_id: paymentId, status: "matched" });
});

bank.post("/bank/transactions/:id/ignore", async (c) => {
  const ctx = ctxOf(c);
  return c.json(must(await ctx.db.from("bank_transactions").update({ status: "ignored" })
    .eq("org_id", ctx.orgId).eq("id", c.req.param("id")).in("status", ["unmatched", "suggested"]).select().maybeSingle(), "Pending bank transaction"));
});

bank.post("/bank/transactions/:id/unignore", async (c) => {
  const ctx = ctxOf(c);
  must(await ctx.db.from("bank_transactions").update({ status: "unmatched" })
    .eq("org_id", ctx.orgId).eq("id", c.req.param("id")).eq("status", "ignored").select("id").maybeSingle(), "Ignored bank transaction");
  await refreshSuggestions(ctx, [c.req.param("id")]);
  return c.json({ status: "unmatched" });
});
