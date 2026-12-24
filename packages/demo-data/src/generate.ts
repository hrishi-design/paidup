/**
 * Generates PaidUp's demo dataset from one seeded random stream:
 *   supabase/seed.sql                      demo login, org, customers, invoices, payments, reminder history
 *   fixtures/bank-statements/*.csv         HDFC / ICICI / SBI exports to upload and match
 *   fixtures/bank-statements/expected-matches.json   the answer key for those statements
 *   fixtures/invoices/import-demo.csv      a Tally-style export to test invoice import
 *   templates/invoices-template.csv        the blank import template
 *
 * Dates in seed.sql are written relative to public.today_ist(), so the demo always
 * looks current whenever it is seeded. CSV fixtures carry real dates anchored to the
 * day they were generated (override with DEMO_ANCHOR=YYYY-MM-DD).
 *
 * Run: pnpm demo:generate
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  addDays, daysBetween, gstinCheckChar, latestStep, percentOf, splitGst, toCsv, todayIST, toneForStep,
  type ISODate, type Tone,
} from "@paidup/core";
import { CUSTOMERS, PRODUCTS, SELLER, type CustomerSeed } from "./customers.js";
import { createRandom } from "./random.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const ANCHOR: ISODate = process.env.DEMO_ANCHOR ?? todayIST();
const R = createRandom(20261224);

export const DEMO_ORG_ID = "d3000000-0000-4000-8000-000000000001";
export const DEMO_USER_ID = "d3000000-0000-4000-8000-0000000000aa";
export const DEMO_EMAIL = "demo@paidup.example";
// Local demo login only. Never use this pattern for a real account.
export const DEMO_PASSWORD = "paidup-demo-2026";
const SCHEDULE = [-3, 0, 7, 15, 30];

// ─────────────────────────────────────────────────────────────── model
interface Customer extends CustomerSeed {
  id: string; idx: number; gstin: string; email: string; phone: string; whatsapp: string | null;
}
interface Invoice {
  id: string; number: string; customer: Customer; issue: ISODate; due: ISODate; product: string;
  taxable: number; cgst: number; sgst: number; igst: number; total: number;
  state: "open" | "disputed" | "written_off"; disputeReason?: string; notes?: string;
  /** Date it ends up fully paid (if before the anchor), for reminder history. */
  settledOn?: ISODate;
}
interface Allocation { invoice: Invoice; amount: number; tds: number }
interface Payment { id: string; customer: Customer; date: ISODate; amount: number; method: string; reference: string; allocs: Allocation[] }
interface Reminder { invoice: Invoice; step: number; tone: Tone; channel: "email" | "whatsapp"; sentOn: ISODate }
interface BankCredit { date: ISODate; narration: string; reference: string; amount: number; expect: ExpectedMatch | null }
interface ExpectedMatch { customer: string; invoices: { number: string; amount_paise: number; tds_paise: number }[]; kind: string }

const slug = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function fakeGstin(state: string, name: string): string {
  // ZZD = obviously-fake PAN prefix; 4th char C (company) or F (firm/LLP); 5th = name initial.
  const entity = /LLP|Co\b|Company|Traders|Works|Stores|Mart/i.test(name) ? "F" : "C";
  const initial = (name.replace(/[^A-Za-z]/g, "")[0] ?? "X").toUpperCase();
  const first14 = `${state}ZZD${entity}${initial}${R.digits(4)}${String.fromCharCode(65 + R.int(0, 25))}1Z`;
  return first14 + gstinCheckChar(first14);
}

const customers: Customer[] = CUSTOMERS.map((c, idx) => ({
  ...c, idx, id: R.uuid(), gstin: fakeGstin(c.state, c.name),
  email: `accounts@${slug(c.name)}.example`,
  phone: `+91 99999 0${String(idx + 1).padStart(4, "0")}`,
  whatsapp: idx % 4 === 3 ? null : `+91 99999 0${String(idx + 1).padStart(4, "0")}`,
}));

