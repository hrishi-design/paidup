import nodemailer, { type Transporter } from "nodemailer";
import { env } from "../env";

/**
 * Send a reminder email over SMTP. Works with any provider (Resend, Zoho, Gmail
 * app passwords, Amazon SES) and, locally, with the Mailpit inbox that
 * `supabase start` runs on port 54324 (SMTP 54325).
 */
export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  fromName?: string | null;
  replyTo?: string | null;
}

export function emailConfigured(): boolean {
  return Boolean(env.smtp.host && env.smtp.from);
}

let transport: Transporter | null = null;
function getTransport() {
  transport ??= nodemailer.createTransport({
    host: env.smtp.host,
    port: env.smtp.port,
    secure: env.smtp.secure,
    auth: env.smtp.user ? { user: env.smtp.user, pass: env.smtp.pass } : undefined,
  });
  return transport;
}

export async function sendEmail(mail: OutgoingEmail): Promise<{ messageId: string }> {
  if (!emailConfigured()) throw new Error("Email is not set up: add SMTP_HOST and EMAIL_FROM to your environment.");
  const from = mail.fromName ? `"${mail.fromName.replace(/"/g, "")}" <${env.smtp.from}>` : env.smtp.from;
  const info = await getTransport().sendMail({
    from, to: mail.to, subject: mail.subject, text: mail.text, replyTo: mail.replyTo ?? undefined,
  });
  return { messageId: info.messageId };
}
