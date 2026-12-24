import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Webhook } from "standardwebhooks";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Send SMS hook: Supabase-signed request in, textbee call out. A local server stands in for textbee. */

const SECRET_B64 = Buffer.from("paidup-test-hook-secret-32-bytes!").toString("base64");
let server: Server;
let received: { headers: Record<string, unknown>; body: any }[] = [];
let reply = { status: 200, body: "{}" };
let app: typeof import("../server/app").app;

beforeAll(async () => {
  server = createServer((req, res) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      received.push({ headers: req.headers, body: JSON.parse(data || "{}") });
      res.writeHead(reply.status, { "content-type": "application/json" }).end(reply.body);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.SEND_SMS_HOOK_SECRET = `v1,whsec_${SECRET_B64}`;
  process.env.TEXTBEE_API_KEY = "test-key";
  process.env.TEXTBEE_API_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  ({ app } = await import("../server/app"));
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

function signed(payload: unknown, secret = SECRET_B64) {
  const body = JSON.stringify(payload);
  const id = `msg_${Date.now()}`;
  const ts = new Date();
  const signature = new Webhook(secret).sign(id, ts, body);
  return app.request("/api/v1/hooks/send-sms", {
    method: "POST", body,
    headers: { "content-type": "application/json", "webhook-id": id, "webhook-timestamp": String(Math.floor(ts.getTime() / 1000)), "webhook-signature": signature },
  });
}

describe("send-sms hook", () => {
  it("texts the code to the number through textbee", async () => {
    received = []; reply = { status: 200, body: "{}" };
    const res = await signed({ user: { phone: "919876543210" }, sms: { otp: "482913" } });
    expect(res.status).toBe(200);
    expect(received).toHaveLength(1);
    expect(received[0]!.headers["x-api-key"]).toBe("test-key");
    expect(received[0]!.body.recipients).toEqual(["+919876543210"]);
    expect(received[0]!.body.message).toContain("482913");
  });

  it("rejects requests that Supabase did not sign", async () => {
    received = [];
    const forged = await signed({ user: { phone: "919876543210" }, sms: { otp: "111111" } }, Buffer.from("someone-elses-secret-32-bytes!!!").toString("base64"));
    expect(forged.status).toBe(401);
    const unsigned = await app.request("/api/v1/hooks/send-sms", { method: "POST", body: "{}" });
    expect(unsigned.status).toBe(401);
    expect(received).toHaveLength(0);
  });

  it("explains when the daily SMS limit is hit", async () => {
    reply = { status: 429, body: '{"error":"limit"}' };
    const res = await signed({ user: { phone: "919876543210" }, sms: { otp: "482913" } });
    expect(res.status).toBe(502);
    expect((await res.json()).error.message).toContain("Daily SMS limit");
  });
});
