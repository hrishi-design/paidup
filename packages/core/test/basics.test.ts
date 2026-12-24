import { describe, expect, it } from "vitest";
import {
  addDays, ageingBucket, ageingSummary, daysBetween, dso, formatINR, formatINRCompact, gstinCheckChar,
  parseCsv, parseIndianDate, splitGst, toCsv, toPaise, validateGstin, todayIST,
} from "../src/index.js";

describe("dates", () => {
  it("parses the formats Indian tools export", () => {
    expect(parseIndianDate("2026-12-24")).toBe("2026-12-24");
    expect(parseIndianDate("24/12/2026")).toBe("2026-12-24");
    expect(parseIndianDate("24-12-26")).toBe("2026-12-24");
    expect(parseIndianDate("4 Dec 2026")).toBe("2026-12-04");
    expect(parseIndianDate("04-Dec-2026")).toBe("2026-12-04");
    expect(parseIndianDate("31/02/2026")).toBeNull();
    expect(parseIndianDate("nonsense")).toBeNull();
  });
  it("does day maths across months and years", () => {
    expect(daysBetween("2026-12-20", "2027-01-04")).toBe(15);
    expect(addDays("2026-02-27", 2)).toBe("2026-03-01");
  });
  it("computes today in IST", () => {
    expect(todayIST(new Date("2026-12-24T20:00:00Z"))).toBe("2026-12-25");
    expect(todayIST(new Date("2026-12-24T10:00:00Z"))).toBe("2026-12-24");
  });
});

describe("money", () => {
  it("parses Indian-formatted amounts to paise", () => {
    expect(toPaise("1,18,000.50")).toBe(11800050);
    expect(toPaise("₹ 45,000")).toBe(4500000);
    expect(toPaise("Rs. 999")).toBe(99900);
    expect(toPaise(0.1 + 0.2)).toBe(30);
    expect(() => toPaise("abc")).toThrow();
  });
  it("formats with lakh/crore grouping", () => {
    expect(formatINR(11800000)).toBe("₹1,18,000");
    expect(formatINRCompact(8_10_00_000_00)).toBe("₹8.1 Cr");
    expect(formatINRCompact(3_83_000_00)).toBe("₹3.8 L");
    expect(formatINRCompact(45_500_00)).toBe("₹45.5K");
  });
});

describe("gst", () => {
  it("validates a well-known sample GSTIN", () => {
    const r = validateGstin("27AAPFU0939F1ZV");
    expect(r.valid).toBe(true);
    expect(r.stateName).toBe("Maharashtra");
    expect(r.pan).toBe("AAPFU0939F");
  });
  it("rejects bad checksums, formats and states", () => {
    expect(validateGstin("27AAPFU0939F1ZA").valid).toBe(false);
    expect(validateGstin("27AAPFU0939F").valid).toBe(false);
    expect(validateGstin("99AAPFU0939F1Z" + gstinCheckChar("99AAPFU0939F1Z")).valid).toBe(false);
  });
  it("splits CGST/SGST within a state and IGST across states", () => {
    expect(splitGst(10000000, 18, "27", "27")).toEqual({ cgst: 900000, sgst: 900000, igst: 0, total: 11800000 });
    expect(splitGst(10000000, 18, "27", "29")).toEqual({ cgst: 0, sgst: 0, igst: 1800000, total: 11800000 });
  });
});

describe("csv", () => {
  it("handles quotes, commas, CRLF and BOM", () => {
    const rows = parseCsv('\uFEFFa,b\r\n"Shree, Ganesh","say ""hi"""\r\n\r\n');
    expect(rows).toEqual([["a", "b"], ["Shree, Ganesh", 'say "hi"']]);
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
});

describe("ageing", () => {
  it("buckets by days past due", () => {
    expect(ageingBucket("2026-12-24", "2026-12-24")).toBe("current");
    expect(ageingBucket("2026-12-01", "2026-12-24")).toBe("1-30");
    expect(ageingBucket("2026-11-01", "2026-12-24")).toBe("31-60");
    expect(ageingBucket("2026-10-01", "2026-12-24")).toBe("61-90");
    expect(ageingBucket("2026-09-01", "2026-12-24")).toBe("90+");
  });
  it("summarises outstanding and overdue", () => {
    const s = ageingSummary([
      { dueDate: "2026-12-30", outstandingPaise: 100 },
      { dueDate: "2026-12-01", outstandingPaise: 200 },
      { dueDate: "2026-08-01", outstandingPaise: 300 },
      { dueDate: "2026-08-01", outstandingPaise: 0 },
    ], "2026-12-24");
    expect(s.totalOutstandingPaise).toBe(600);
    expect(s.totalOverduePaise).toBe(500);
    expect(s["90+"]).toEqual({ count: 1, amountPaise: 300 });
  });
  it("computes DSO", () => {
    expect(dso(5_00_000, 15_00_000, 90)).toBe(30);
    expect(dso(100, 0, 90)).toBe(0);
  });
});
