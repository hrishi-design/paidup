import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { env } from "../env";
import { ApiError } from "../errors";

/**
 * Optional AI features, powered by Claude. PaidUp works without them: when no
 * credentials are configured, reminders use the built-in templates and PDF
 * import is unavailable (CSV import still works).
 *
 * Privacy: only the document being read, or the one message being rewritten, is
 * sent. Customer lists, bank data and payment history never leave your database.
 */

let client: Anthropic | null = null;
function claude(): Anthropic {
  if (!env.ai.enabled) throw new ApiError(503, "AI is not set up. Add ANTHROPIC_API_KEY to your environment to use this feature.");
  client ??= new Anthropic();
  return client;
}

const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Shared call: structured output, safety fallbacks on, clear errors when the model declines. */
async function structured<T extends z.ZodType>(schema: T, system: string, content: Anthropic.Beta.BetaContentBlockParam[]): Promise<z.infer<T>> {
  let response;
  try {
    response = await claude().beta.messages.parse({
      model: env.ai.model,
      max_tokens: 16000,
      betas: [FALLBACK_BETA],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(schema) },
      system,
      messages: [{ role: "user", content }],
    });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) throw new ApiError(429, "AI is busy right now. Try again in a minute.");
    if (e instanceof Anthropic.AuthenticationError) throw new ApiError(503, "AI credentials are invalid. Check ANTHROPIC_API_KEY.");
    if (e instanceof Anthropic.APIError) throw new ApiError(502, `AI request failed: ${e.message}`);
    if (e instanceof SyntaxError) throw new ApiError(502, "AI returned an unreadable answer. Try again.");
    throw e;
  }
  if (response.stop_reason === "refusal") throw new ApiError(422, "The AI declined to process this document.");
  if (response.stop_reason !== "end_turn" || !response.parsed_output) {
    throw new ApiError(502, `AI could not produce a usable answer (${response.stop_reason}). Try again.`);
  }
  return response.parsed_output;
}

// ─────────────────────────────────────────────────────────────── invoice PDF extraction

export const ExtractedInvoice = z.object({
  is_invoice: z.boolean().describe("False if the document is not a sales invoice"),
  invoice_number: z.string().nullable(),
  issue_date: z.string().nullable().describe("YYYY-MM-DD"),
  due_date: z.string().nullable().describe("YYYY-MM-DD, null if not printed"),
  payment_terms_days: z.number().int().nullable().describe("Credit period in days if printed, e.g. 'Net 30' -> 30"),
  seller_name: z.string().nullable(),
  seller_gstin: z.string().nullable(),
  buyer_name: z.string().nullable(),
  buyer_gstin: z.string().nullable(),
  buyer_email: z.string().nullable(),
  buyer_phone: z.string().nullable(),
  taxable_value: z.number().nullable().describe("Total before GST, in rupees"),
  cgst: z.number().nullable(),
  sgst: z.number().nullable(),
  igst: z.number().nullable(),
  total: z.number().nullable().describe("Grand total payable, in rupees"),
  notes: z.string().nullable().describe("Anything ambiguous the user should double-check"),
});
export type ExtractedInvoice = z.infer<typeof ExtractedInvoice>;

export async function extractInvoiceFromPdf(pdf: Uint8Array): Promise<ExtractedInvoice> {
  if (pdf.byteLength > 10 * 1024 * 1024) throw new ApiError(413, "PDF is larger than 10 MB");
  return structured(
    ExtractedInvoice,
    "You read Indian GST tax invoices and extract their fields exactly as printed. Amounts are in rupees as plain numbers " +
      "(1,18,000.00 -> 118000). Dates as YYYY-MM-DD; Indian invoices write dates day-first. Use null for anything not on the " +
      "document; never guess. If figures disagree (for example the total does not equal taxable value plus tax), say so in notes.",
    [
      { type: "document", source: { type: "base64", media_type: "application/pdf", data: Buffer.from(pdf).toString("base64") } },
      { type: "text", text: "Extract this invoice." },
    ],
  );
}

// ─────────────────────────────────────────────────────────────── reminder rewriting

const RewrittenReminder = z.object({
  subject: z.string().nullable().describe("Email subject line; null for WhatsApp"),
  body: z.string(),
});

export async function rewriteReminder(input: {
  subject: string | null;
  body: string;
  tone: "friendly" | "firm" | "final";
  language: "en" | "hi";
  channel: "email" | "whatsapp";
  instructions?: string;
}): Promise<{ subject: string | null; body: string }> {
  const toneGuide = {
    friendly: "warm and polite, assumes it was an oversight",
    firm: "polite but clear that payment is overdue, asks for a payment date",
    final: "serious and direct, sets a 7-day deadline, still professional and never threatening",
  }[input.tone];
  return structured(
    RewrittenReminder,
    "You rewrite payment reminders for a small Indian business writing to a business customer. Keep every fact exactly as given: " +
      "invoice numbers, amounts (with the ₹ sign and Indian digit grouping), dates, bank or UPI details, and any legal reference. " +
      "Do not add facts, threats, or claims not present in the original. " +
      (input.channel === "whatsapp" ? "This is a WhatsApp message: keep it under 80 words, no subject. " : "This is an email: keep it under 150 words. ") +
      (input.language === "hi" ? "Write in natural, polite Hindi (Devanagari script); keep numbers and invoice numbers as they are." : "Write in Indian business English."),
    [{
      type: "text",
      text: `Tone: ${input.tone} (${toneGuide}).${input.instructions ? `\nExtra instruction from the user: ${input.instructions}` : ""}\n\n` +
        `Original subject: ${input.subject ?? "(none)"}\nOriginal message:\n${input.body}`,
    }],
  );
}
