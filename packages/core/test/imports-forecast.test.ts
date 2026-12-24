import { describe, expect, it } from "vitest";
import { cashForecast, customerBehaviour, detectBank, importInvoicesCsv, parseBankStatement } from "../src/index.js";

describe("bank statements", () => {
  it("parses an HDFC-style export with header junk above the table", () => {
    const csv = [
      "HDFC BANK Ltd.,,,,,,",
      "Account No :,50100123456789,,,,,",
      "Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance",
      '02/12/26,UPI-SHREE GANESH TRA-ganesh@okhdfc-412345678901,0000412345678901,02/12/26,,"1,16,000.00","5,16,000.00"',
      "03/12/26,POS 4321 AMAZON,000000,03/12/26,2499.00,,513501.00",
      "*** End of statement ***,,,,,,",
    ].join("\n");
    const s = parseBankStatement(csv);
    expect(s.bank).toBe("hdfc");
    expect(s.transactions).toHaveLength(2);
    expect(s.transactions[0]).toMatchObject({ date: "2026-12-02", creditPaise: 11600000, debitPaise: 0, balancePaise: 51600000 });
    expect(s.transactions[1]).toMatchObject({ creditPaise: 0, debitPaise: 249900 });
  });

  it("parses ICICI and SBI layouts", () => {
    const icici = "S No.,Value Date,Transaction Date,Cheque Number,Transaction Remarks,Withdrawal Amount (INR ),Deposit Amount (INR ),Balance (INR )\n1,05/12/2026,05/12/2026,-,NEFT-ACME RETAIL,0.00,59000.00,159000.00";
    expect(parseBankStatement(icici).transactions[0]).toMatchObject({ date: "2026-12-05", creditPaise: 5900000 });
    const sbi = "Txn Date,Value Date,Description,Ref No./Cheque No.,Debit,Credit,Balance\n7 Dec 2026,7 Dec 2026,BY TRANSFER-NEFT*BLUESTONE,TRF123, ,47200.00,206200.00";
    const s = parseBankStatement(sbi);
    expect(s.bank).toBe("sbi");
    expect(s.transactions[0]).toMatchObject({ date: "2026-12-07", creditPaise: 4720000, reference: "TRF123" });
  });

  it("detects formats from headers", () => {
    expect(detectBank(["Date", "Particulars", "Debit", "Credit"])).toBe("generic");
  });
});

describe("invoice CSV import", () => {
  it("maps Tally/Zoho-style headers and computes paid from balance", () => {
    const csv = [
      "Voucher No,Party Name,Date,Due Date,Taxable Value,Invoice Amount,Balance Due,GSTIN",
      "KP-001,Acme Retail Pvt Ltd,01/11/2026,01/12/2026,\"1,00,000\",\"1,18,000\",\"18,000\",27AAPFU0939F1ZV",
      "KP-002,Bluestone Foods LLP,2026-11-05,,40000,47200,,",
    ].join("\n");
    const r = importInvoicesCsv(csv, { defaultTermsDays: 30 });
    expect(r.errors).toEqual([]);
    expect(r.invoices[0]).toMatchObject({ invoiceNumber: "KP-001", taxablePaise: 10000000, totalPaise: 11800000, amountPaidPaise: 10000000 });
    expect(r.invoices[1]).toMatchObject({ dueDate: "2026-12-05", amountPaidPaise: 0 });
  });

  it("reports row-level problems without failing the whole file", () => {
    const csv = "Invoice Number,Customer,Invoice Date,Total\nA1,X,32/13/2026,100\nA2,Y,01/12/2026,abc\nA3,Z,01/12/2026,500\nA3,Z,01/12/2026,500";
    const r = importInvoicesCsv(csv);
    expect(r.invoices.map((i) => i.invoiceNumber)).toEqual(["A3"]);
    expect(r.errors.map((e) => e.row)).toEqual([2, 3, 5]);
  });

  it("explains missing columns", () => {
    expect(importInvoicesCsv("Foo,Bar\n1,2").errors[0]!.message).toContain("Missing required column");
  });
});

describe("behaviour and forecast", () => {
  it("grades customers from history", () => {
    expect(customerBehaviour([{ dueDate: "2026-10-01", paidDate: "2026-09-28" }, { dueDate: "2026-11-01", paidDate: "2026-11-01" }]).grade).toBe("A");
    expect(customerBehaviour([{ dueDate: "2026-10-01", paidDate: "2026-11-20" }]).grade).toMatch(/[CDE]/);
    expect(customerBehaviour([], 120).label).toBe("High risk");
    expect(customerBehaviour([]).label).toBe("New customer");
  });

  it("forecasts cash using each customer's usual delay", () => {
    const f = cashForecast(
      [
        { id: "a", customerId: "fast", dueDate: "2026-12-28", outstandingPaise: 100 },
        { id: "b", customerId: "slow", dueDate: "2026-12-28", outstandingPaise: 200 },  // + 40 days -> outside 30d
        { id: "c", customerId: "fast", dueDate: "2026-08-01", outstandingPaise: 400 },  // 90+ -> at risk
      ],
      { fast: 0, slow: 40 },
      "2026-12-24",
    );
    expect(f.expectedPaise).toBe(100);
    expect(f.atRiskPaise).toBe(400);
    expect(f.weeks[0]!.invoiceIds).toEqual(["a"]);
  });
});
