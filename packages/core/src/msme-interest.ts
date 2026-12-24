import { addDays, daysBetween, formatIndianDate, type ISODate } from "./dates";
import type { Paise } from "./money";

/**
 * Interest a buyer owes a micro or small supplier for late payment under the
 * MSMED Act, 2006.
 *
 * - Section 15: the buyer must pay by the agreed date, and the agreed credit
 *   period cannot exceed 45 days from acceptance. With no written agreement,
 *   payment is due within 15 days of acceptance (the "appointed day").
 * - Section 16: after that, the buyer owes compound interest with monthly rests
 *   at three times the bank rate notified by the Reserve Bank of India.
 *
 * Simplifications (shown to the user, and this is not legal advice):
 * - The invoice date is used as the day of acceptance.
 * - Months are 365/12 days; whole months compound and the part month is simple.
 * - Only micro and small enterprises are covered (not medium), and the supplier
 *   must be registered on Udyam.
 *
 * The RBI bank rate changes with monetary policy. It is a setting, never hard-coded:
 * check https://www.rbi.org.in before relying on the figure.
 */

export type EnterpriseCategory = "micro" | "small" | "medium" | "none";

export interface MsmeInterestInput {
  outstandingPaise: Paise;
  invoiceDate: ISODate;
  /** Agreed credit period in days, if there is a written agreement. */
  agreedTermsDays?: number | null;
  asOf: ISODate;
  /** RBI bank rate in percent, e.g. 6.25 */
  rbiBankRatePercent: number;
  supplierCategory: EnterpriseCategory;
  udyamRegistered: boolean;
}

export interface MsmeInterestResult {
  eligible: boolean;
  ineligibleReason?: string;
  /** Last day the buyer could pay without interest under Section 15. */
  appointedDay: ISODate;
  daysLate: number;
  annualRatePercent: number;
  interestPaise: Paise;
  /** Plain-English explanation suitable for showing to the user. */
  explanation: string;
}

export const MSME_MAX_CREDIT_DAYS = 45;
export const MSME_DEFAULT_CREDIT_DAYS = 15;

export function msmeAppointedDay(invoiceDate: ISODate, agreedTermsDays?: number | null): ISODate {
  const days = agreedTermsDays == null
    ? MSME_DEFAULT_CREDIT_DAYS
    : Math.min(Math.max(0, agreedTermsDays), MSME_MAX_CREDIT_DAYS);
  return addDays(invoiceDate, days);
}

export function msmeInterest(input: MsmeInterestInput): MsmeInterestResult {
  const appointedDay = msmeAppointedDay(input.invoiceDate, input.agreedTermsDays);
  const annualRatePercent = Math.round(input.rbiBankRatePercent * 3 * 100) / 100;
  const daysLate = Math.max(0, daysBetween(appointedDay, input.asOf));
  const base = { appointedDay, daysLate, annualRatePercent };

  if (input.supplierCategory !== "micro" && input.supplierCategory !== "small") {
    return { ...base, eligible: false, interestPaise: 0,
      ineligibleReason: "Section 16 interest applies only to micro and small enterprises.",
      explanation: "Your business is not marked as a micro or small enterprise, so MSMED Act interest does not apply." };
  }
  if (!input.udyamRegistered) {
    return { ...base, eligible: false, interestPaise: 0,
      ineligibleReason: "Supplier is not Udyam-registered.",
      explanation: "Add your Udyam registration number in settings to claim interest under the MSMED Act." };
  }
  if (daysLate === 0 || input.outstandingPaise <= 0) {
    return { ...base, eligible: true, interestPaise: 0,
      explanation: `No interest yet. The buyer has until ${appointedDay} to pay under Section 15 of the MSMED Act.` };
  }

  const monthlyRate = annualRatePercent / 100 / 12;
  const months = daysLate / (365 / 12);
  const whole = Math.floor(months);
  const part = months - whole;
  const factor = Math.pow(1 + monthlyRate, whole) * (1 + monthlyRate * part);
  const interestPaise = Math.round(input.outstandingPaise * (factor - 1));

  return {
    ...base,
    eligible: true,
    interestPaise,
    explanation:
      `Payment was due by ${formatIndianDate(appointedDay)} (Section 15, MSMED Act). It is ${daysLate} day${daysLate === 1 ? "" : "s"} late, so the buyer owes ` +
      `compound interest with monthly rests at ${annualRatePercent}% a year (3 x RBI bank rate of ${input.rbiBankRatePercent}%), ` +
      `under Section 16. Estimate only, not legal advice.`,
  };
}
