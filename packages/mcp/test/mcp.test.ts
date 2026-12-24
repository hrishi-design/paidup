/**
 * Drives the MCP server through a real MCP client. The API client's fetch is routed
 * in-process to the PaidUp Hono app, which talks to the Supabase project in
 * apps/web/.env.local, using the demo organisation (nothing is ever sent from it).
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { app } from "../../../apps/web/server/app";
import { createApi } from "../src/api";
import { createServer } from "../src/server";

const BASE = "http://paidup.test";
const appFetch = (url: string, init?: RequestInit) => Promise.resolve(app.request(url, init));
let client: Client;

async function tool(name: string, args: Record<string, unknown> = {}) {
  const r: any = await client.callTool({ name, arguments: args });
  return { text: r.content.map((c: any) => c.text).join("\n") as string, isError: Boolean(r.isError) };
}

beforeAll(async () => {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const { data, error } = await sb.auth.signInWithPassword({ email: "demo@paidup.example", password: "paidup-demo-2026" });
  if (error) throw error;
  const res = await app.request(`${BASE}/api/v1/api-keys`, {
    method: "POST",
    headers: { authorization: `Bearer ${data.session!.access_token}`, "content-type": "application/json" },
    body: JSON.stringify({ name: "MCP test" }),
  });
  const { key } = (await res.json()) as { key: string };

  const server = createServer(createApi({ baseUrl: BASE, apiKey: key, fetch: appFetch }));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
});

describe("PaidUp MCP server", () => {
  it("lists its tools with sensible hints", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toHaveLength(18);
    expect(names).toContain("send_reminders");
    expect(tools.find((t) => t.name === "send_reminders")!.annotations?.openWorldHint).toBe(true);
    expect(tools.find((t) => t.name === "paidup_overview")!.annotations?.readOnlyHint).toBe(true);
  });

  it("gives an overview in rupees", async () => {
    const r = await tool("paidup_overview");
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/Outstanding ₹[\d,]+/);
    expect(r.text).toContain("Top debtors");
  });

  it("lists overdue invoices and reads one by invoice number", async () => {
    const list = await tool("list_invoices", { status: "overdue", sort: "overdue", limit: 5 });
    expect(list.text).toContain("days overdue");
    const number = list.text.match(/KP\/\d{2}-\d{2}\/\d{4}/)![0];
    const one = await tool("get_invoice", { invoice: number });
    expect(one.text).toContain(number);
    expect(one.text).toContain("MSME interest:");
  });

  it("works out MSME interest", async () => {
    const list = await tool("list_invoices", { status: "overdue", sort: "overdue", limit: 1 });
    const r = await tool("msme_interest", { invoice: list.text.match(/KP\/\d{2}-\d{2}\/\d{4}/)![0] });
    expect(r.text).toMatch(/₹[\d,.]+ interest/);
  });

  it("finds customers by name and explains unknown ones", async () => {
    const list = await tool("list_customers", { has_overdue: true, limit: 5 });
    expect(list.text).toMatch(/grade [A-E]/);
    const statement = await tool("customer_statement", { customer: "Indus Hardware Stores" });
    expect(statement.text).toContain("Total outstanding");
    expect(statement.text).not.toContain("wa.me"); // demo mode
    const missing = await tool("get_customer", { customer: "Nobody Pvt Ltd" });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("No customer matches");
  });

  it("shows drafts, rewrites one, and sends in demo mode without contacting anyone", async () => {
    const drafts = await tool("list_reminder_drafts", { limit: 3 });
    expect(drafts.text).toContain("awaiting approval");
    const [first, second] = [...drafts.text.matchAll(/Reminder ([0-9a-f-]{36})/g)].map((m) => m[1]!);
    const rewritten = await tool("rewrite_reminder", { reminder_id: second, tone: "firm" });
    expect(rewritten.text).toContain("· firm ·");
    const sent = await tool("send_reminders", { reminder_ids: [first] });
    expect(sent.text).toContain("demo, nothing sent");
    const again = await tool("send_reminders", { reminder_ids: [first] });
    expect(again.text).toContain("were not drafts");
  });

  it("drafts a reminder for one invoice on request", async () => {
    const list = await tool("list_invoices", { status: "overdue", limit: 1 });
    const r = await tool("remind_now", { invoice: list.text.match(/KP\/\d{2}-\d{2}\/\d{4}/)![0], channel: "email" });
    expect(r.text).toContain("Draft created (not sent)");
  });

  it("records a payment oldest-first and refuses an overpayment", async () => {
    const ok = await tool("record_payment", { customer: "Indus Hardware Stores", amount_rupees: 1000, method: "upi" });
    expect(ok.isError).toBe(false);
    expect(ok.text).toContain("applied to 1 invoice(s)");
    const tooMuch = await tool("record_payment", { customer: "Indus Hardware Stores", amount_rupees: 99_99_99_999 });
    expect(tooMuch.isError).toBe(true);
    expect(tooMuch.text).toContain("is more than");
  });

  it("lists unmatched bank credits and confirms a suggestion", async () => {
    const list = await tool("list_unmatched_bank_credits");
    expect(list.text).toContain("[0]");
    const id = list.text.match(/\| id ([0-9a-f-]{36})\n\s+\[0\] high/)?.[1];
    expect(id).toBeDefined();
    const r = await tool("confirm_bank_match", { transaction_id: id, suggestion: 0 });
    expect(r.text).toContain("Matched");
  });

  it("forecasts cash week by week", async () => {
    const r = await tool("cash_forecast", { days: 28 });
    expect(r.text.match(/week of/g)).toHaveLength(4);
  });

  it("snoozes an invoice", async () => {
    const list = await tool("list_invoices", { status: "overdue", limit: 1 });
    const r = await tool("update_invoice", { invoice: list.text.match(/KP\/\d{2}-\d{2}\/\d{4}/)![0], action: "snooze", until: "2099-01-01" });
    expect(r.text).toContain("snoozed until");
  });
});
