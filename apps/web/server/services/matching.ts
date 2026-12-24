import { suggestMatches, type OpenInvoice } from "@paidup/core";
import type { Ctx } from "../context";
import { dbError } from "../errors";

/** Open invoices of the org, in the shape the matcher needs. */
export async function loadOpenInvoices(ctx: Ctx): Promise<OpenInvoice[]> {
  const { data, error } = await ctx.db
    .from("invoice_overview")
    .select("id, invoice_number, customer_id, customer_name, issue_date, due_date, total_paise, taxable_paise, outstanding_paise")
    .eq("org_id", ctx.orgId)
    .eq("state", "open")
    .gt("outstanding_paise", 0);
  dbError(error);
  return (data ?? []).map((r) => ({
    id: r.id, invoiceNumber: r.invoice_number, customerId: r.customer_id, customerName: r.customer_name,
    issueDate: r.issue_date, dueDate: r.due_date, totalPaise: Number(r.total_paise),
    taxablePaise: Number(r.taxable_paise) || Math.round(Number(r.total_paise) / 1.18), outstandingPaise: Number(r.outstanding_paise),
  }));
}

/** Recompute suggestions for every unmatched bank credit of the org. Returns how many have a suggestion. */
export async function refreshSuggestions(ctx: Ctx, onlyIds?: string[]): Promise<number> {
  let q = ctx.db.from("bank_transactions").select("id, txn_date, narration, reference, amount_paise")
    .eq("org_id", ctx.orgId).in("status", ["unmatched", "suggested"]);
  if (onlyIds?.length) q = q.in("id", onlyIds);
  const { data: txns, error } = await q;
  dbError(error);
  if (!txns?.length) return 0;

  const open = await loadOpenInvoices(ctx);
  let withSuggestions = 0;
  for (const t of txns) {
    const suggestions = suggestMatches(
      { date: t.txn_date, amountPaise: Number(t.amount_paise), narration: t.narration, reference: t.reference }, open);
    if (suggestions.length) withSuggestions++;
    const { error: e } = await ctx.db.from("bank_transactions")
      .update({ suggestions, status: suggestions.length ? "suggested" : "unmatched" })
      .eq("id", t.id).eq("org_id", ctx.orgId);
    dbError(e);
  }
  return withSuggestions;
}

/** Guess the payment method from a bank narration. */
export function methodFromNarration(n: string): "upi" | "neft" | "rtgs" | "imps" | "cheque" | "other" {
  const s = n.toUpperCase();
  if (s.includes("UPI")) return "upi";
  if (s.includes("RTGS")) return "rtgs";
  if (s.includes("IMPS")) return "imps";
  if (s.includes("NEFT")) return "neft";
  if (/CHQ|CHEQUE|CLG/.test(s)) return "cheque";
  return "other";
}