// ─────────────────────────────────────────────────────────────── invoices
const invoices: Invoice[] = [];
function makeInvoice(c: Customer, issue: ISODate): Invoice {
  const taxable = Math.round((c.ticket * (0.6 + R.next() * 0.8)) / 100) * 100 * 100; // nearest ₹100, in paise
  const tax = splitGst(taxable, 18, SELLER.state, c.state);
  return { id: R.uuid(), number: "", customer: c, issue, due: addDays(issue, c.termsDays), product: R.pick(PRODUCTS),
    taxable, cgst: tax.cgst, sgst: tax.sgst, igst: tax.igst, total: tax.total, state: "open" };
}

for (const c of customers) {
  if (c.persona === "ghost") {
    // Ordered for a while, paid the first couple late, then went silent.
    let d = addDays(ANCHOR, -R.int(178, 185));
    for (let k = 0; k < 4; k++) { invoices.push(makeInvoice(c, d)); d = addDays(d, R.int(14, 22)); }
    continue;
  }
  const count = { on_time: R.int(6, 8), slightly_late: R.int(6, 7), chronic: R.int(5, 6), partial: 5 }[c.persona];
  const gap = Math.floor(175 / count);
  let d = addDays(ANCHOR, -180 + R.int(0, 8));
  for (let k = 0; k < count; k++) {
    invoices.push(makeInvoice(c, d));
    d = addDays(d, gap + R.int(-4, 4));
    if (daysBetween(d, ANCHOR) < 2) break;
  }
}
invoices.sort((a, b) => a.issue.localeCompare(b.issue) || a.customer.idx - b.customer.idx);
const fyStart = Number(ANCHOR.slice(0, 4)) - (Number(ANCHOR.slice(5, 7)) < 4 ? 1 : 0);
const fy = `${String(fyStart).slice(2)}-${String(fyStart + 1).slice(2)}`;
invoices.forEach((inv, i) => { inv.number = `KP/${fy}/${String(i + 1).padStart(4, "0")}`; });

// ─────────────────────────────────────────────────────────────── payments
const payments: Payment[] = [];
const METHODS = ["neft", "neft", "upi", "rtgs", "imps", "cheque"] as const;
const lastPaidDay = addDays(ANCHOR, -1);
function utr(method: string): string {
  return method === "upi" ? R.digits(12) : `${R.pick(["HDFC", "ICIC", "SBIN", "UTIB", "KKBK"])}${method === "rtgs" ? "R" : "N"}${ANCHOR.slice(0, 4)}${R.digits(8)}`;
}
function tdsFor(inv: Invoice): number {
  return inv.customer.tdsRate > 0 ? percentOf(inv.taxable, inv.customer.tdsRate) : 0;
}
function pay(c: Customer, date: ISODate, allocs: Allocation[]) {
  const method = R.pick(METHODS);
  payments.push({ id: R.uuid(), customer: c, date, method, reference: utr(method),
    amount: allocs.reduce((s, a) => s + a.amount, 0), allocs });
}

const byCustomer = new Map<Customer, Invoice[]>();
for (const inv of invoices) byCustomer.set(inv.customer, [...(byCustomer.get(inv.customer) ?? []), inv]);

for (const [c, list] of byCustomer) {
  let pending: { inv: Invoice; date: ISODate } | null = null;
  list.forEach((inv, k) => {
    if (c.persona === "ghost") {
      if (k < 2) {
        const date = addDays(inv.due, R.int(38, 55));
        const tds = tdsFor(inv);
        pay(c, date, [{ invoice: inv, amount: inv.total - tds, tds }]);
        inv.settledOn = date;
      }
      return;
    }
    if (c.persona === "partial") {
      const first = addDays(inv.due, R.int(5, 15));
      const second = addDays(inv.due, R.int(30, 45));
      const half = Math.round(inv.total / 2 / 100000) * 100000; // round to ₹1,000
      if (first <= lastPaidDay) pay(c, first, [{ invoice: inv, amount: half, tds: 0 }]);
      if (second <= lastPaidDay) {
        const tds = tdsFor(inv);
        pay(c, second, [{ invoice: inv, amount: inv.total - half - tds, tds }]);
        inv.settledOn = second;
      }
      return;
    }
    const delay = { on_time: R.int(-6, 0), slightly_late: R.int(4, 16), chronic: R.int(28, 65) }[c.persona];
    const date = addDays(inv.due, delay);
    if (date > lastPaidDay) return;
    inv.settledOn = date;
    const tds = tdsFor(inv);
    // On-time customers sometimes pay two invoices in one transfer.
    if (c.persona === "on_time" && pending && daysBetween(pending.date, date) <= 12 && R.chance(0.4)) {
      const prev = pending.inv;
      const ptds = tdsFor(prev);
      payments.pop();
      pay(c, date, [{ invoice: prev, amount: prev.total - ptds, tds: ptds }, { invoice: inv, amount: inv.total - tds, tds }]);
      prev.settledOn = date;
      pending = null;
      return;
    }
    pay(c, date, [{ invoice: inv, amount: inv.total - tds, tds }]);
    pending = { inv, date };
  });
}

