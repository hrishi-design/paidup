import { addDays, daysBetween, type ISODate } from "./dates.js";
import type { Paise } from "./money.js";

/**
 * Cash forecast and customer payment behaviour, learned from each customer's
 * payment history.
 */

export interface PaidHistory {
  dueDate: ISODate;
  /** Date the invoice was fully settled. */
  paidDate: ISODate;
}

export interface CustomerBehaviour {
  invoicesPaid: number;
  /** Weighted average days paid after the due date (negative = early). */
  avgDaysLate: number;
  onTimeRate: number;
  /** 0-100, higher is better. */
  score: number;
  grade: "A" | "B" | "C" | "D" | "E";
  label: string;
}

/** Recent invoices count more: weights 1, 2, 3, ... from oldest to newest. */
export function customerBehaviour(history: PaidHistory[], currentMaxDaysOverdue = 0): CustomerBehaviour {
  const sorted = [...history].sort((a, b) => a.paidDate.localeCompare(b.paidDate));
  let wSum = 0, lateSum = 0, onTime = 0;
  sorted.forEach((h, i) => {
    const late = daysBetween(h.dueDate, h.paidDate);
    const w = i + 1;
    wSum += w;
    lateSum += late * w;
    if (late <= 0) onTime++;
  });
  return scoreCustomer({
    invoicesPaid: sorted.length,
    avgDaysLate: wSum ? Math.round(lateSum / wSum) : 0,
    onTimeRate: sorted.length ? onTime / sorted.length : 0,
    maxDaysOverdue: currentMaxDaysOverdue,
  });
}

/** Score from aggregate stats (as returned by the customer_overview view). */
export function scoreCustomer(s: { invoicesPaid: number; avgDaysLate: number | null; onTimeRate: number | null; maxDaysOverdue: number }): CustomerBehaviour {
  const avgDaysLate = s.avgDaysLate ?? 0;
  const onTimeRate = s.onTimeRate ?? 0;
  const isNew = s.invoicesPaid === 0 && s.maxDaysOverdue === 0;
  // Penalise lateness, reward on-time history, and weigh what is overdue right now.
  const worstLate = Math.max(avgDaysLate, s.maxDaysOverdue);
  let score = isNew ? 70 : 100 - Math.min(60, Math.max(0, worstLate) * 1.2) - (s.invoicesPaid ? (1 - onTimeRate) * 25 : 10);
  if (s.maxDaysOverdue > 90) score = Math.min(score, 15);
  score = Math.max(0, Math.min(100, Math.round(score)));

  const grade = score >= 85 ? "A" : score >= 70 ? "B" : score >= 50 ? "C" : score >= 30 ? "D" : "E";
  const label = isNew ? "New customer"
    : { A: "Pays on time", B: "Usually a little late", C: "Often late", D: "Chronic late payer", E: "High risk" }[grade];
  return { invoicesPaid: s.invoicesPaid, avgDaysLate, onTimeRate: Math.round(onTimeRate * 100) / 100, score, grade, label };
}

export interface ForecastInvoice {
  id: string;
  customerId: string;
  dueDate: ISODate;
  outstandingPaise: Paise;
}

export interface ForecastResult {
  horizonDays: number;
  expectedPaise: Paise;
  /** Invoices unlikely to be paid in the horizon (90+ days late or chronic customer). */
  atRiskPaise: Paise;
  weeks: { weekStart: ISODate; expectedPaise: Paise; invoiceIds: string[] }[];
  perInvoice: { id: string; expectedDate: ISODate | null }[];
}

/**
 * Expected payment date = due date + the customer's usual delay, never earlier
 * than tomorrow. Invoices more than 90 days overdue are treated as at risk
 * rather than expected.
 */
export function cashForecast(
  invoices: ForecastInvoice[],
  avgDelayByCustomer: Record<string, number>,
  asOf: ISODate,
  horizonDays = 30,
): ForecastResult {
  const weeksCount = Math.ceil(horizonDays / 7);
  const weeks = Array.from({ length: weeksCount }, (_, i) => ({
    weekStart: addDays(asOf, i * 7 + 1), expectedPaise: 0, invoiceIds: [] as string[],
  }));
  let expectedPaise = 0, atRiskPaise = 0;
  const perInvoice: ForecastResult["perInvoice"] = [];

  for (const inv of invoices) {
    if (inv.outstandingPaise <= 0) continue;
    const overdue = daysBetween(inv.dueDate, asOf);
    if (overdue > 90) { atRiskPaise += inv.outstandingPaise; perInvoice.push({ id: inv.id, expectedDate: null }); continue; }
    const delay = Math.max(0, avgDelayByCustomer[inv.customerId] ?? 0);
    let expected = addDays(inv.dueDate, delay);
    if (daysBetween(asOf, expected) < 1) {
      // Already past the usual date: assume it comes within the next week or two, slower for slow payers.
      expected = addDays(asOf, delay > 30 ? 14 : 7);
    }
    perInvoice.push({ id: inv.id, expectedDate: expected });
    const offset = daysBetween(asOf, expected);
    if (offset >= 1 && offset <= horizonDays) {
      const w = weeks[Math.min(weeksCount - 1, Math.floor((offset - 1) / 7))]!;
      w.expectedPaise += inv.outstandingPaise;
      w.invoiceIds.push(inv.id);
      expectedPaise += inv.outstandingPaise;
    }
  }
  return { horizonDays, expectedPaise, atRiskPaise, weeks, perInvoice };
}
