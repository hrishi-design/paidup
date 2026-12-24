/**
 * Server configuration. Everything except the Supabase URL/keys is optional:
 * without an Anthropic key the AI features fall back to templates, and without
 * SMTP settings email reminders fail with a clear message instead of sending.
 */
function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}. Copy .env.example to .env.local and fill it in.`);
  return v;
}

export const env = {
  get supabaseUrl() { return required("NEXT_PUBLIC_SUPABASE_URL"); },
  /** Publishable (anon) key: safe for the browser, always subject to RLS. */
  get supabaseAnonKey() { return required("NEXT_PUBLIC_SUPABASE_ANON_KEY"); },
  /** Secret (service role) key: server only, bypasses RLS. Used for API-key requests and cron. */
  get supabaseServiceKey() { return required("SUPABASE_SERVICE_ROLE_KEY"); },
  appUrl: process.env.APP_URL ?? "http://localhost:3000",
  cronSecret: process.env.CRON_SECRET ?? "",
  ai: {
    enabled: Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE),
    model: process.env.PAIDUP_AI_MODEL ?? "claude-opus-5-6",
  },
  /** Free phone sign-in: Supabase calls our Send SMS hook, and we text the code through an Android phone running textbee. */
  sms: {
    hookSecret: process.env.SEND_SMS_HOOK_SECRET ?? "",
    textbeeUrl: process.env.TEXTBEE_API_URL ?? "https://api.textbee.dev/api/v1",
    textbeeKey: process.env.TEXTBEE_API_KEY ?? "",
    textbeeDevice: process.env.TEXTBEE_DEVICE_ID ?? "",
  },
  smtp: {
    host: process.env.SMTP_HOST ?? "",
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: process.env.SMTP_SECURE === "true",
    user: process.env.SMTP_USER ?? "",
    pass: process.env.SMTP_PASS ?? "",
    from: process.env.EMAIL_FROM ?? "",
  },
};