// Special states
const sunriseOpen = invoices.filter((i) => i.customer.name.startsWith("Sunrise") && !i.settledOn && i.due < ANCHOR);
if (sunriseOpen.length) {
  const d = sunriseOpen[sunriseOpen.length - 1]!;
  d.state = "disputed";
  d.disputeReason = "Customer reports 40 damaged boxes in delivery; credit note requested";
}
const marwarOpen = invoices.filter((i) => i.customer.name.startsWith("Marwar") && !i.settledOn);
if (marwarOpen.length) {
  marwarOpen[0]!.state = "written_off";
  marwarOpen[0]!.notes = "Customer unreachable for 4 months. Written off after legal advice.";
}

// ─────────────────────────────────────────────────────────────── reminder history
const reminders: Reminder[] = [];
const paidOf = new Map<string, number>();
for (const p of payments) for (const a of p.allocs) paidOf.set(a.invoice.id, (paidOf.get(a.invoice.id) ?? 0) + a.amount + a.tds);

for (const inv of invoices) {
  if (inv.state === "written_off") continue;
  const end = inv.settledOn ?? ANCHOR;
  const latestToday = inv.settledOn ? null : latestStep(SCHEDULE, daysBetween(inv.due, ANCHOR));
  // Every step that fired before the invoice was settled (or before today, except today's step,
  // which the seed leaves to queue_due_reminders() so the approval queue has fresh drafts).
  const steps: number[] = [];
  for (let s of SCHEDULE) steps.push(s);
  for (let s = 45; s <= 400; s += 15) steps.push(s);
  for (const step of steps) {
    const on = addDays(inv.due, step);
    if (on < inv.issue || on >= end) continue;
    if (latestToday !== null && step >= latestToday) continue;
    // Only escalate WhatsApp from the due date on; it's more intrusive than email.
    reminders.push({ invoice: inv, step, tone: toneForStep(step), channel: "email", sentOn: on });
    if (inv.customer.whatsapp && step >= 0) reminders.push({ invoice: inv, step, tone: toneForStep(step), channel: "whatsapp", sentOn: on });
  }
}

// ─────────────────────────────────────────────────────────────── bank credits
const NAME_BANKS = ["HDFC", "ICIC", "SBIN", "UTIB", "KKBK", "PUNB", "BARB"];
function narrationFor(c: Customer, method: string, invNumber?: string): string {
  const upper = c.name.toUpperCase().replace(/&/g, "AND");
  const short = (n: number) => upper.slice(0, n).trim();
  const bank = R.pick(NAME_BANKS);
  switch (method) {
    case "upi": return `UPI/CR/${R.digits(12)}/${short(16)}/${bank}/${slug(c.name).split("-")[0]}@ok${bank.toLowerCase()}`;
    case "rtgs": return `RTGS CR-${bank}R5${R.digits(10)}-${short(30)}`;
    case "imps": return `IMPS-${R.digits(12)}-${short(18)}-XXXXXXXX${R.digits(4)}`;
    default: return `NEFT CR-${bank}0${R.digits(6)}-${short(24)}${invNumber ? `-INV ${invNumber.split("/").pop()}` : ""}`;
  }
}

