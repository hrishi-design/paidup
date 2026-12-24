import { normHeader, parseCsv } from "./csv.js";
import { addDays, parseIndianDate, type ISODate } from "./dates.js";
import { validateGstin } from "./gst.js";
import { toPaise, type Paise } from "./money.js";

/**
 * Import invoices from a CSV: PaidUp's own template, or exports from Zoho Books,
 * Tally and spreadsheets. Columns are matched by common header names.
 */

export interface ImportedInvoice {
  invoiceNumber: string;
  customerName: string;
  customerGstin: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  issueDate: ISODate;
  dueDate: ISODate;
  taxablePaise: Paise;
  totalPaise: Paise;
  /** Already paid (if the export carries a balance column). */
  amountPaidPaise: Paise;
}

export interface ImportResult {
  invoices: ImportedInvoice[];
  errors: { row: number; message: string }[];
  unmappedColumns: string[];
}

const ALIASES = {
  invoiceNumber: ["invoicenumber", "invoiceno", "invoice", "invoiceid", "voucherno", "vouchernumber", "billno", "billnumber"],
  customerName: ["customername", "customer", "partyname", "party", "clientname", "client", "buyer", "buyername"],
  customerGstin: ["customergstin", "gstin", "gstinuin", "partygstin", "buyergstin"],
  customerEmail: ["customeremail", "email", "emailid"],
  customerPhone: ["customerphone", "phone", "mobile", "phonenumber", "mobilenumber", "whatsapp"],
  issueDate: ["issuedate", "invoicedate", "date", "billdate", "voucherdate"],
  dueDate: ["duedate", "paymentduedate"],
  termsDays: ["paymentterms", "termsdays", "creditdays", "creditperiod"],
  taxable: ["taxablevalue", "taxableamount", "subtotal", "amountbeforetax", "netamount"],
  total: ["total", "totalamount", "invoiceamount", "grandtotal", "invoicetotal", "amount", "invoicevalue"],
  balance: ["balance", "balancedue", "outstanding", "amountdue", "pending"],
  paid: ["amountpaid", "paid", "received"],
} as const;

type Field = keyof typeof ALIASES;

export function importInvoicesCsv(csvText: string, opts: { defaultTermsDays?: number } = {}): ImportResult {
  const rows = parseCsv(csvText);
  if (rows.length < 2) return { invoices: [], errors: [{ row: 1, message: "File has no data rows" }], unmappedColumns: [] };
  const headers = rows[0]!.map(normHeader);
  const col = {} as Record<Field, number>;
  const used = new Set<number>();
  for (const field of Object.keys(ALIASES) as Field[]) {
    col[field] = -1;
    for (const alias of ALIASES[field]) {
      const i = headers.indexOf(alias);
      if (i >= 0 && !used.has(i)) { col[field] = i; used.add(i); break; }
    }
  }
  const unmappedColumns = rows[0]!.filter((_, i) => !used.has(i));
  const missing = (["invoiceNumber", "customerName", "issueDate", "total"] as Field[]).filter((f) => col[f] < 0);
  if (missing.length) {
    return { invoices: [], unmappedColumns,
      errors: [{ row: 1, message: `Missing required column(s): ${missing.join(", ")}. See templates/invoices-template.csv.` }] };
  }

  const cell = (r: string[], f: Field) => (col[f] >= 0 ? (r[col[f]] ?? "").trim() : "");
  const invoices: ImportedInvoice[] = [];
  const errors: ImportResult["errors"] = [];
  const seen = new Set<string>();

  rows.slice(1).forEach((r, idx) => {
    const row = idx + 2;
    try {
      const invoiceNumber = cell(r, "invoiceNumber");
      const customerName = cell(r, "customerName");
      if (!invoiceNumber) throw new Error("Invoice number is empty");
      if (!customerName) throw new Error("Customer name is empty");
      if (seen.has(invoiceNumber)) throw new Error(`Duplicate invoice number ${invoiceNumber}`);

      const issueDate = parseIndianDate(cell(r, "issueDate"));
      if (!issueDate) throw new Error(`Unreadable invoice date "${cell(r, "issueDate")}"`);
      let dueDate = cell(r, "dueDate") ? parseIndianDate(cell(r, "dueDate")) : null;
      if (cell(r, "dueDate") && !dueDate) throw new Error(`Unreadable due date "${cell(r, "dueDate")}"`);
      if (!dueDate) {
        const terms = Number.parseInt(cell(r, "termsDays").replace(/\D/g, ""), 10);
        dueDate = addDays(issueDate, Number.isFinite(terms) ? terms : (opts.defaultTermsDays ?? 30));
      }

      const totalPaise = toPaise(cell(r, "total"));
      if (totalPaise <= 0) throw new Error("Total must be more than zero");
      const taxablePaise = cell(r, "taxable") ? toPaise(cell(r, "taxable")) : Math.round(totalPaise / 1.18);

      let amountPaidPaise = 0;
      if (cell(r, "paid")) amountPaidPaise = toPaise(cell(r, "paid"));
      else if (cell(r, "balance")) amountPaidPaise = totalPaise - toPaise(cell(r, "balance"));
      amountPaidPaise = Math.min(Math.max(0, amountPaidPaise), totalPaise);

      const gstin = cell(r, "customerGstin").toUpperCase() || null;
      if (gstin && !validateGstin(gstin).valid) throw new Error(`Invalid GSTIN ${gstin}`);

      invoices.push({
        invoiceNumber, customerName, customerGstin: gstin,
        customerEmail: cell(r, "customerEmail") || null, customerPhone: cell(r, "customerPhone") || null,
        issueDate, dueDate, taxablePaise, totalPaise, amountPaidPaise,
      });
      seen.add(invoiceNumber);
    } catch (e) {
      errors.push({ row, message: (e as Error).message });
    }
  });
  return { invoices, errors, unmappedColumns };
}
