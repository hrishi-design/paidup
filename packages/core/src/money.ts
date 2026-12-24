/**
 * Money is always stored and computed as integer paise (1 rupee = 100 paise)
 * so that GST splits, TDS and part payments never pick up floating-point errors.
 */

export type Paise = number;

/** "1,18,000.50" | "₹ 1,18,000" | 118000.5 -> 11800050 */
export function toPaise(rupees: number | string): Paise {
  if (typeof rupees === "number") {
    if (!Number.isFinite(rupees)) throw new Error(`Invalid amount: ${rupees}`);
    return Math.round(rupees * 100);
  }
  const cleaned = rupees.replace(/[₹,\s]/g, "").replace(/^Rs\.?/i, "").replace(/^INR/i, "");
  if (cleaned === "" || cleaned === "-") throw new Error(`Invalid amount: "${rupees}"`);
  const n = Number(cleaned);
  if (!Number.isFinite(n)) throw new Error(`Invalid amount: "${rupees}"`);
  return Math.round(n * 100);
}

export function toRupees(paise: Paise): number {
  return paise / 100;
}

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const inr2 = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 11800000 -> "₹1,18,000" (Indian digit grouping). */
export function formatINR(paise: Paise, opts: { paise?: boolean } = {}): string {
  return (opts.paise ? inr2 : inr).format(paise / 100);
}

/** Compact Indian format: ₹8.1 Cr, ₹3.8 L, ₹45.5K, ₹950. */
export function formatINRCompact(paise: Paise): string {
  const r = paise / 100;
  const sign = r < 0 ? "-" : "";
  const a = Math.abs(r);
  const trim = (n: number) => (Math.round(n * 10) / 10).toString();
  if (a >= 1e7) return `${sign}₹${trim(a / 1e7)} Cr`;
  if (a >= 1e5) return `${sign}₹${trim(a / 1e5)} L`;
  if (a >= 1e3) return `${sign}₹${trim(a / 1e3)}K`;
  return `${sign}₹${Math.round(a)}`;
}

/** Percentage of an amount, rounded to the nearest paisa. */
export function percentOf(paise: Paise, percent: number): Paise {
  return Math.round((paise * percent) / 100);
}
