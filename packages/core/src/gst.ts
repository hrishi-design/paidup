import { percentOf, type Paise } from "./money.js";

/** GST state codes (first two digits of a GSTIN). */
export const GST_STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh",
  "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh",
  "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur",
  "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal",
  "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat",
  "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka",
  "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry",
  "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
  "97": "Other Territory",
};

const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** The 15th character of a GSTIN is a mod-36 checksum of the first 14. */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const value = CHARS.indexOf(first14[i]!);
    if (value < 0) throw new Error(`Invalid GSTIN character: ${first14[i]}`);
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36]!;
}

export interface GstinCheck {
  valid: boolean;
  stateCode?: string;
  stateName?: string;
  pan?: string;
  reason?: string;
}

export function validateGstin(input: string): GstinCheck {
  const g = input.trim().toUpperCase();
  if (!GSTIN_PATTERN.test(g)) return { valid: false, reason: "GSTIN must be 15 characters in the format 22AAAAA0000A1Z5" };
  const stateCode = g.slice(0, 2);
  if (!GST_STATES[stateCode]) return { valid: false, reason: `Unknown state code ${stateCode}` };
  if (gstinCheckChar(g.slice(0, 14)) !== g[14]) return { valid: false, reason: "Checksum digit does not match" };
  return { valid: true, stateCode, stateName: GST_STATES[stateCode], pan: g.slice(2, 12) };
}

export interface TaxSplit {
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
  total: Paise;
}

/**
 * Split GST on a taxable value. Same state -> CGST + SGST (half each); different
 * state -> IGST. Place of supply is taken as the buyer's state, which is right
 * for the B2B goods and services PaidUp's users typically invoice.
 */
export function splitGst(taxable: Paise, ratePercent: number, sellerState: string, buyerState: string): TaxSplit {
  if (sellerState === buyerState) {
    const half = percentOf(taxable, ratePercent / 2);
    return { cgst: half, sgst: half, igst: 0, total: taxable + 2 * half };
  }
  const igst = percentOf(taxable, ratePercent);
  return { cgst: 0, sgst: 0, igst, total: taxable + igst };
}

export const GST_RATES = [0, 5, 12, 18, 28] as const;