const openInv = invoices.filter((i) => i.state === "open" && !i.settledOn && (paidOf.get(i.id) ?? 0) === 0 && i.customer.persona !== "ghost");
const used = new Set<string>();
function take(pred: (i: Invoice) => boolean): Invoice | undefined {
  const inv = openInv.find((i) => !used.has(i.id) && pred(i));
  if (inv) used.add(inv.id);
  return inv;
}
function credit(date: ISODate, allocs: { inv: Invoice; tds: number; amount?: number }[], kind: string, method: string, withInvNo = false): BankCredit {
  const c = allocs[0]!.inv.customer;
  const lines = allocs.map((a) => ({ number: a.inv.number, amount_paise: a.amount ?? a.inv.total - a.tds, tds_paise: a.tds }));
  return {
    date, narration: narrationFor(c, method, withInvNo ? allocs[0]!.inv.number : undefined), reference: R.digits(12),
    amount: lines.reduce((s, l) => s + l.amount_paise, 0),
    expect: { customer: c.name, invoices: lines, kind },
  };
}
function sameCustomerPair(): [Invoice, Invoice] | undefined {
  for (const a of openInv) {
    if (used.has(a.id)) continue;
    const b = openInv.find((x) => x !== a && !used.has(x.id) && x.customer === a.customer && x.customer.tdsRate === 0);
    if (b && a.customer.tdsRate === 0) { used.add(a.id); used.add(b.id); return [a, b]; }
  }
  return undefined;
}
function noise(date: ISODate, narration: string, amount: number): BankCredit {
  return { date, narration, reference: R.digits(10), amount, expect: null };
}

// Already in the database: a statement uploaded last week with credits not yet matched.
const seededCredits: BankCredit[] = [];
{
  const d = (n: number) => addDays(ANCHOR, -n);
  let inv = take((i) => i.customer.tdsRate === 0);
  if (inv) seededCredits.push(credit(d(9), [{ inv, tds: 0 }], "exact", "neft"));
  inv = take((i) => i.customer.tdsRate >= 1);
  if (inv) seededCredits.push(credit(d(8), [{ inv, tds: tdsFor(inv) }], "tds", "rtgs"));
  const pair = sameCustomerPair();
  if (pair) seededCredits.push(credit(d(7), pair.map((p) => ({ inv: p, tds: 0 })), "combined", "neft"));
  inv = take((i) => i.customer.tdsRate === 0 && i.total > 5000000);
  if (inv) seededCredits.push(credit(d(6), [{ inv, tds: 0, amount: 2500000 }], "partial", "upi"));
  seededCredits.push(noise(d(5), "INT.PD:01-10-2026 TO 31-12-2026:SAVINGS", 184200));
}

// Fixture statements to upload in the demo.
const hdfcCredits: BankCredit[] = [];
const iciciCredits: BankCredit[] = [];
const sbiCredits: BankCredit[] = [];
{
  const d = (n: number) => addDays(ANCHOR, -n);
  const add = (list: BankCredit[], c: BankCredit | undefined) => { if (c) list.push(c); };
  let inv: Invoice | undefined;
  inv = take((i) => i.customer.tdsRate === 0); if (inv) add(hdfcCredits, credit(d(4), [{ inv, tds: 0 }], "exact", "upi"));
  inv = take((i) => i.customer.tdsRate === 2); if (inv) add(hdfcCredits, credit(d(4), [{ inv, tds: tdsFor(inv) }], "tds", "neft"));
  inv = take((i) => i.customer.tdsRate === 0); if (inv) add(hdfcCredits, credit(d(3), [{ inv, tds: 0 }], "invoice-number", "neft", true));
  const pair = sameCustomerPair(); if (pair) add(hdfcCredits, credit(d(2), pair.map((p) => ({ inv: p, tds: 0 })), "combined", "imps"));
  inv = take((i) => i.customer.tdsRate === 0 && i.total > 6000000); if (inv) add(hdfcCredits, credit(d(1), [{ inv, tds: 0, amount: 3000000 }], "partial", "upi"));
  hdfcCredits.push(noise(d(2), "NEFT CR-YESB0000001-RANDOM ENTERPRISES-ADVANCE", 1500000));
  inv = take((i) => i.customer.tdsRate === 0); if (inv) add(iciciCredits, credit(d(5), [{ inv, tds: 0 }], "exact", "neft"));
  inv = take((i) => i.customer.tdsRate === 1 || i.customer.tdsRate === 0.1); if (inv) add(iciciCredits, credit(d(3), [{ inv, tds: tdsFor(inv) }], "tds", "rtgs"));
  iciciCredits.push(noise(d(2), "CMS/REFUND/GST PORTAL/REF 2026", 120000));
  inv = take((i) => i.customer.tdsRate === 0); if (inv) add(sbiCredits, credit(d(6), [{ inv, tds: 0 }], "exact", "neft"));
  inv = take((i) => i.customer.tdsRate === 0); if (inv) add(sbiCredits, credit(d(2), [{ inv, tds: 0 }], "exact", "imps"));
}

