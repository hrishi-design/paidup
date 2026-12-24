import { Hono } from "hono";
import { Webhook } from "standardwebhooks";
import type { Env } from "../context";
import { env } from "../env";

/**
 * Supabase Auth "Send SMS" hook: Supabase hands us the phone number and the one-time code, and we
 * deliver it through textbee (an open-source app that sends SMS from an Android phone's own SIM),
 * so phone sign-in costs nothing beyond the SIM's own SMS allowance. Setup: docs/sign-in.md
 *
 * Errors use the shape Supabase shows to the person signing in: { error: { http_code, message } }.
 */
export const hooks = new Hono<Env>();

const fail = (http_code: number, message: string) => ({ error: { http_code, message } });

hooks.post("/hooks/send-sms", async (c) => {
  const { hookSecret, textbeeUrl, textbeeKey, textbeeDevice } = env.sms;
  if (!hookSecret || !textbeeKey) return c.json(fail(503, "Phone sign-in is not set up on this server yet."), 503);

  const raw = await c.req.text();
  let payload: { user?: { phone?: string }; sms?: { otp?: string } };
  try {
    const wh = new Webhook(hookSecret.replace(/^v1,whsec_/, ""));
    payload = wh.verify(raw, {
      "webhook-id": c.req.header("webhook-id") ?? "",
      "webhook-timestamp": c.req.header("webhook-timestamp") ?? "",
      "webhook-signature": c.req.header("webhook-signature") ?? "",
    }) as typeof payload;
  } catch {
    return c.json(fail(401, "Bad signature"), 401);
  }

  const phone = payload.user?.phone ? `+${payload.user.phone.replace(/^\+/, "")}` : "";
  const otp = payload.sms?.otp ?? "";
  if (!/^\+\d{8,15}$/.test(phone) || !/^\d{4,10}$/.test(otp)) return c.json(fail(400, "Missing phone number or code"), 400);

  const res = await fetch(`${textbeeUrl.replace(/\/$/, "")}/gateway/send-sms`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": textbeeKey },
    body: JSON.stringify({
      recipients: [phone],
      message: `${otp} is your PaidUp sign-in code. It expires in 10 minutes. Don't share it with anyone.`,
      ...(textbeeDevice ? { deviceId: textbeeDevice } : {}),
    }),
    signal: AbortSignal.timeout(10_000),
  }).catch((e: Error) => ({ ok: false, status: 502, text: async () => e.message }) as const);

  if (!res.ok) {
    const why = res.status === 429 ? "Daily SMS limit reached. Try again tomorrow, or sign in with email." : "Could not send the SMS. Try again in a minute.";
    console.error("send-sms hook: textbee", res.status, (await res.text()).slice(0, 200));
    return c.json(fail(502, why), 502);
  }
  return c.json({});
});
