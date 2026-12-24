import type { Context } from "hono";
import type { Ctx, Env } from "./context";
import { badRequest, dbError, must } from "./errors";

export const ctxOf = (c: Context<Env>): Ctx => c.get("ctx");

export async function getOrg(ctx: Ctx) {
  return must(await ctx.db.from("organizations").select("*").eq("id", ctx.orgId).single(), "Organisation");
}

/** JSON body, or an empty object for requests without one. */
export async function jsonBody(c: Context<Env>): Promise<unknown> {
  const type = c.req.header("content-type") ?? "";
  if (!type.includes("application/json")) return {};
  try { return await c.req.json(); } catch { throw badRequest("Body is not valid JSON"); }
}

/**
 * Read an uploaded file from multipart/form-data (field "file"), or from JSON
 * ({ "csv": "...", "file_name": "..." } / { "pdf_base64": "..." }) for API clients.
 */
export async function readUpload(c: Context<Env>): Promise<{ name: string; bytes: Uint8Array; text: () => string; fields: Record<string, string> }> {
  const type = c.req.header("content-type") ?? "";
  if (type.includes("multipart/form-data")) {
    const form = await c.req.parseBody();
    const file = form["file"];
    if (!(file instanceof File)) throw badRequest('Attach the file in a form field named "file"');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const fields = Object.fromEntries(Object.entries(form).filter(([, v]) => typeof v === "string")) as Record<string, string>;
    return { name: file.name, bytes, text: () => new TextDecoder().decode(bytes), fields };
  }
  const body = (await jsonBody(c)) as Record<string, unknown>;
  const fields = Object.fromEntries(Object.entries(body).filter(([, v]) => typeof v === "string" || typeof v === "boolean").map(([k, v]) => [k, String(v)]));
  if (typeof body.csv === "string") {
    const bytes = new TextEncoder().encode(body.csv);
    return { name: String(body.file_name ?? "upload.csv"), bytes, text: () => body.csv as string, fields };
  }
  if (typeof body.pdf_base64 === "string") {
    const bytes = new Uint8Array(Buffer.from(body.pdf_base64, "base64"));
    return { name: String(body.file_name ?? "upload.pdf"), bytes, text: () => "", fields };
  }
  throw badRequest('Send multipart/form-data with a "file", or JSON with "csv" or "pdf_base64"');
}

export function page(c: Context<Env>, defaultSize = 50) {
  const size = Math.min(200, Math.max(1, Number(c.req.query("limit") ?? defaultSize) || defaultSize));
  const offset = Math.max(0, Number(c.req.query("offset") ?? 0) || 0);
  return { from: offset, to: offset + size - 1, size, offset };
}

export async function logActivity(ctx: Ctx, p: { invoiceId?: string | null; customerId?: string | null; kind: string; message: string; meta?: object }) {
  // log_activity is not exposed to signed-in users directly; record through the service role, scoped to ctx.orgId.
  const { serviceClient } = await import("./supabase");
  const { error } = await serviceClient().rpc("log_activity", {
    p_org: ctx.orgId, p_invoice: p.invoiceId ?? null, p_customer: p.customerId ?? null,
    p_kind: p.kind, p_message: p.message, p_meta: p.meta ?? {},
  });
  dbError(error);
}