const DEBITS: [string, number][] = [
  ["ACH D- MSEDCL ELECTRICITY BILL", 4823000], ["NEFT DR-SALARY DEC STAFF", 61250000], ["POS 4521XXXX AMAZON WEB SERVICES", 1874500],
  ["GST PMT CPIN 26122700012345", 9840000], ["UPI/DR/DIESEL/HP PETROL PUMP", 650000], ["NEFT DR-KRAFT PAPER SUPPLIER-PAPERCO", 24500000],
  ["CHQ PAID-000123-RENT MIDC SHED", 8500000], ["IMPS DR-TRANSPORT-SHARMA ROADLINES", 1240000],
];

// ─────────────────────────────────────────────────────────────── SQL emission
const q = (s: string | null | undefined) => (s == null ? "null" : `'${s.replace(/'/g, "''")}'`);
const rel = (d: ISODate) => {
  const n = daysBetween(ANCHOR, d);
  return n === 0 ? "public.today_ist()" : n < 0 ? `(public.today_ist() - ${-n})` : `(public.today_ist() + ${n})`;
};
const ts = (d: ISODate, time = "10:30") => `((${rel(d)})::timestamp + time '${time}') at time zone 'Asia/Kolkata'`;
const values = (rows: string[]) => rows.join(",\n") + ";\n";

const sql: string[] = [];
sql.push(`-- PaidUp demo data. GENERATED by packages/demo-data (pnpm demo:generate). Do not edit by hand.
-- Fictional business: ${SELLER.name}, ${SELLER.city}. All customers, GSTINs (ZZD... PANs), phone numbers and
-- .example email addresses are made up. Dates are relative to today (IST), so the demo always looks current.
--
-- Local demo login:  ${DEMO_EMAIL}  /  ${DEMO_PASSWORD}
-- Stats: ${customers.length} customers, ${invoices.length} invoices, ${payments.length} payments, ${reminders.length} reminders sent.

begin;
`);

sql.push(`-- ── demo user (local development only)
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
values ('00000000-0000-0000-0000-000000000000', '${DEMO_USER_ID}', 'authenticated', 'authenticated', '${DEMO_EMAIL}',
  extensions.crypt('${DEMO_PASSWORD}', extensions.gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Demo User"}', now(), now(), '', '', '', '')
on conflict (id) do nothing;
insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
values ('${DEMO_USER_ID}', '${DEMO_USER_ID}', '${DEMO_USER_ID}',
  '{"sub":"${DEMO_USER_ID}","email":"${DEMO_EMAIL}","email_verified":true}', 'email', now(), now(), now())
on conflict do nothing;
`);

const sellerGstin = fakeGstin(SELLER.state, SELLER.name);
sql.push(`-- ── organisation
insert into public.organizations (id, name, legal_name, gstin, state_code, address, udyam_number, enterprise_category,
  email_from_name, reply_to_email, payment_details, default_payment_terms_days, reminder_language, is_demo)
values ('${DEMO_ORG_ID}', ${q(SELLER.shortName)}, ${q(SELLER.name)}, '${sellerGstin}', '${SELLER.state}', ${q(SELLER.address)},
  ${q(SELLER.udyam)}, '${SELLER.category}', ${q(SELLER.fromName)}, ${q(SELLER.replyTo)}, ${q(SELLER.paymentDetails)}, 30, 'en', true);
insert into public.org_members (org_id, user_id, role) values ('${DEMO_ORG_ID}', '${DEMO_USER_ID}', 'owner');
`);

sql.push(`-- ── customers
insert into public.customers (id, org_id, name, gstin, state_code, contact_name, email, phone, whatsapp, city, payment_terms_days, notes) values
${values(customers.map((c) => `('${c.id}', '${DEMO_ORG_ID}', ${q(c.name)}, '${c.gstin}', '${c.state}', ${q(c.contact)}, ${q(c.email)}, ${q(c.phone)}, ${q(c.whatsapp)}, ${q(c.city)}, ${c.termsDays}, ${q(`Demo persona: ${c.persona.replace("_", " ")}`)})`))}`);

