import { beforeAll, describe, expect, it } from "vitest";
import { DEMO_ORG, DEMO_USER, ensureOutsider, OUTSIDER, withTx, type Session } from "./helpers.js";

beforeAll(ensureOutsider);

// The outsider user exists (see ensureOutsider) but belongs to no organisation.
async function createOutsider(_s: Session) {}

async function anOpenInvoice(s: Session, where = "true") {
  return s.one(`select id, customer_id, invoice_number, total_paise, taxable_paise, outstanding_paise
                  from public.invoices where org_id = $1 and state = 'open' and payment_status = 'unpaid' and ${where}
                 order by due_date limit 1`, [DEMO_ORG]);
}

describe("row level security", () => {
  it("lets a member see their org's data", async () => {
    await withTx(async (s) => {
      await s.as("authenticated", DEMO_USER);
      expect((await s.one(`select count(*)::int as n from public.invoices`)).n).toBe(150);
      expect((await s.one(`select count(*)::int as n from public.customers`)).n).toBe(25);
      expect((await s.one(`select count(*)::int as n from public.invoice_overview`)).n).toBe(150);
    });
  });

  it("hides everything from a signed-in user of another org", async () => {
    await withTx(async (s) => {
      await createOutsider(s);
      await s.as("authenticated", OUTSIDER);
      expect((await s.one(`select count(*)::int as n from public.invoices`)).n).toBe(0);
      expect((await s.one(`select count(*)::int as n from public.organizations`)).n).toBe(0);
      expect((await s.one(`select count(*)::int as n from public.customer_overview`)).n).toBe(0);
      const err = await s.fails(`insert into public.customers (org_id, name) values ($1, 'Sneaky Co')`, [DEMO_ORG]);
      expect(err).toMatch(/row-level security/);
      expect(await s.fails(`select public.dashboard_summary($1)`, [DEMO_ORG])).toMatch(/Not allowed/);
      expect(await s.fails(`select public.queue_due_reminders()`)).toMatch(/Not allowed/);
      expect(await s.fails(`select * from public.build_reminder((select id from public.invoices limit 1), 'friendly', 'email')`)).toBeTruthy();
    });
  });

  it("gives anonymous visitors nothing", async () => {
    await withTx(async (s) => {
      await s.as("anon");
      expect(await s.fails(`select count(*) from public.invoices`)).toMatch(/permission denied/);
      expect(await s.fails(`select public.dashboard_summary($1)`, [DEMO_ORG])).toMatch(/permission denied/);
    });
  });

  it("lets a new user create their own organisation and become owner", async () => {
    await withTx(async (s) => {
      await createOutsider(s);
      await s.as("authenticated", OUTSIDER);
      const { id } = await s.one(`select public.create_organization('Outsider Exports', '29') as id`);
      const m = await s.one(`select role from public.org_members where org_id = $1 and user_id = $2`, [id, OUTSIDER]);
      expect(m.role).toBe("owner");
      expect((await s.one(`select count(*)::int as n from public.organizations`)).n).toBe(1);
    });
  });
});

describe("record_payment", () => {
  it("settles an invoice paid with TDS deducted and clears its pending reminders", async () => {
    await withTx(async (s) => {
      await s.as("authenticated", DEMO_USER);
      const inv = await anOpenInvoice(s, `exists (select 1 from public.reminders r where r.invoice_id = invoices.id and r.status = 'draft')`);
      const tds = Math.round(Number(inv.taxable_paise) * 0.02);
      const cash = Number(inv.outstanding_paise) - tds;
      await s.query(`select public.record_payment($1, $2, public.today_ist(), $3, $4::jsonb, 'neft', 'UTR123')`,
        [DEMO_ORG, inv.customer_id, cash, JSON.stringify([{ invoice_id: inv.id, amount_paise: cash, tds_paise: tds }])]);
      const after = await s.one(`select payment_status, outstanding_paise::int, tds_paise::int, paid_at from public.invoices where id = $1`, [inv.id]);
      expect(after).toMatchObject({ payment_status: "paid", outstanding_paise: 0, tds_paise: tds });
      const drafts = await s.one(`select count(*)::int as n from public.reminders where invoice_id = $1 and status = 'draft'`, [inv.id]);
      expect(drafts.n).toBe(0);
      const log = await s.query(`select kind from public.activity_log where invoice_id = $1 and created_at > now() - interval '1 minute'`, [inv.id]);
      expect(log.map((l) => l.kind)).toEqual(expect.arrayContaining(["payment.recorded", "invoice.paid"]));
    });
  });

  it("records a part payment", async () => {
    await withTx(async (s) => {
      await s.as("authenticated", DEMO_USER);
      const inv = await anOpenInvoice(s);
      await s.query(`select public.record_payment($1, $2, public.today_ist(), 100000, $3::jsonb)`,
        [DEMO_ORG, inv.customer_id, JSON.stringify([{ invoice_id: inv.id, amount_paise: 100000 }])]);
      const after = await s.one(`select payment_status, outstanding_paise::bigint as o from public.invoices where id = $1`, [inv.id]);
      expect(after.payment_status).toBe("partially_paid");
      expect(Number(after.o)).toBe(Number(inv.outstanding_paise) - 100000);
    });
  });

  it("rejects over-allocation, wrong customers and allocations above the payment", async () => {
    await withTx(async (s) => {
      await s.as("authenticated", DEMO_USER);
      const inv = await anOpenInvoice(s);
      const tooMuch = Number(inv.outstanding_paise) + 100;
      expect(await s.fails(`select public.record_payment($1, $2, public.today_ist(), $3, $4::jsonb)`,
        [DEMO_ORG, inv.customer_id, tooMuch, JSON.stringify([{ invoice_id: inv.id, amount_paise: tooMuch }])])).toMatch(/more than the/);
      const other = await s.one(`select id from public.customers where org_id = $1 and id <> $2 limit 1`, [DEMO_ORG, inv.customer_id]);
      expect(await s.fails(`select public.record_payment($1, $2, public.today_ist(), 1000, $3::jsonb)`,
        [DEMO_ORG, other.id, JSON.stringify([{ invoice_id: inv.id, amount_paise: 1000 }])])).toMatch(/different customer/);
      expect(await s.fails(`select public.record_payment($1, $2, public.today_ist(), 1000, $3::jsonb)`,
        [DEMO_ORG, inv.customer_id, JSON.stringify([{ invoice_id: inv.id, amount_paise: 5000 }])])).toMatch(/payment is only/);
    });
  });

  it("frees the bank transaction again when a payment is deleted", async () => {
    await withTx(async (s) => {
      await s.as("authenticated", DEMO_USER);
      const inv = await anOpenInvoice(s);
      const txn = await s.one(`select id from public.bank_transactions where org_id = $1 limit 1`, [DEMO_ORG]);
      const { pid } = await s.one(`select public.record_payment($1, $2, public.today_ist(), 1000, $3::jsonb, 'upi', null, $4) as pid`,
        [DEMO_ORG, inv.customer_id, JSON.stringify([{ invoice_id: inv.id, amount_paise: 1000 }]), txn.id]);
      expect((await s.one(`select status from public.bank_transactions where id = $1`, [txn.id])).status).toBe("matched");
      await s.query(`delete from public.payments where id = $1`, [pid]);
      expect((await s.one(`select status from public.bank_transactions where id = $1`, [txn.id])).status).toBe("unmatched");
      expect((await s.one(`select payment_status from public.invoices where id = $1`, [inv.id])).payment_status).toBe("unpaid");
    });
  });
});

