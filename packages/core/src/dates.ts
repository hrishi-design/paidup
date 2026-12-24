/**
 * Date helpers. PaidUp stores calendar dates as ISO strings (YYYY-MM-DD)
 * and does all date maths in UTC so results never shift with the server timezone.
 */

export type ISODate = string;

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function toUtc(d: ISODate): number {
  const [y, m, day] = d.split("-").map(Number);
  if (!y || !m || !day) throw new Error(`Invalid ISO date: ${d}`);
  return Date.UTC(y, m - 1, day);
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function isoFromUtc(ms: number): ISODate {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: ISODate, to: ISODate): number {
  return Math.round((toUtc(to) - toUtc(from)) / 86_400_000);
}

export function addDays(d: ISODate, days: number): ISODate {
  return isoFromUtc(toUtc(d) + days * 86_400_000);
}

export function todayIST(now: Date = new Date()): ISODate {
  // IST is UTC+05:30 with no daylight saving.
  return isoFromUtc(now.getTime() + 330 * 60_000);
}

export function isValidISODate(d: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const [y, m, day] = d.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, day));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === day;
}

/**
 * Parse the date formats Indian accounting tools and banks export:
 * 2026-12-24, 24/12/2026, 24-12-2026, 24/12/26, 24-Dec-2026, 24 Dec 2026.
 * Day-first is assumed for slash/dash formats, as is standard in India.
 */
export function parseIndianDate(input: string): ISODate | null {
  const s = input.trim();
  if (!s) return null;
  if (isValidISODate(s)) return s;

  let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    let year = Number(m[3]);
    if (m[3]!.length === 2) year += 2000;
    const iso = `${year}-${pad(month)}-${pad(day)}`;
    return isValidISODate(iso) ? iso : null;
  }

  m = s.match(/^(\d{1,2})[\s/-]([A-Za-z]{3})[A-Za-z]*[\s/-](\d{2}|\d{4})$/);
  if (m) {
    const day = Number(m[1]);
    const month = MONTHS[m[2]!.toLowerCase()];
    let year = Number(m[3]);
    if (m[3]!.length === 2) year += 2000;
    if (!month) return null;
    const iso = `${year}-${pad(month)}-${pad(day)}`;
    return isValidISODate(iso) ? iso : null;
  }
  return null;
}

export function formatIndianDate(d: ISODate): string {
  const [y, m, day] = d.split("-");
  const name = Object.keys(MONTHS)[Number(m) - 1]!;
  return `${Number(day)} ${name[0]!.toUpperCase()}${name.slice(1)} ${y}`;
}