sql.push(`-- ── invoices
insert into public.invoices (id, org_id, customer_id, invoice_number, issue_date, due_date, taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise, source, notes, created_at) values
${values(invoices.map((i) => `('${i.id}', '${DEMO_ORG_ID}', '${i.customer.id}', '${i.number}', ${rel(i.issue)}, ${rel(i.due)}, ${i.taxable}, ${i.cgst}, ${i.sgst}, ${i.igst}, ${i.total}, 'demo', ${q(i.notes ?? i.product)}, ${ts(i.issue)})`))}`);

sql.push(`-- ── reminder history (built with the real templates while invoices still show their full amount)
${reminders.map((r) => `insert into public.reminders (org_id, invoice_id, customer_id, step, tone, channel, recipient, subject, body, status, scheduled_for, approved_by, approved_at, sent_at, created_at)
select '${DEMO_ORG_ID}', '${r.invoice.id}', '${r.invoice.customer.id}', ${r.step}, '${r.tone}', '${r.channel}', b.recipient, b.subject, b.body, 'sent', ${rel(r.sentOn)}, '${DEMO_USER_ID}', ${ts(r.sentOn, "09:05")}, ${ts(r.sentOn, "09:12")}, ${ts(r.sentOn, "09:00")}
from public.build_reminder('${r.invoice.id}', '${r.tone}', '${r.channel}', ${rel(r.sentOn)}) b;`).join("\n")}
`);

sql.push(`-- ── payments
insert into public.payments (id, org_id, customer_id, received_on, amount_paise, method, reference, created_by, created_at) values
${values(payments.map((p) => `('${p.id}', '${DEMO_ORG_ID}', '${p.customer.id}', ${rel(p.date)}, ${p.amount}, '${p.method}', '${p.reference}', '${DEMO_USER_ID}', ${ts(p.date, "15:00")})`))}
insert into public.payment_allocations (org_id, payment_id, invoice_id, amount_paise, tds_paise) values
${values(payments.flatMap((p) => p.allocs.map((a) => `('${DEMO_ORG_ID}', '${p.id}', '${a.invoice.id}', ${a.amount}, ${a.tds})`)))}`);

const special = invoices.filter((i) => i.state !== "open");
if (special.length) {
  sql.push(`-- ── disputed / written-off
${special.map((i) => `update public.invoices set state = '${i.state}', dispute_reason = ${q(i.disputeReason ?? null)} where id = '${i.id}';`).join("\n")}
`);
}

const stmtId = R.uuid();
sql.push(`-- ── a bank statement uploaded last week, with credits still waiting to be matched
insert into public.bank_statements (id, org_id, bank, file_name, period_start, period_end, transaction_count, uploaded_by, created_at)
values ('${stmtId}', '${DEMO_ORG_ID}', 'hdfc', 'HDFC_statement_last_week.csv', ${rel(addDays(ANCHOR, -10))}, ${rel(addDays(ANCHOR, -5))}, ${seededCredits.length}, '${DEMO_USER_ID}', ${ts(addDays(ANCHOR, -4), "18:00")});
insert into public.bank_transactions (org_id, statement_id, txn_date, narration, reference, amount_paise, status) values
${values(seededCredits.map((c) => `('${DEMO_ORG_ID}', '${stmtId}', ${rel(c.date)}, ${q(c.narration)}, '${c.reference}', ${c.amount}, 'unmatched')`))}`);

