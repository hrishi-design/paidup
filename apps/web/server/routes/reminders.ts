import { whatsappLink } from "@paidup/core";
import { Hono } from "hono";
import { z } from "zod";
import { requireOrg, type Ctx, type Env } from "../context";
import { ApiError, badRequest, dbError, must, parse } from "../errors";
import { env } from "../env";
import { rewriteReminder } from "../services/ai";
import { sendEmail } from "../services/email";
import { ctxOf, getOrg, jsonBody, page } from "../util";
import { isDemoUser } from "../demo";

export const reminders = new Hono<Env>();
reminders.use("/reminders", requireOrg);
reminders.use("/reminders/*", requireOrg);

const SELECT = "*, invoices(invoice_number, outstanding_paise, due_date), customers(name)";

reminders.get("/reminders", async (c) => {
  const ctx = ctxOf(c);
  const { from, to } = page(c, 100);
  const status = c.req.query("status") ?? "draft";
  let q = ctx.db.from("reminders").select(SELECT, { count: "exact" }).eq("org_id", ctx.orgId);
  if (status !== "all") q = q.eq("status", status);
  if (c.req.query("invoice_id")) q = q.eq("invoice_id", c.req.query("invoice_id")!);
  const { data, error, count } = await q.order("scheduled_for", { ascending: status !== "sent" }).order("tone", { ascending: false }).range(from, to);
  dbError(error);
  return c.json({ total: count, items: data });
});

// ── Run the reminder job for this organisation now (the cron does it daily at 9 AM IST)
reminders.post("/reminders/queue", async (c) => {
  const ctx = ctxOf(c);
  const { data, error } = await ctx.db.rpc("queue_due_reminders", { p_org: ctx.orgId });
  dbError(error);
  return c.json({ queued: data });
});

async function loadEditable(ctx: Ctx, id: string) {
  const r = must(await ctx.db.from("reminders").select("*").eq("org_id", ctx.orgId).eq("id", id).maybeSingle(), "Reminder");
  if (!["draft", "approved", "failed"].includes(r.status)) throw badRequest(`This reminder is already ${r.status}`);
  return r;
}

// ── Edit a draft by hand
reminders.patch("/reminders/:id", async (c) => {
  const ctx = ctxOf(c);
  const body = parse(z.object({
    subject: z.string().max(200).nullable().optional(),
    body: z.string().min(1).max(4000).optional(),
    recipient: z.string().max(200).optional(),
  }).strict(), await jsonBody(c));
  await loadEditable(ctx, c.req.param("id"));
  return c.json(must(await ctx.db.from("reminders").update({ ...body, status: "draft", error: null })
    .eq("org_id", ctx.orgId).eq("id", c.req.param("id")).select(SELECT).single()));
});

// ── Regenerate: change tone/language. Uses AI when enabled, otherwise the templates.
reminders.post("/reminders/:id/regenerate", async (c) => {
  const ctx = ctxOf(c);
  const r = await loadEditable(ctx, c.req.param("id"));
  const body = parse(z.object({
    tone: z.enum(["friendly", "firm", "final"]).optional(),
    language: z.enum(["en", "hi"]).optional(),
    instructions: z.string().max(300).optional(),
    use_ai: z.boolean().optional(),
  }), await jsonBody(c));
  const org = await getOrg(ctx);
  const tone = body.tone ?? r.tone;
  const language = body.language ?? org.reminder_language;
  // Start from the template for this tone (facts always come from the database, never from the old draft).
  const built = must(await ctx.db.rpc("build_reminder", { p_invoice: r.invoice_id, p_tone: tone, p_channel: r.channel })
    .single<{ subject: string | null; body: string }>());
  let subject = r.channel === "email" ? built.subject : null;
  let text = built.body;
  let aiGenerated = false;

  const wantAi = body.use_ai ?? true;
  if (wantAi && org.ai_enabled && env.ai.enabled) {
    const out = await rewriteReminder({ subject, body: text, tone, language, channel: r.channel, instructions: body.instructions });
    subject = r.channel === "email" ? out.subject ?? subject : null;
    text = out.body;
    aiGenerated = true;
  } else if (language !== org.reminder_language) {
    throw badRequest("Switching language needs AI turned on, or change the reminder language in Settings.");
  }
  return c.json(must(await ctx.db.from("reminders").update({ tone, subject, body: text, ai_generated: aiGenerated, status: "draft", error: null })
    .eq("org_id", ctx.orgId).eq("id", r.id).select(SELECT).single()));
});

