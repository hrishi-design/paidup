import { describe, expect, it } from "vitest";
import {
  dueStep, msmeAppointedDay, msmeInterest, normaliseIndianMobile, renderTemplate, templateVars, toneForStep, whatsappLink,
} from "../src/index.js";

describe("reminder schedule", () => {
  const schedule = [-3, 0, 7, 15, 30];
  it("fires nothing before the first step", () => {
    expect(dueStep(schedule, "2026-12-31", "2026-12-24", [])).toBeNull();
  });
  it("fires the step whose day has arrived", () => {
    expect(dueStep(schedule, "2026-12-27", "2026-12-24", [])).toBe(-3);
    expect(dueStep(schedule, "2026-12-24", "2026-12-24", [-3])).toBe(0);
  });
  it("only sends the latest missed step, never a burst", () => {
    expect(dueStep(schedule, "2026-12-01", "2026-12-24", [])).toBe(15);
  });
  it("does not repeat a step", () => {
    expect(dueStep(schedule, "2026-12-01", "2026-12-24", [15])).toBeNull();
  });
  it("keeps nudging every 15 days after the last step", () => {
    expect(dueStep(schedule, "2026-10-01", "2026-12-24", [30])).toBe(75); // 84 days late
    expect(dueStep(schedule, "2026-11-20", "2026-12-24", [])).toBe(30);   // 34 days late
  });
  it("escalates tone", () => {
    expect([-3, 0, 7, 15, 30].map(toneForStep)).toEqual(["friendly", "friendly", "friendly", "firm", "final"]);
  });
});

describe("templates", () => {
  const vars = templateVars({
    customerName: "Shree Ganesh Traders", invoiceNumber: "KP/26-27/0042", outstandingPaise: 11800000,
    dueDate: "2026-12-01", asOf: "2026-12-24", companyName: "Kaveri Packaging",
  });
  it("fills placeholders and falls back to the customer name", () => {
    const out = renderTemplate("Dear {{contact_name}},\n{{invoice_number}} for {{amount}} is {{days_overdue}} days overdue.", vars);
    expect(out).toBe("Dear Shree Ganesh Traders,\nKP/26-27/0042 for ₹1,18,000 is 23 days overdue.");
  });
  it("drops lines whose only content is an empty placeholder", () => {
    const out = renderTemplate("Hello\n{{interest_line}}\nThanks", vars);
    expect(out).toBe("Hello\nThanks");
  });
});

describe("whatsapp", () => {
  it("normalises Indian mobiles", () => {
    expect(normaliseIndianMobile("+91 98765 43210")).toBe("919876543210");
    expect(normaliseIndianMobile("09876543210")).toBe("919876543210");
    expect(normaliseIndianMobile("12345")).toBeNull();
  });
  it("builds a click-to-chat link", () => {
    expect(whatsappLink("9876543210", "Hi there")).toBe("https://wa.me/919876543210?text=Hi%20there");
  });
});

describe("MSME interest (Section 15/16, MSMED Act)", () => {
  const base = { outstandingPaise: 10000000, invoiceDate: "2026-09-01", rbiBankRatePercent: 6.25,
    supplierCategory: "micro" as const, udyamRegistered: true };

  it("caps the credit period at 45 days and defaults to 15", () => {
    expect(msmeAppointedDay("2026-09-01", 90)).toBe("2026-10-16");
    expect(msmeAppointedDay("2026-09-01", 30)).toBe("2026-10-01");
    expect(msmeAppointedDay("2026-09-01", null)).toBe("2026-09-16");
  });
  it("charges nothing before the appointed day", () => {
    const r = msmeInterest({ ...base, agreedTermsDays: 45, asOf: "2026-10-10" });
    expect(r.interestPaise).toBe(0);
    expect(r.eligible).toBe(true);
  });
  it("compounds monthly at 3x the bank rate", () => {
    // 365/12 days late = exactly one month at 18.75%/12 = 1.5625%
    const r = msmeInterest({ ...base, agreedTermsDays: 30, asOf: "2026-10-31", outstandingPaise: 10000000 });
    expect(r.annualRatePercent).toBe(18.75);
    expect(r.daysLate).toBe(30);
    // 30 days = 0.9863 months -> ~1.541% simple on part month
    expect(r.interestPaise).toBeGreaterThan(150000);
    expect(r.interestPaise).toBeLessThan(156250);
  });
  it("compounds: 6 months late is more than 6x one month's simple interest", () => {
    const r = msmeInterest({ ...base, agreedTermsDays: 0, invoiceDate: "2026-01-01", asOf: "2026-07-02" });
    const simple = 10000000 * 0.015625 * (r.daysLate / (365 / 12));
    expect(r.interestPaise).toBeGreaterThan(simple);
  });
  it("is not available to medium enterprises or unregistered suppliers", () => {
    expect(msmeInterest({ ...base, supplierCategory: "medium", asOf: "2026-12-24" }).eligible).toBe(false);
    expect(msmeInterest({ ...base, udyamRegistered: false, asOf: "2026-12-24" }).eligible).toBe(false);
  });
});
