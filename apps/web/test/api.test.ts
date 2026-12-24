/**
 * End-to-end API tests against the local Supabase stack with the demo seed.
 * Run `supabase start` and `supabase db reset` first. Tests that change data use a
 * fresh organisation created here, so the demo organisation stays mostly intact.
 */
import { readFileSync } from "node:fs";
import { connect } from "node:net";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "../server/app";

const root = new URL("../../../", import.meta.url);
const fixture = (p: string) => readFileSync(new URL(p, root), "utf8");

let token = "";
let demoToken = "";
let realToken = ""; // a throwaway, non-demo user created for these tests
let realUserId = "";

/** Is the SMTP server from apps/web/.env.local accepting connections? */
function smtpReachable(): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = connect({ host: process.env.SMTP_HOST || "127.0.0.1", port: Number(process.env.SMTP_PORT || 587) });
    const done = (ok: boolean) => { sock.destroy(); resolve(ok); };
    sock.setTimeout(1500, () => done(false));
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
  });
}
let testOrg = "";

async function call(method: string, path: string, opts: { body?: unknown; auth?: string | null; org?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...opts.headers };
  const auth = opts.auth === undefined ? token : opts.auth;
  if (auth) headers.authorization = `Bearer ${auth}`;
  if (opts.org) headers["x-org-id"] = opts.org;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const res = await app.request(`/api/v1${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const type = res.headers.get("content-type") ?? "";
  const data = type.includes("json") ? await res.json() : await res.text();
  return { status: res.status, data: data as any };
}

beforeAll(async () => {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const { data, error } = await sb.auth.signInWithPassword({ email: "demo@paidup.example", password: "paidup-demo-2026" });
  if (error) throw new Error(`Demo sign-in failed. Did you run supabase db reset? ${error.message}`);
  token = demoToken = data.session!.access_token;

  // The demo login can't create real businesses, so tests of a real business use their own user.
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const email = `test-${Date.now()}@paidup.example`;
  const password = `pw-${crypto.randomUUID()}`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  realUserId = created.data.user.id;
  const real = await sb.auth.signInWithPassword({ email, password });
  if (real.error) throw real.error;
  realToken = real.data.session!.access_token;
});

afterAll(async () => {
  if (!realUserId) return;
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  await admin.auth.admin.deleteUser(realUserId).catch(() => undefined);
});

describe("basics and auth", () => {
  it("health is public", async () => {
    const r = await call("GET", "/health", { auth: null });
    expect(r.status).toBe(200);
    expect(r.data.ok).toBe(true);
  });

  it("rejects anonymous and bad tokens", async () => {
    expect((await call("GET", "/dashboard", { auth: null })).status).toBe(401);
    expect((await call("GET", "/dashboard", { auth: "nonsense" })).status).toBe(401);
    expect((await call("GET", "/invoices", { auth: "pu_live_" + "0".repeat(64) })).status).toBe(401);
  });

  it("/me lists the demo organisation", async () => {
    const r = await call("GET", "/me");
    expect(r.status).toBe(200);
    expect(r.data.organizations.some((o: any) => o.is_demo && o.role === "owner")).toBe(true);
  });

  it("unknown routes give JSON 404", async () => {
    const r = await call("GET", "/nope");
    expect(r.status).toBe(404);
    expect(r.data.error).toBeDefined();
  });
});

describe("demo organisation reads", () => {
  it("dashboard has totals, ageing and a forecast", async () => {
    const r = await call("GET", "/dashboard");
    expect(r.status).toBe(200);
    expect(r.data.total_outstanding_paise).toBeGreaterThan(0);
    expect(r.data.total_overdue_paise).toBeGreaterThan(0);
    expect(r.data.forecast.expectedPaise).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(r.data.top_debtors)).toBe(true);
  });

  it("lists overdue invoices sorted by due date", async () => {
    const r = await call("GET", "/invoices?status=overdue&limit=100");
    expect(r.status).toBe(200);
    expect(r.data.total).toBeGreaterThan(0);
    const dues = r.data.items.map((i: any) => i.due_date);
    expect([...dues].sort()).toEqual(dues);
    expect(r.data.items.every((i: any) => i.days_overdue > 0)).toBe(true);
  });

  it("rejects an unknown status filter", async () => {
    expect((await call("GET", "/invoices?status=bogus")).status).toBe(400);
  });

  it("customers come with a payment behaviour score", async () => {
    const r = await call("GET", "/customers?sort=overdue");
    expect(r.status).toBe(200);
    expect(r.data.items.length).toBe(25);
    const grades = new Set(r.data.items.map((c: any) => c.behaviour.grade));
    expect(grades.size).toBeGreaterThan(2);
  });

  it("customer statement builds a message but never a WhatsApp link in demo mode", async () => {
    const list = await call("GET", "/customers?has_overdue=true&limit=1");
    const r = await call("GET", `/customers/${list.data.items[0].id}/statement`);
    expect(r.status).toBe(200);
    expect(r.data.text).toContain("Total outstanding");
    expect(r.data.whatsapp_link).toBeNull();
  });

  it("invoice detail includes MSME interest for a small enterprise", async () => {
    const list = await call("GET", "/invoices?status=overdue&sort=overdue&limit=1");
    const r = await call("GET", `/invoices/${list.data.items[0].id}`);
    expect(r.status).toBe(200);
    expect(r.data.msme_interest.eligible).toBe(true);
    expect(r.data.msme_interest.interestPaise).toBeGreaterThan(0);
  });

  it("ageing report works as JSON and CSV", async () => {
    const j = await call("GET", "/reports/ageing");
    expect(j.data.rows.length).toBeGreaterThan(0);
    const c = await call("GET", "/reports/ageing?format=csv");
    expect(c.status).toBe(200);
    expect(c.data.split("\n")[0]).toContain("90+ days");
  });

  it("templates merge defaults (12)", async () => {
    const r = await call("GET", "/templates");
    expect(r.data.length).toBe(12);
  });
});

describe("demo reminders never leave the app", () => {
  it("approving a draft marks it sent without sending", async () => {
    const drafts = await call("GET", "/reminders?status=draft");
    expect(drafts.data.total).toBeGreaterThan(0);
    const r = await call("POST", `/reminders/${drafts.data.items[0].id}/approve`);
    expect(r.status).toBe(200);
    expect(r.data.demo).toBe(true);
    expect((await call("POST", `/reminders/${drafts.data.items[0].id}/approve`)).status).toBe(400);
  });

  it("regenerate without AI falls back to the template and changes tone", async () => {
    const drafts = await call("GET", "/reminders?status=draft");
    const d = drafts.data.items.find((x: any) => x.tone !== "final");
    const r = await call("POST", `/reminders/${d.id}/regenerate`, { body: { tone: "final" } });
    expect(r.status).toBe(200);
    expect(r.data.tone).toBe("final");
    expect(r.data.ai_generated).toBe(false);
  });

  it("PDF extraction is refused without AI", async () => {
    const r = await call("POST", "/invoices/extract", { body: { pdf_base64: Buffer.from("%PDF-1.4").toString("base64") } });
    expect([403, 503]).toContain(r.status);
  });
});

describe("bank statement matching (demo org)", () => {
  it("uploads the HDFC demo statement, skips duplicates on re-upload, and suggests matches", async () => {
    const csv = fixture("fixtures/bank-statements/hdfc-demo.csv");
    const first = await call("POST", "/bank/statements", { body: { csv, file_name: "hdfc-demo.csv" } });
    expect(first.status).toBe(201);
    expect(first.data.bank).toBe("hdfc");
    expect(first.data.added).toBeGreaterThan(0);
    expect(first.data.with_suggestions).toBeGreaterThan(0);

    const again = await call("POST", "/bank/statements", { body: { csv, file_name: "hdfc-demo.csv" } });
    expect(again.data.added).toBe(0);
    expect(again.data.duplicates_skipped).toBe(first.data.added);
  });

  it("top suggestions agree with the answer key", async () => {
    const key = JSON.parse(fixture("fixtures/bank-statements/expected-matches.json"));
    const txns = (await call("GET", "/bank/transactions?status=pending&limit=200")).data.items;
    let checked = 0;
    for (const exp of [...key.seeded, ...key.hdfc]) {
      const t = txns.find((x: any) => x.txn_date === exp.date && Number(x.amount_paise) === exp.amount_paise);
      if (!t) continue;
      checked++;
      const top = t.suggestions?.[0];
      if (exp.expected === null) {
        expect(top?.confidence ?? "low", t.narration).not.toBe("high");
      } else {
        expect(top, t.narration).toBeDefined();
        expect(top.customerName, t.narration).toBe(exp.expected.customer);
        // A round part-payment with no invoice number in the narration has no single right invoice:
        // the matcher applies it to the oldest open one. Only the customer is checked for those.
        if (exp.expected.kind !== "partial") {
          expect(top.allocations.map((i: any) => i.invoiceNumber).sort(), t.narration)
            .toEqual(exp.expected.invoices.map((i: any) => i.number).sort());
        }
      }
    }
    expect(checked).toBeGreaterThanOrEqual(8);
  });

  it("confirming a suggestion records the payment and marks the credit matched", async () => {
    const txns = (await call("GET", "/bank/transactions?status=pending&limit=200")).data.items;
    const t = txns.find((x: any) => x.suggestions?.[0]?.confidence === "high");
    const invoiceId = t.suggestions[0].allocations[0].invoiceId;
    const r = await call("POST", `/bank/transactions/${t.id}/confirm`, { body: { suggestion: 0 } });
    expect(r.status).toBe(200);
    const inv = await call("GET", `/invoices/${invoiceId}`);
    expect(inv.data.payments.length).toBeGreaterThan(0);
    expect((await call("POST", `/bank/transactions/${t.id}/confirm`, { body: { suggestion: 0 } })).status).toBe(400);

    // Undo: deleting the payment frees the bank credit again.
    expect((await call("DELETE", `/payments/${r.data.payment_id}`)).status).toBe(204);
    const after = (await call("GET", "/bank/transactions?status=all&limit=200")).data.items.find((x: any) => x.id === t.id);
    expect(after.status).not.toBe("matched");
  });

  it("ignore and unignore", async () => {
    const t = (await call("GET", "/bank/transactions?status=pending&limit=1")).data.items[0];
    expect((await call("POST", `/bank/transactions/${t.id}/ignore`)).data.status).toBe("ignored");
    expect((await call("POST", `/bank/transactions/${t.id}/unignore`)).data.status).toBe("unmatched");
  });
});

describe("the public demo login is contained", () => {
  it("cannot create a business, through the API or directly in the database", async () => {
    const r = await call("POST", "/orgs", { auth: demoToken, body: { name: "Spam Co" } });
    expect(r.status).toBe(403);
    const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${demoToken}` } },
    });
    const direct = await sb.rpc("create_organization", { p_name: "Spam Co", p_state_code: null, p_gstin: null });
    expect(direct.error?.message).toContain("demo account cannot create");
  });

  it("cannot invite people", async () => {
    const r = await call("POST", "/members", { auth: demoToken, body: { email: "someone@example.com" } });
    expect(r.status).toBe(403);
  });
});

