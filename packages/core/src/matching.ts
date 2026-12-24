import { percentOf, type Paise } from "./money.js";

/**
 * Match a bank credit to open invoices.
 *
 * Indian bank narrations are messy ("UPI/CR/412345678901/SHREE GANESH TRA/HDFC/..."),
 * names get truncated, customers deduct TDS before paying, and one transfer often
 * covers several invoices. The matcher scores candidates on three signals:
 *   amount (50%), customer name in the narration (35%), invoice number in the narration (15%)
 * and returns the best few suggestions for a human to confirm. It never
 * records a payment by itself.
 */

export interface OpenInvoice {
  id: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  issueDate: string;
  dueDate: string;
  totalPaise: Paise;
  /** Value before GST. TDS is usually deducted on this, not on the GST-inclusive total. */
  taxablePaise: Paise;
  outstandingPaise: Paise;
}

export interface BankCredit {
  date: string;
  amountPaise: Paise;
  narration: string;
  reference?: string | null;
}

export interface Allocation {
  invoiceId: string;
  invoiceNumber: string;
  /** Cash applied to this invoice. */
  amountPaise: Paise;
  /** TDS the customer deducted on this invoice (settles the invoice; claimed via Form 16A). */
  tdsPaise: Paise;
}

export type Confidence = "high" | "medium" | "low";

export interface MatchSuggestion {
  customerId: string;
  customerName: string;
  allocations: Allocation[];
  score: number;
  confidence: Confidence;
  reasons: string[];
}

/** Common TDS rates on B2B payments: 194C contractors (1%/2%), 194J professional fees (10%), 194Q goods (0.1%). */
export const TDS_RATES = [0.1, 1, 2, 10] as const;
const TOLERANCE: Paise = 100; // one rupee for rounding differences

const STOP_WORDS = new Set(["PVT", "PRIVATE", "LTD", "LIMITED", "LLP", "CO", "COMPANY", "AND", "THE", "MS", "OF", "INDIA", "M"]);
const GENERIC_WORDS = new Set(["ENTERPRISES", "ENTERPRISE", "TRADERS", "TRADING", "INDUSTRIES", "SOLUTIONS", "SERVICES",
  "CORPORATION", "AGENCIES", "AGENCY", "INTERNATIONAL", "GLOBAL", "GROUP", "SONS", "BROTHERS", "BROS", "TECHNOLOGIES", "TECH", "FOODS", "RETAIL", "STORES"]);
const NARRATION_NOISE = new Set(["UPI", "CR", "DR", "NEFT", "RTGS", "IMPS", "TRF", "TRANSFER", "FROM", "BY", "TO", "PAYMENT",
  "INB", "MOB", "REF", "CLG", "CHQ", "DEP", "HDFC", "ICIC", "ICICI", "SBIN", "SBI", "UTIB", "AXIS", "KKBK", "YESB", "PUNB", "BARB", "IDFB", "INDB"]);

function tokens(s: string): string[] {
  return s.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
}

/** How well a customer's name appears in a narration, 0..1. Handles truncation ("SHREE GANESH TRA"). */
export function nameScore(narration: string, customerName: string): number {
  const narr = tokens(narration).filter((t) => t.length >= 3 && !/^\d+$/.test(t) && !NARRATION_NOISE.has(t));
  const nameToks = tokens(customerName).filter((t) => !STOP_WORDS.has(t) && t.length >= 2);
  if (nameToks.length === 0 || narr.length === 0) return 0;

  let total = 0, matched = 0, distinctiveHit = false;
  for (const t of nameToks) {
    const w = GENERIC_WORDS.has(t) ? 0.5 : 1;
    total += w;
    const hit = narr.some((n) => n === t || (n.length >= 3 && t.startsWith(n)) || (t.length >= 4 && n.startsWith(t)));
    if (hit) { matched += w; if (w === 1) distinctiveHit = true; }
  }
  const score = matched / total;
  return distinctiveHit ? score : score * 0.5;
}