reminders.post("/reminders/:id/skip", async (c) => {
  const ctx = ctxOf(c);
  await loadEditable(ctx, c.req.param("id"));
  return c.json(must(await ctx.db.from("reminders").update({ status: "skipped", error: "Skipped by user" })
    .eq("org_id", ctx.orgId).eq("id", c.req.param("id")).select().single()));
});

/**
 * Approve and send one reminder.
 * - Email: sent over SMTP; status becomes sent or failed.
 * - WhatsApp: returns a click-to-chat link with the message typed in; opening it is the user's send.
 * - Demo organisations never contact anyone: reminders are marked sent without leaving the app.
 */
async function approveAndSend(ctx: Ctx, id: string) {
  const r = await loadEditable(ctx, id);
  const org = await getOrg(ctx);
  const now = new Date().toISOString();
  const approval = { approved_by: ctx.userId, approved_at: now };

  if (!r.recipient) {
    await ctx.db.from("reminders").update({ status: "failed", error: "No recipient" }).eq("id", r.id).eq("org_id", ctx.orgId);
    return { id: r.id, status: "failed", error: "No recipient" };
  }
  if (org.is_demo || isDemoUser(ctx.userId)) {
    await ctx.db.from("reminders").update({ ...approval, status: "sent", sent_at: now, error: null }).eq("id", r.id).eq("org_id", ctx.orgId);
    return { id: r.id, status: "sent", demo: true, note: "Demo mode: nothing was actually sent." };
  }
  if (r.channel === "whatsapp") {
    const link = whatsappLink(r.recipient, r.body);
    if (!link) {
      await ctx.db.from("reminders").update({ status: "failed", error: "Not a valid Indian mobile number" }).eq("id", r.id).eq("org_id", ctx.orgId);
      return { id: r.id, status: "failed", error: "Not a valid Indian mobile number" };
    }
    await ctx.db.from("reminders").update({ ...approval, status: "sent", sent_at: now, error: null }).eq("id", r.id).eq("org_id", ctx.orgId);
    return { id: r.id, status: "sent", whatsapp_link: link };
  }
  try {
    await sendEmail({ to: r.recipient, subject: r.subject ?? "Payment reminder", text: r.body, fromName: org.email_from_name ?? org.name, replyTo: org.reply_to_email });
    await ctx.db.from("reminders").update({ ...approval, status: "sent", sent_at: now, error: null }).eq("id", r.id).eq("org_id", ctx.orgId);
    return { id: r.id, status: "sent" };
  } catch (e) {
    const message = (e as Error).message;
    await ctx.db.from("reminders").update({ ...approval, status: "failed", error: message }).eq("id", r.id).eq("org_id", ctx.orgId);
    return { id: r.id, status: "failed", error: message };
  }
}

reminders.post("/reminders/:id/approve", async (c) => {
  const result = await approveAndSend(ctxOf(c), c.req.param("id"));
  return c.json(result, result.status === "failed" ? 502 : 200);
});

// ── Approve all (or the listed) drafts. WhatsApp drafts are skipped unless included explicitly,
// because each one needs the user to press send in WhatsApp.
reminders.post("/reminders/approve-all", async (c) => {
  const ctx = ctxOf(c);
  const body = parse(z.object({ ids: z.array(z.uuid()).max(200).optional(), channel: z.enum(["email", "whatsapp"]).optional() }), await jsonBody(c));
  let q = ctx.db.from("reminders").select("id").eq("org_id", ctx.orgId).eq("status", "draft");
  if (body.ids) q = q.in("id", body.ids);
  else q = q.eq("channel", body.channel ?? "email");
  const { data, error } = await q.limit(200);
  dbError(error);
  const results = [];
  for (const { id } of data ?? []) {
    try { results.push(await approveAndSend(ctx, id)); }
    catch (e) { results.push({ id, status: "failed", error: e instanceof ApiError ? e.message : String(e) }); }
  }
  return c.json({ processed: results.length, sent: results.filter((r) => r.status === "sent").length,
    failed: results.filter((r) => r.status === "failed").length, results });
});
