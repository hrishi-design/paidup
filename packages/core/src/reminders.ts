import { addDays, daysBetween, formatIndianDate, type ISODate } from "./dates.js";
import { formatINR, type Paise } from "./money.js";

export type Tone = "friendly" | "firm" | "final";
export type Channel = "email" | "whatsapp";
export type Language = "en" | "hi";

/** Days relative to the due date: -3 = three days before, 0 = on the day, 30 = a month late. */
export const DEFAULT_SCHEDULE = [-3, 0, 7, 15, 30] as const;

/** Tone escalates with lateness. Mirrors public.tone_for_step() in the database. */
export function toneForStep(step: number): Tone {
  if (step <= 7) return "friendly";
  if (step <= 15) return "firm";
  return "final";
}

/** After the last scheduled step, keep nudging this often (days). */
export const REPEAT_EVERY_DAYS = 15;

/**
 * The latest step reached `offset` days after the due date (or null if none yet).
 * Past the last step, steps repeat every 15 days: 30, 45, 60, ...
 * Mirrors the step logic in public.queue_due_reminders().
 */
export function latestStep(schedule: readonly number[], offset: number): number | null {
  const sorted = [...schedule].sort((a, b) => a - b);
  const reached = sorted.filter((s) => s <= offset);
  const latest = reached[reached.length - 1];
  if (latest === undefined) return null;
  const last = sorted[sorted.length - 1]!;
  if (offset > last) return last + REPEAT_EVERY_DAYS * Math.floor((offset - last) / REPEAT_EVERY_DAYS);
  return latest;
}

/**
 * The step that should fire on `asOf`, or null. A step fires once its date has
 * arrived; if several were missed (e.g. the app was off), only the latest
 * outstanding one fires, so a customer never gets a burst of messages.
 */
export function dueStep(
  schedule: readonly number[],
  dueDate: ISODate,
  asOf: ISODate,
  alreadyQueuedSteps: readonly number[],
): number | null {
  const step = latestStep(schedule, daysBetween(dueDate, asOf));
  if (step === null) return null;
  return alreadyQueuedSteps.includes(step) ? null : step;
}

export function stepDate(dueDate: ISODate, step: number): ISODate {
  return addDays(dueDate, step);
}

export interface TemplateVars {
  customer_name: string;
  contact_name?: string | null;
  invoice_number: string;
  amount: string;
  due_date: string;
  days_overdue: number;
  company_name: string;
  payment_details?: string | null;
  interest_line?: string | null;
}

export function templateVars(input: {
  customerName: string;
  contactName?: string | null;
  invoiceNumber: string;
  outstandingPaise: Paise;
  dueDate: ISODate;
  asOf: ISODate;
  companyName: string;
  paymentDetails?: string | null;
  interestLine?: string | null;
}): TemplateVars {
  return {
    customer_name: input.customerName,
    contact_name: input.contactName,
    invoice_number: input.invoiceNumber,
    amount: formatINR(input.outstandingPaise),
    due_date: formatIndianDate(input.dueDate),
    days_overdue: Math.max(0, daysBetween(input.dueDate, input.asOf)),
    company_name: input.companyName,
    payment_details: input.paymentDetails,
    interest_line: input.interestLine,
  };
}

/**
 * Replace {{placeholders}}. Missing optional values collapse cleanly: a line that
 * contains only an empty placeholder is removed, and contact_name falls back to
 * customer_name.
 */
export function renderTemplate(template: string, vars: TemplateVars): string {
  const values: Record<string, string> = {
    ...Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, v == null ? "" : String(v)])),
    contact_name: vars.contact_name || vars.customer_name,
  };
  return template
    .split("\n")
    .filter((line) => !/^\s*\{\{\s*\w+\s*\}\}\s*$/.test(line) || (values[line.trim().slice(2, -2).trim()] ?? "") !== "")
    .join("\n")
    .replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) => values[key] ?? "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Normalise an Indian mobile number to 91XXXXXXXXXX for wa.me links. */
export function normaliseIndianMobile(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  const ten = digits.length === 12 && digits.startsWith("91") ? digits.slice(2)
    : digits.length === 11 && digits.startsWith("0") ? digits.slice(1)
    : digits;
  return /^[6-9]\d{9}$/.test(ten) ? `91${ten}` : null;
}

/**
 * Click-to-chat link: opens WhatsApp with the message typed in, ready to send.
 * Free, needs no WhatsApp Business API account.
 */
export function whatsappLink(phone: string, message: string): string | null {
  const n = normaliseIndianMobile(phone);
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(message)}` : null;
}
