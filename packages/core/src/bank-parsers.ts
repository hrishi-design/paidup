import { normHeader, parseCsv } from "./csv.js";
import { parseIndianDate, type ISODate } from "./dates.js";
import { toPaise, type Paise } from "./money.js";

/**
 * Parse bank statement CSV exports into one normalised shape.
 * Layouts follow the column headers these banks commonly use in their
 * net-banking CSV/Excel exports; banks change them from time to time, so
 * detection works on header aliases rather than exact positions.
 */

export type BankFormat = "hdfc" | "icici" | "sbi" | "generic";

export interface BankTransaction {
  date: ISODate;
  narration: string;
  reference: string | null;
  creditPaise: Paise;
  debitPaise: Paise;
  balancePaise: Paise | null;
}

export interface ParsedStatement {
  bank: BankFormat;
  transactions: BankTransaction[];
  /** Rows that looked like transactions but could not be read. */
  errors: { row: number; message: string }[];
}

interface Layout {
  date: string[];
  narration: string[];
  reference: string[];
  debit: string[];
  credit: string[];
  balance: string[];
}

const LAYOUTS: Record<BankFormat, Layout> = {
  hdfc: {
    date: ["date"], narration: ["narration"], reference: ["chqrefno", "refno"],
    debit: ["withdrawalamt", "withdrawalamount"], credit: ["depositamt", "depositamount"], balance: ["closingbalance"],
  },
  icici: {
    date: ["transactiondate", "valuedate"], narration: ["transactionremarks", "remarks"], reference: ["chequenumber"],
    debit: ["withdrawalamountinr", "withdrawalamount"], credit: ["depositamountinr", "depositamount"], balance: ["balanceinr", "balance"],
  },
  sbi: {
    date: ["txndate"], narration: ["description"], reference: ["refnochequeno", "refno"],
    debit: ["debit"], credit: ["credit"], balance: ["balance"],
  },
  generic: {
    date: ["date", "txndate", "transactiondate", "valuedate"],
    narration: ["narration", "description", "particulars", "remarks", "transactionremarks"],
    reference: ["reference", "refno", "chqrefno", "utr"],
    debit: ["debit", "withdrawal", "withdrawalamt", "dr"], credit: ["credit", "deposit", "depositamt", "cr"],
    balance: ["balance", "closingbalance"],
  },
};

function findCol(headers: string[], aliases: string[]): number {
  for (const a of aliases) {
    const i = headers.indexOf(a);
    if (i >= 0) return i;
  }
  return -1;
}

export function detectBank(headerRow: string[]): BankFormat {
  const h = headerRow.map(normHeader);
  if (h.includes("narration") && h.some((x) => x.startsWith("depositamt"))) return "hdfc";
  if (h.includes("transactionremarks")) return "icici";
  if (h.includes("txndate") && h.includes("description")) return "sbi";
  return "generic";
}

/** Banks put a few lines of account details above the table; find the real header row. */
function findHeaderRow(rows: string[][]): number {
  return rows.findIndex((r) => {
    const h = r.map(normHeader);
    const hasDate = h.some((x) => x.includes("date"));
    const hasAmount = h.some((x) => /credit|deposit|withdrawal|debit/.test(x));
    return hasDate && hasAmount;
  });
}

function amount(cell: string | undefined): Paise {
  if (!cell) return 0;
  const c = cell.trim();
  if (c === "" || c === "-" || c === "0" || c === "0.00") return 0;
  return Math.abs(toPaise(c.replace(/\s*(Cr|Dr)\.?$/i, "")));
}

export function parseBankStatement(csvText: string, force?: BankFormat): ParsedStatement {
  const rows = parseCsv(csvText);
  const headerIdx = findHeaderRow(rows);
  if (headerIdx < 0) throw new Error("Could not find the header row. Expected columns like Date, Narration, Deposit/Credit.");
  const headerRow = rows[headerIdx]!;
  const bank = force ?? detectBank(headerRow);
  const headers = headerRow.map(normHeader);
  const L = LAYOUTS[bank];
  const col = {
    date: findCol(headers, L.date), narration: findCol(headers, L.narration), reference: findCol(headers, L.reference),
    debit: findCol(headers, L.debit), credit: findCol(headers, L.credit), balance: findCol(headers, L.balance),
  };
  if (col.date < 0 || col.narration < 0 || col.credit < 0) {
    throw new Error(`Missing required columns for ${bank.toUpperCase()} format (date, narration, credit).`);
  }

  const transactions: BankTransaction[] = [];
  const errors: ParsedStatement["errors"] = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i]!;
    const rawDate = r[col.date]?.trim() ?? "";
    // Footer lines ("Statement Summary", "****") have no parseable date: skip quietly.
    if (!/\d/.test(rawDate)) continue;
    const date = parseIndianDate(rawDate);
    if (!date) { errors.push({ row: i + 1, message: `Unreadable date "${rawDate}"` }); continue; }
    try {
      transactions.push({
        date,
        narration: (r[col.narration] ?? "").trim(),
        reference: col.reference >= 0 ? (r[col.reference]?.trim() || null) : null,
        creditPaise: amount(r[col.credit]),
        debitPaise: col.debit >= 0 ? amount(r[col.debit]) : 0,
        balancePaise: col.balance >= 0 && r[col.balance]?.trim() ? amount(r[col.balance]) : null,
      });
    } catch (e) {
      errors.push({ row: i + 1, message: (e as Error).message });
    }
  }
  return { bank, transactions, errors };
}
