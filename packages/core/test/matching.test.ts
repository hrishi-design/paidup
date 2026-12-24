import { describe, expect, it } from "vitest";
import { nameScore, suggestMatches, type OpenInvoice } from "../src/index.js";

function inv(p: Partial<OpenInvoice> & { id: string; totalPaise: number }): OpenInvoice {
  return {
    invoiceNumber: p.id.toUpperCase(), customerId: "c1", customerName: "Shree Ganesh Traders",
    issueDate: "2026-10-01", dueDate: "2026-10-31",
    taxablePaise: Math.round(p.totalPaise / 1.18), outstandingPaise: p.totalPaise, ...p,
  };
}

const invoices: OpenInvoice[] = [
  inv({ id: "inv-101", totalPaise: 11800000, dueDate: "2026-10-31" }),          // ₹1,18,000 (taxable 1,00,000)
  inv({ id: "inv-102", totalPaise: 5900000, dueDate: "2026-11-15" }),           // ₹59,000
  inv({ id: "inv-103", totalPaise: 2360000, dueDate: "2026-11-30" }),           // ₹23,600
  inv({ id: "inv-201", totalPaise: 11800000, customerId: "c2", customerName: "Acme Retail Pvt Ltd" }),
  inv({ id: "inv-301", totalPaise: 4720000, customerId: "c3", customerName: "Bluestone Foods LLP" }),
];

describe("nameScore", () => {
  it("matches truncated names in UPI narrations", () => {
    expect(nameScore("UPI/CR/412345678901/SHREE GANESH TRA/HDFC/payment", "Shree Ganesh Traders")).toBeGreaterThan(0.9);
  });
  it("ignores bank noise and company suffixes", () => {
    expect(nameScore("NEFT-HDFC0000123-ACME RETAIL PRIVATE LIMITED-INV", "Acme Retail Pvt Ltd")).toBe(1);
    expect(nameScore("NEFT-HDFC0000123-SOMEONE ELSE", "Acme Retail Pvt Ltd")).toBe(0);
  });
  it("does not trust generic words alone", () => {
    expect(nameScore("UPI/CR/1/KRISHNA TRADERS", "Shree Ganesh Traders")).toBeLessThan(0.2);
  });
});

describe("suggestMatches", () => {
  it("matches exact amount + name with high confidence", () => {
    const [top] = suggestMatches({ date: "2026-12-20", amountPaise: 5900000, narration: "UPI/CR/4123/SHREE GANESH TRA/ICIC" }, invoices);
    expect(top!.allocations).toEqual([{ invoiceId: "inv-102", invoiceNumber: "INV-102", amountPaise: 5900000, tdsPaise: 0 }]);
    expect(top!.confidence).toBe("high");
  });

  it("recognises a payment with 2% TDS deducted on the taxable value", () => {
    // ₹1,18,000 invoice, taxable ₹1,00,000, 2% TDS = ₹2,000 -> ₹1,16,000 received
    const [top] = suggestMatches({ date: "2026-12-20", amountPaise: 11600000, narration: "NEFT SHREE GANESH TRADERS" }, invoices);
    expect(top!.allocations[0]).toMatchObject({ invoiceId: "inv-101", amountPaise: 11600000, tdsPaise: 200000 });
    expect(top!.reasons[0]).toContain("2% TDS");
    expect(top!.confidence).toBe("high");
  });

  it("finds one transfer that pays two invoices", () => {
    const [top] = suggestMatches({ date: "2026-12-20", amountPaise: 5900000 + 2360000, narration: "IMPS/SHREE GANESH" }, invoices);
    expect(top!.allocations.map((a) => a.invoiceId).sort()).toEqual(["inv-102", "inv-103"]);
  });

  it("uses the name to break ties between equal amounts at different customers", () => {
    const [top] = suggestMatches({ date: "2026-12-20", amountPaise: 11800000, narration: "RTGS/ACME RETAIL PVT LTD" }, invoices);
    expect(top!.customerId).toBe("c2");
  });

  it("uses an invoice number in the narration", () => {
    const [top] = suggestMatches({ date: "2026-12-20", amountPaise: 4720000, narration: "NEFT/BSF/INV301 payment" }, invoices);
    expect(top!.allocations[0]!.invoiceId).toBe("inv-301");
    expect(top!.reasons).toContain("Invoice number appears in the narration");
  });

  it("suggests a part payment against the oldest invoice, with low confidence", () => {
    const [top] = suggestMatches({ date: "2026-12-20", amountPaise: 5000000, narration: "UPI/SHREE GANESH TRA" }, invoices);
    expect(top!.allocations).toEqual([{ invoiceId: "inv-101", invoiceNumber: "INV-101", amountPaise: 5000000, tdsPaise: 0 }]);
    expect(top!.confidence).not.toBe("high");
  });

  it("returns nothing useful for an unrelated credit", () => {
    const res = suggestMatches({ date: "2026-12-20", amountPaise: 123456, narration: "INTEREST CREDIT" }, invoices);
    expect(res).toEqual([]);
  });
});