describe("reminders", () => {
  it("queues nothing twice on the same day", async () => {
    await withTx(async (s) => {
      await s.as("authenticated", DEMO_USER);
      expect((await s.one(`select public.queue_due_reminders(public.today_ist(), $1) as n`, [DEMO_ORG])).n).toBe(0);
    });
  });

  it("escalates: a week later, older drafts are superseded by firmer ones", async () => {
    await withTx(async (s) => {
      await s.as("authenticated", DEMO_USER);
      const queued = (await s.one(`select public.queue_due_reminders(public.today_ist() + 8, $1) as n`, [DEMO_ORG])).n;
      expect(queued).toBeGreaterThan(0);
      const skipped = await s.one(`select count(*)::int as n from public.reminders where org_id = $1 and error = 'Superseded by a later reminder'`, [DEMO_ORG]);
      expect(skipped.n).toBeGreaterThan(0);
    });
  });

  it("drafts readable messages with Indian formatting, in English and Hindi", async () => {
    await withTx(async (s) => {
      await s.as("authenticated", DEMO_USER);
      const r = await s.one(`select subject, body, recipient from public.reminders where org_id = $1 and status = 'draft' and channel = 'email' and tone = 'final' limit 1`, [DEMO_ORG]);
      expect(r.subject).toMatch(/^Final reminder: Invoice KP\//);
      expect(r.body).toMatch(/₹[\d,]+/);
      expect(r.body).toContain("Section 16 of the MSMED Act");
      expect(r.body).toContain("Payment details: Demo Bank");
      expect(r.body).not.toMatch(/\{\{/);
      expect(r.recipient).toMatch(/\.example$/);

      await s.query(`update public.organizations set reminder_language = 'hi' where id = $1`, [DEMO_ORG]);
      const inv = await anOpenInvoice(s);
      const hi = await s.one(`select subject, body from public.build_reminder($1, 'firm', 'whatsapp')`, [inv.id]);
      expect(hi.body).toContain("बकाया");
    });
  });
});

describe("dashboard and api keys", () => {
  it("summarises receivables consistently with the invoices", async () => {
    await withTx(async (s) => {
      await s.as("authenticated", DEMO_USER);
      const { d } = await s.one(`select public.dashboard_summary($1) as d`, [DEMO_ORG]);
      const { total } = await s.one(`select sum(outstanding_paise)::bigint as total from public.invoices where org_id = $1 and state = 'open'`, [DEMO_ORG]);
      expect(d.total_outstanding_paise).toBe(Number(total));
      const bucketSum = Object.values(d.ageing as Record<string, { amount_paise: number }>).reduce((a, b) => a + b.amount_paise, 0);
      expect(bucketSum).toBe(d.total_outstanding_paise);
      expect(d.top_debtors.length).toBe(5);
    });
  });

  it("creates API keys for owners, resolves them only for the server", async () => {
    await withTx(async (s) => {
      await s.as("authenticated", DEMO_USER);
      const { key } = await s.one(`select public.create_api_key($1, 'Claude Desktop') as key`, [DEMO_ORG]);
      expect(key).toMatch(/^pu_live_[0-9a-f]{64}$/);
      const stored = await s.one(`select key_hash, prefix from public.api_keys where org_id = $1`, [DEMO_ORG]);
      expect(stored.key_hash).not.toContain(key);
      expect(await s.fails(`select public.resolve_api_key($1)`, [key])).toMatch(/permission denied/);
      await s.as("service_role");
      expect((await s.one(`select public.resolve_api_key($1) as org`, [key])).org).toBe(DEMO_ORG);
      expect((await s.one(`select public.resolve_api_key('pu_live_wrong') as org`)).org).toBeNull();
    });
  });
});
