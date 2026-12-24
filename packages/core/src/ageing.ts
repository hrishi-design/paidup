import { daysBetween, type ISODate } from "./dates.js";
import type { Paise } from "./money.js";

export type AgeingBucket = "current" | "1-30" | "31-60" | "61-90" | "90+";
export const AGEING_BUCKETS: AgeingBucket[] = ["current", "1-30", "31-60", "61-90", "90+"];

export function daysOverdue(dueDate: ISODate, asOf: ISODate): number {
  return Math.max(0, daysBetween(dueDate, asOf));
}

export function ageingBucket(dueDate: ISODate, asOf: ISODate): AgeingBucket {
  const d = daysBetween(dueDate, asOf);
  if (d <= 0) return "current";
  if (d <= 30) return "1-30";
  if (d <= 60) return "31-60";
  if (d <= 90) return "61-90";
  return "90+";
}

export interface AgeingInput {
  dueDate: ISODate;
  outstandingPaise: Paise;
}

export type AgeingSummary = Record<AgeingBucket, { count: number; amountPaise: Paise }> & {
  totalOutstandingPaise: Paise;
  totalOverduePaise: Paise;
};

export function ageingSummary(invoices: AgeingInput[], asOf: ISODate): AgeingSummary {
  const summary = Object.fromEntries(
    AGEING_BUCKETS.map((b) => [b, { count: 0, amountPaise: 0 }]),
  ) as unknown as AgeingSummary;
  summary.totalOutstandingPaise = 0;
  summary.totalOverduePaise = 0;
  for (const inv of invoices) {
    if (inv.outstandingPaise <= 0) continue;
    const b = ageingBucket(inv.dueDate, asOf);
    summary[b].count++;
    summary[b].amountPaise += inv.outstandingPaise;
    summary.totalOutstandingPaise += inv.outstandingPaise;
    if (b !== "current") summary.totalOverduePaise += inv.outstandingPaise;
  }
  return summary;
}

/**
 * Days Sales Outstanding: how many days of sales are sitting unpaid.
 * DSO = outstanding receivables / credit sales in the period x days in the period.
 */
export function dso(outstandingPaise: Paise, creditSalesPaise: Paise, periodDays: number): number {
  if (creditSalesPaise <= 0) return 0;
  return Math.round((outstandingPaise / creditSalesPaise) * periodDays);
}