sql.push(`-- ── timeline: rebuild with realistic timestamps (triggers above logged everything as "now")
delete from public.activity_log where org_id = '${DEMO_ORG_ID}';
insert into public.activity_log (org_id, invoice_id, customer_id, kind, message, actor, created_at)
select org_id, id, customer_id, 'invoice.created', 'Invoice ' || invoice_number || ' for ' || public.format_inr(total_paise) || ' added', '${DEMO_USER_ID}',
       (issue_date::timestamp + time '10:30') at time zone 'Asia/Kolkata'
  from public.invoices where org_id = '${DEMO_ORG_ID}';
insert into public.activity_log (org_id, invoice_id, customer_id, kind, message, actor, created_at)
select org_id, invoice_id, customer_id, 'reminder.sent',
       initcap(tone::text) || ' ' || case channel when 'email' then 'email' else 'WhatsApp' end || ' reminder sent to ' || recipient, '${DEMO_USER_ID}', sent_at
  from public.reminders where org_id = '${DEMO_ORG_ID}' and status = 'sent';
insert into public.activity_log (org_id, invoice_id, customer_id, kind, message, actor, created_at)
select a.org_id, a.invoice_id, p.customer_id, 'payment.recorded',
       'Payment of ' || public.format_inr(a.amount_paise) || case when a.tds_paise > 0 then ' (+ ' || public.format_inr(a.tds_paise) || ' TDS)' else '' end || ' recorded via ' || upper(p.method::text),
       '${DEMO_USER_ID}', p.created_at
  from public.payment_allocations a join public.payments p on p.id = a.payment_id where a.org_id = '${DEMO_ORG_ID}';
insert into public.activity_log (org_id, invoice_id, customer_id, kind, message, actor, created_at)
select org_id, id, customer_id, 'invoice.paid', 'Fully paid', '${DEMO_USER_ID}', (paid_at::timestamp + time '15:01') at time zone 'Asia/Kolkata'
  from public.invoices where org_id = '${DEMO_ORG_ID}' and payment_status = 'paid';
insert into public.activity_log (org_id, invoice_id, customer_id, kind, message, actor, created_at)
select org_id, id, customer_id, 'invoice.' || state::text,
       case state when 'disputed' then 'Marked as disputed: ' || dispute_reason else 'Written off (' || public.format_inr(outstanding_paise) || ')' end,
       '${DEMO_USER_ID}', now() - interval '3 days'
  from public.invoices where org_id = '${DEMO_ORG_ID}' and state in ('disputed', 'written_off');

-- ── today's reminder drafts, waiting in the approval queue
select public.queue_due_reminders(public.today_ist(), '${DEMO_ORG_ID}') as drafts_queued;

commit;
`);

// ─────────────────────────────────────────────────────────────── fixtures
function write(path: string, content: string) {
  const full = resolve(ROOT, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
  console.log(`  wrote ${path}`);
}
const rupees = (p: number) => (p / 100).toFixed(2);
const ddmmyy = (d: ISODate) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(2, 4)}`;
const ddmmyyyy = (d: ISODate) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const sbiDate = (d: ISODate) => `${Number(d.slice(8, 10))} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