describe("a real (non-demo) organisation", () => {
  let customerId = "";
  let invoiceId = "";
  beforeAll(() => { token = realToken; });

  it("creates an organisation and configures it", async () => {
    const r = await call("POST", "/orgs", { body: { name: "Test Traders", state_code: "27" } });
    expect(r.status).toBe(201);
    testOrg = r.data.id;
    const p = await call("PATCH", "/org", { org: testOrg, body: { enterprise_category: "micro", udyam_number: "udyam-mh-01-0000001", payment_details: "UPI: test@upi" } });
    expect(p.status).toBe(200);
    expect(p.data.udyam_number).toBe("UDYAM-MH-01-0000001");
    expect((await call("PATCH", "/org", { org: testOrg, body: { gstin: "27AAAAA0000A1Z0" } })).status).toBe(400);
  });

  it("refuses an organisation the user does not belong to", async () => {
    expect((await call("GET", "/org", { org: "00000000-0000-4000-8000-000000000000" })).status).toBe(403);
  });

  it("creates an invoice with a new customer and computes GST", async () => {
    const r = await call("POST", "/invoices", { org: testOrg, body: {
      customer: { name: "Acme Buyers", email: "accounts@acme.example", state_code: "27" },
      invoice_number: "TT/001", issue_date: "01/11/2026", taxable_paise: 100_000_00, gst_rate: 18,
    } });
    expect(r.status).toBe(201);
    expect(r.data.total_paise).toBe(118_000_00);
    expect(r.data.cgst_paise).toBe(9_000_00);
    expect(r.data.due_date).toBe("2026-12-01");
    invoiceId = r.data.id;
    customerId = r.data.customer_id;
    expect((await call("POST", "/invoices", { org: testOrg, body: {
      customer_id: customerId, invoice_number: "TT/001", issue_date: "2026-11-01", taxable_paise: 1, gst_rate: 0,
    } })).status).toBe(409);
  });

  it("records a part payment with TDS", async () => {
    const r = await call("POST", "/payments", { org: testOrg, body: {
      customer_id: customerId, amount_paise: 50_000_00, method: "neft",
      allocations: [{ invoice_id: invoiceId, amount_paise: 50_000_00, tds_paise: 2_000_00 }],
    } });
    expect(r.status).toBe(201);
    const inv = await call("GET", `/invoices/${invoiceId}`, { org: testOrg });
    expect(inv.data.payment_status).toBe("partially_paid");
    expect(Number(inv.data.outstanding_paise)).toBe(66_000_00);
  });

  it("over-allocating a payment is rejected", async () => {
    const r = await call("POST", "/payments", { org: testOrg, body: {
      customer_id: customerId, amount_paise: 100, allocations: [{ invoice_id: invoiceId, amount_paise: 200 }],
    } });
    expect(r.status).toBe(400);
  });

  it("sends an email reminder over SMTP, or fails cleanly when no mail server is reachable", async () => {
    const d = await call("POST", `/invoices/${invoiceId}/remind`, { org: testOrg, body: { channel: "email" } });
    expect(d.status).toBe(201);
    expect(d.data.tone).toBe("final"); // well over 15 days overdue
    expect(d.data.body).toContain("TT/001");
    const sent = await call("POST", `/reminders/${d.data.id}/approve`, { org: testOrg });
    if (await smtpReachable()) {
      // Local Mailpit (supabase start) catches the mail.
      expect(sent.data).toMatchObject({ status: "sent" });
      const mail = await fetch("http://127.0.0.1:54324/api/v1/search?query=" + encodeURIComponent("to:accounts@acme.example")).then((r) => r.json());
      expect(mail.messages_count ?? mail.total).toBeGreaterThan(0);
    } else {
      // No mail server: the reminder is marked failed with the reason, never reported as sent.
      expect(sent.status).toBe(502);
      expect(sent.data.status).toBe("failed");
      expect(sent.data.error).toBeTruthy();
      const r = (await call("GET", `/reminders?status=failed&invoice_id=${invoiceId}`, { org: testOrg })).data.items;
      expect(r.some((x: any) => x.id === d.data.id)).toBe(true);
    }
  });

  it("WhatsApp reminders return a click-to-chat link", async () => {
    await call("PATCH", `/customers/${customerId}`, { org: testOrg, body: { whatsapp: "98765 43210" } });
    const d = await call("POST", `/invoices/${invoiceId}/remind`, { org: testOrg, body: { channel: "whatsapp", tone: "friendly" } });
    const r = await call("POST", `/reminders/${d.data.id}/approve`, { org: testOrg });
    expect(r.data.whatsapp_link).toMatch(/^https:\/\/wa\.me\/919876543210\?text=/);
  });

  it("disputing an invoice skips its pending reminders", async () => {
    const d = await call("POST", `/invoices/${invoiceId}/remind`, { org: testOrg, body: {} });
    await call("PATCH", `/invoices/${invoiceId}`, { org: testOrg, body: { action: "dispute", reason: "Short supply" } });
    const r = (await call("GET", `/reminders?status=all&invoice_id=${invoiceId}`, { org: testOrg })).data.items.find((x: any) => x.id === d.data.id);
    expect(r.status).toBe("skipped");
    expect((await call("PATCH", `/invoices/${invoiceId}`, { org: testOrg, body: { action: "reopen" } })).data.state).toBe("open");
  });

  it("imports invoices from a Tally-style CSV (dry run, then for real)", async () => {
    const csv = fixture("fixtures/invoices/import-demo.csv");
    const dry = await call("POST", "/invoices/import?dry_run=true", { org: testOrg, body: { csv } });
    expect(dry.status).toBe(200);
    expect(dry.data.to_create.length).toBeGreaterThan(0);
    const real = await call("POST", "/invoices/import", { org: testOrg, body: { csv } });
    expect(real.status).toBe(201);
    expect(real.data.created).toBe(dry.data.to_create.length);
    expect(real.data.customers_created.length).toBeGreaterThan(0);
    const again = await call("POST", "/invoices/import", { org: testOrg, body: { csv } });
    expect(again.data.created).toBe(0);
    expect(again.data.duplicates.length).toBe(real.data.created);
  });

  it("the daily job queues reminders for due invoices", async () => {
    const q = await call("POST", "/reminders/queue", { org: testOrg });
    expect(q.status).toBe(200);
    expect(q.data.queued).toBeGreaterThanOrEqual(0);
    expect((await call("POST", "/cron/daily", { auth: "wrong" })).status).toBe(401);
    const cron = await call("POST", "/cron/daily", { auth: process.env.CRON_SECRET! });
    expect(cron.status).toBe(200);
  });
});

describe("API keys (for the MCP server)", () => {
  let key = "";
  let keyId = "";

  it("an owner creates a key, which then works and is scoped to its organisation", async () => {
    const r = await call("POST", "/api-keys", { org: testOrg, body: { name: "MCP" } });
    expect(r.status).toBe(201);
    key = r.data.key;
    expect(key).toMatch(/^pu_live_[0-9a-f]{64}$/);
    const inv = await call("GET", "/invoices?limit=200", { auth: key });
    expect(inv.status).toBe(200);
    expect(inv.data.items.every((i: any) => i.org_id === testOrg)).toBe(true);
    keyId = (await call("GET", "/api-keys", { org: testOrg })).data.find((k: any) => k.name === "MCP").id;
  });

  it("a key cannot create keys or use user-only endpoints", async () => {
    expect((await call("POST", "/api-keys", { auth: key, body: { name: "x" } })).status).toBe(403);
    expect((await call("GET", "/me", { auth: key })).status).toBe(403);
  });

  it("a revoked key stops working", async () => {
    expect((await call("DELETE", `/api-keys/${keyId}`, { org: testOrg })).status).toBe(204);
    expect((await call("GET", "/invoices", { auth: key })).status).toBe(401);
  });
});