function compact(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Invoice numbers that appear in the narration/reference, e.g. "INV-1023" matches "INV1023". */
function invoiceNumberHits(credit: BankCredit, invoices: OpenInvoice[]): Set<string> {
  const hay = compact(`${credit.narration} ${credit.reference ?? ""}`);
  const hits = new Set<string>();
  for (const inv of invoices) {
    const n = compact(inv.invoiceNumber);
    if (n.length >= 4 && hay.includes(n)) hits.add(inv.id);
  }
  return hits;
}

interface AmountFit { allocations: Allocation[]; amountScore: number; reason: string }

function near(a: Paise, b: Paise): boolean {
  return Math.abs(a - b) <= TOLERANCE;
}

function tdsOn(inv: OpenInvoice, rate: number): Paise {
  // TDS is only deducted once; if part of the invoice is already paid we still compute on taxable value.
  return percentOf(inv.taxablePaise, rate);
}

function fullAllocation(inv: OpenInvoice, tds: Paise): Allocation {
  return { invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, amountPaise: inv.outstandingPaise - tds, tdsPaise: tds };
}

function combinations<T>(items: T[], k: number): T[][] {
  const out: T[][] = [];
  const rec = (start: number, acc: T[]) => {
    if (acc.length === k) { out.push([...acc]); return; }
    for (let i = start; i < items.length; i++) { acc.push(items[i]!); rec(i + 1, acc); acc.pop(); }
  };
  rec(0, []);
  return out;
}

/** Every way this credit could settle one customer's invoices, best first. */
function amountFits(amount: Paise, invoices: OpenInvoice[]): AmountFit[] {
  const fits: AmountFit[] = [];
  const open = invoices.filter((i) => i.outstandingPaise > 0).sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  for (const inv of open) {
    if (near(amount, inv.outstandingPaise)) {
      fits.push({ allocations: [fullAllocation(inv, 0)], amountScore: 1, reason: `Amount equals what is due on ${inv.invoiceNumber}` });
    }
    for (const rate of TDS_RATES) {
      const tds = tdsOn(inv, rate);
      if (tds > 0 && tds < inv.outstandingPaise && near(amount, inv.outstandingPaise - tds)) {
        fits.push({ allocations: [fullAllocation(inv, tds)], amountScore: 0.92,
          reason: `Amount equals ${inv.invoiceNumber} minus ${rate}% TDS` });
      }
    }
  }

  // Several invoices paid together (limit the search to the 12 oldest to stay fast).
  const pool = open.slice(0, 12);
  for (const k of [2, 3]) {
    for (const combo of combinations(pool, k)) {
      const sum = combo.reduce((s, i) => s + i.outstandingPaise, 0);
      const nums = combo.map((i) => i.invoiceNumber).join(" + ");
      if (near(amount, sum)) {
        fits.push({ allocations: combo.map((i) => fullAllocation(i, 0)), amountScore: 0.85, reason: `Amount equals ${nums} together` });
      }
      for (const rate of TDS_RATES) {
        const tdsList = combo.map((i) => tdsOn(i, rate));
        const tdsSum = tdsList.reduce((s, t) => s + t, 0);
        if (tdsSum > 0 && near(amount, sum - tdsSum)) {
          fits.push({ allocations: combo.map((i, idx) => fullAllocation(i, tdsList[idx]!)), amountScore: 0.8,
            reason: `Amount equals ${nums} together, minus ${rate}% TDS` });
        }
      }
    }
  }

  // Part payment: apply to the oldest invoices first.
  if (fits.length === 0 && open.length > 0) {
    const totalDue = open.reduce((s, i) => s + i.outstandingPaise, 0);
    let left = Math.min(amount, totalDue);
    const allocations: Allocation[] = [];
    for (const inv of open) {
      if (left <= 0) break;
      const take = Math.min(left, inv.outstandingPaise);
      allocations.push({ invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, amountPaise: take, tdsPaise: 0 });
      left -= take;
    }
    if (amount < totalDue) {
      fits.push({ allocations, amountScore: 0.45, reason: "Looks like a part payment, applied to the oldest invoice first" });
    } else {
      fits.push({ allocations, amountScore: 0.3, reason: "Amount is more than everything this customer owes (possible advance or overpayment)" });
    }
  }
  return fits;
}

function confidence(score: number): Confidence {
  return score >= 0.8 ? "high" : score >= 0.55 ? "medium" : "low";
}

export function suggestMatches(credit: BankCredit, invoices: OpenInvoice[], limit = 3): MatchSuggestion[] {
  if (credit.amountPaise <= 0) return [];
  const byCustomer = new Map<string, OpenInvoice[]>();
  for (const inv of invoices) {
    if (inv.outstandingPaise <= 0) continue;
    const list = byCustomer.get(inv.customerId) ?? [];
    list.push(inv);
    byCustomer.set(inv.customerId, list);
  }
  const hits = invoiceNumberHits(credit, invoices);
  const text = `${credit.narration} ${credit.reference ?? ""}`;
  const suggestions: MatchSuggestion[] = [];

  for (const [customerId, list] of byCustomer) {
    const customerName = list[0]!.customerName;
    const ns = nameScore(text, customerName);
    const customerHit = list.some((i) => hits.has(i.id));
    // Without the name or an invoice number, only consider exact amount matches.
    const fits = amountFits(credit.amountPaise, list).filter((f) => ns > 0 || customerHit || f.amountScore >= 0.8);

    for (const fit of fits) {
      const allocHit = fit.allocations.some((a) => hits.has(a.invoiceId));
      let score = 0.5 * fit.amountScore + 0.35 * ns + (allocHit ? 0.15 : 0);
      if (allocHit && fit.amountScore >= 0.8) score = Math.min(1, score + 0.1);
      const reasons = [fit.reason];
      if (ns >= 0.99) reasons.push(`"${customerName}" appears in the bank narration`);
      else if (ns > 0) reasons.push(`Narration partly matches "${customerName}"`);
      if (allocHit) reasons.push("Invoice number appears in the narration");
      suggestions.push({ customerId, customerName, allocations: fit.allocations, score: Math.round(score * 100) / 100,
        confidence: confidence(score), reasons });
    }
  }

  suggestions.sort((a, b) => b.score - a.score || a.allocations.length - b.allocations.length);
  const seen = new Set<string>();
  return suggestions.filter((s) => {
    const key = s.allocations.map((a) => `${a.invoiceId}:${a.amountPaise}:${a.tdsPaise}`).join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, limit);
}