type Row = { date: ISODate; narration: string; reference: string; credit: number; debit: number };
function statementRows(credits: BankCredit[], debitCount: number): Row[] {
  const rows: Row[] = credits.map((c) => ({ date: c.date, narration: c.narration, reference: c.reference, credit: c.amount, debit: 0 }));
  for (let k = 0; k < debitCount; k++) {
    const [narr, amt] = DEBITS[(k * 3 + debitCount) % DEBITS.length]!;
    rows.push({ date: addDays(ANCHOR, -R.int(1, 7)), narration: narr, reference: R.digits(10), credit: 0, debit: amt });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}
function withBalance(rows: Row[], opening: number) {
  let bal = opening;
  return rows.map((r) => { bal += r.credit - r.debit; return { ...r, balance: bal }; });
}

const hdfc = withBalance(statementRows(hdfcCredits, 6), 845000000);
write("fixtures/bank-statements/hdfc-demo.csv", [
  `HDFC BANK Ltd. (demo export),,,,,,`,
  `Account Name :,${SELLER.name},,,,,`,
  `Account No :,XXXXXXXX0000,,,,,`,
  `Statement From :,${ddmmyy(addDays(ANCHOR, -7))},To,${ddmmyy(ANCHOR)},,,`,
  "",
  toCsv([["Date", "Narration", "Chq./Ref.No.", "Value Dt", "Withdrawal Amt.", "Deposit Amt.", "Closing Balance"],
    ...hdfc.map((r) => [ddmmyy(r.date), r.narration, r.reference, ddmmyy(r.date), r.debit ? rupees(r.debit) : "", r.credit ? rupees(r.credit) : "", rupees(r.balance)])]).trim(),
  "*** End of Statement ***,,,,,,",
].join("\n") + "\n");

const icici = withBalance(statementRows(iciciCredits, 3), 120000000);
write("fixtures/bank-statements/icici-demo.csv", toCsv([
  ["S No.", "Value Date", "Transaction Date", "Cheque Number", "Transaction Remarks", "Withdrawal Amount (INR )", "Deposit Amount (INR )", "Balance (INR )"],
  ...icici.map((r, i) => [i + 1, ddmmyyyy(r.date), ddmmyyyy(r.date), "-", r.narration, rupees(r.debit), rupees(r.credit), rupees(r.balance)]),
]));

const sbi = withBalance(statementRows(sbiCredits, 2), 56000000);
write("fixtures/bank-statements/sbi-demo.csv", toCsv([
  ["Txn Date", "Value Date", "Description", "Ref No./Cheque No.", "Debit", "Credit", "Balance"],
  ...sbi.map((r) => [sbiDate(r.date), sbiDate(r.date), r.narration, r.reference, r.debit ? rupees(r.debit) : " ", r.credit ? rupees(r.credit) : " ", rupees(r.balance)]),
]));

const answerKey = (list: BankCredit[]) => list.map((c) => ({ date: c.date, narration: c.narration, amount_paise: c.amount, expected: c.expect }));
write("fixtures/bank-statements/expected-matches.json", JSON.stringify({
  note: "Answer key for the demo statements. 'expected: null' means the credit should NOT be matched to any invoice.",
  anchor_date: ANCHOR,
  seeded: answerKey(seededCredits), hdfc: answerKey(hdfcCredits), icici: answerKey(iciciCredits), sbi: answerKey(sbiCredits),
}, null, 2) + "\n");

// Tally-style export with brand-new invoices (2 new customers, 3 existing) for the import flow.
const importRows: unknown[][] = [["Voucher No", "Party Name", "GSTIN", "Date", "Due Date", "Taxable Value", "Invoice Amount", "Balance Due", "Email", "Mobile"]];
const newCustomers = [
  { name: "Tapti Textiles", state: "24", email: "accounts@tapti-textiles.example", phone: "+91 99999 08001" },
  { name: "Mahanadi Mineral Water", state: "21", email: "finance@mahanadi-water.example", phone: "+91 99999 08002" },
];
const importTargets = [...newCustomers.map((n) => ({ ...n, gstin: fakeGstin(n.state, n.name) })),
  ...[0, 2, 5].map((i) => ({ name: customers[i]!.name, state: customers[i]!.state, email: customers[i]!.email, phone: customers[i]!.phone, gstin: customers[i]!.gstin }))];
importTargets.forEach((t, k) => {
  const issue = addDays(ANCHOR, -R.int(0, 6));
  const taxable = R.int(20, 180) * 1000 * 100;
  const tax = splitGst(taxable, 18, SELLER.state, t.state);
  importRows.push([`KP/${fy}/${String(900 + k).padStart(4, "0")}`, t.name, t.gstin, ddmmyyyy(issue), ddmmyyyy(addDays(issue, 30)),
    rupees(taxable), rupees(tax.total), rupees(tax.total), t.email, t.phone]);
});
write("fixtures/invoices/import-demo.csv", toCsv(importRows));

write("templates/invoices-template.csv", toCsv([
  ["invoice_number", "customer_name", "customer_gstin", "customer_email", "customer_phone", "issue_date", "due_date", "taxable_value", "total", "amount_paid"],
  ["INV-0001", "Example Customer Pvt Ltd", "", "accounts@example.com", "+91 98765 43210", "2026-12-01", "2026-12-31", "100000", "118000", "0"],
]));

write("supabase/seed.sql", sql.join("\n"));

const open = invoices.filter((i) => !i.settledOn && i.state === "open");
console.log(`\nDemo dataset (anchor ${ANCHOR}): ${customers.length} customers, ${invoices.length} invoices ` +
  `(${open.length} open), ${payments.length} payments, ${reminders.length} reminders sent, ` +
  `${seededCredits.length} seeded bank credits, ${hdfcCredits.length + iciciCredits.length + sbiCredits.length} credits in fixture statements.`);
