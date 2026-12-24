import { validateGstin } from "@paidup/core";
import { Hono } from "hono";
import { z } from "zod";
import { requireOrg, requireUser, type Env } from "../context";
import { ApiError, badRequest, dbError, must, parse } from "../errors";
import { serviceClient } from "../supabase";
import { ctxOf, getOrg, jsonBody } from "../util";
import { isDemoUser } from "../demo";

export const account = new Hono<Env>();

const gstin = z.string().trim().toUpperCase().refine((g) => validateGstin(g).valid, "Invalid GSTIN");

// ── Who am I, and which organisations can I use?
account.get("/me", requireUser, async (c) => {
  const db = c.get("userDb")!;
  const user = c.get("user")!;
  const { data, error } = await db.from("org_members").select("role, organizations(id, name, is_demo)").eq("user_id", user.id);
  dbError(error);
  return c.json({ user, organizations: (data ?? []).map((m: any) => ({ ...m.organizations, role: m.role })) });
});

// ── Create an organisation (the caller becomes its owner)
account.post("/orgs", requireUser, async (c) => {
  if (isDemoUser(c.get("user")?.id)) throw new ApiError(403, "The demo account cannot create businesses. Sign up for your own free account.");
  const body = parse(z.object({
    name: z.string().trim().min(1).max(120),
    gstin: gstin.optional(),
    state_code: z.string().regex(/^\d{2}$/).optional(),
  }), await jsonBody(c));
  const db = c.get("userDb")!;
  const { data, error } = await db.rpc("create_organization", {
    p_name: body.name, p_state_code: body.state_code ?? null, p_gstin: body.gstin ?? null,
  });
  dbError(error);
  return c.json({ id: data }, 201);
});

// ── Organisation settings
const OrgPatch = z.object({
  name: z.string().trim().min(1).max(120),
  legal_name: z.string().trim().max(200).nullable(),
  gstin: gstin.nullable(),
  state_code: z.string().regex(/^\d{2}$/).nullable(),
  address: z.string().max(500).nullable(),
  udyam_number: z.string().trim().toUpperCase().regex(/^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/, "Udyam numbers look like UDYAM-MH-00-0000000").nullable(),
  enterprise_category: z.enum(["micro", "small", "medium", "none"]),
  email_from_name: z.string().max(120).nullable(),
  reply_to_email: z.email().nullable(),
  payment_details: z.string().max(500).nullable(),
  default_payment_terms_days: z.number().int().min(0).max(365),
  reminder_schedule: z.array(z.number().int().min(-30).max(365)).min(1).max(10),
  reminder_channels: z.array(z.enum(["email", "whatsapp"])).min(1),
  reminder_language: z.enum(["en", "hi"]),
  rbi_bank_rate: z.number().min(0).max(30),
  ai_enabled: z.boolean(),
}).partial().strict();

account.get("/org", requireOrg, async (c) => c.json(await getOrg(ctxOf(c))));

account.patch("/org", requireOrg, async (c) => {
  const ctx = ctxOf(c);
  const patch = parse(OrgPatch, await jsonBody(c));
  if (patch.reminder_schedule) patch.reminder_schedule = [...new Set(patch.reminder_schedule)].sort((a, b) => a - b);
  if (patch.gstin && !patch.state_code) patch.state_code = patch.gstin.slice(0, 2);
  const data = must(await ctx.db.from("organizations").update(patch).eq("id", ctx.orgId).select().single());
  return c.json(data);
});

// ── Team
account.get("/members", requireOrg, async (c) => {
  const ctx = ctxOf(c);
  const { data, error } = await ctx.db.from("org_members").select("user_id, role, created_at").eq("org_id", ctx.orgId);
  dbError(error);
  // Emails live in auth.users, which only the server can read.
  const svc = serviceClient();
  const members = await Promise.all((data ?? []).map(async (m) => {
    const { data: u } = await svc.auth.admin.getUserById(m.user_id);
    return { ...m, email: u.user?.email ?? null };
  }));
  return c.json(members);
});

account.post("/members", requireOrg, async (c) => {
  const ctx = ctxOf(c);
  if (ctx.via !== "session") throw new ApiError(403, "Invite team members from the app, not with an API key");
  if (isDemoUser(ctx.userId) || (await getOrg(ctx)).is_demo) throw new ApiError(403, "Invites are turned off for the demo.");
  const body = parse(z.object({ email: z.email(), role: z.enum(["admin", "member"]).default("member") }), await jsonBody(c));
  const { data: me } = await ctx.db.from("org_members").select("role").eq("org_id", ctx.orgId).eq("user_id", ctx.userId!).single();
  if (!me || !["owner", "admin"].includes(me.role)) throw new ApiError(403, "Only owners and admins can invite people");

  const svc = serviceClient();
  const { data: invited, error } = await svc.auth.admin.inviteUserByEmail(body.email);
  let userId = invited?.user?.id;
  if (error) {
    // Already registered: look them up and add them directly.
    const { data: list } = await svc.auth.admin.listUsers({ perPage: 1000 });
    userId = list?.users.find((u) => u.email?.toLowerCase() === body.email.toLowerCase())?.id;
    if (!userId) throw badRequest(`Could not invite ${body.email}: ${error.message}`);
  }
  const { error: e2 } = await ctx.db.from("org_members").upsert({ org_id: ctx.orgId, user_id: userId, role: body.role });
  dbError(e2);
  return c.json({ user_id: userId, email: body.email, role: body.role }, 201);
});

account.delete("/members/:userId", requireOrg, async (c) => {
  const ctx = ctxOf(c);
  if (isDemoUser(ctx.userId)) throw new ApiError(403, "The demo account cannot change team members.");
  const { error, count } = await ctx.db.from("org_members").delete({ count: "exact" })
    .eq("org_id", ctx.orgId).eq("user_id", c.req.param("userId")).neq("role", "owner");
  dbError(error);
  if (!count) throw new ApiError(404, "Member not found (owners cannot be removed)");
  return c.body(null, 204);
});

// ── API keys (for the MCP server and scripts)
account.get("/api-keys", requireOrg, async (c) => {
  const ctx = ctxOf(c);
  const { data, error } = await ctx.db.from("api_keys").select("id, name, prefix, created_at, last_used_at, revoked_at")
    .eq("org_id", ctx.orgId).order("created_at", { ascending: false });
  dbError(error);
  return c.json(data);
});

account.post("/api-keys", requireOrg, async (c) => {
  const ctx = ctxOf(c);
  if (ctx.via !== "session") throw new ApiError(403, "API keys can only be created by a signed-in owner or admin");
  const { name } = parse(z.object({ name: z.string().trim().min(1).max(60) }), await jsonBody(c));
  const { data, error } = await ctx.db.rpc("create_api_key", { p_org: ctx.orgId, p_name: name });
  dbError(error);
  return c.json({ key: data, note: "Copy this key now. It will not be shown again." }, 201);
});

account.delete("/api-keys/:id", requireOrg, async (c) => {
  const ctx = ctxOf(c);
  const { error } = await ctx.db.from("api_keys").update({ revoked_at: new Date().toISOString() })
    .eq("org_id", ctx.orgId).eq("id", c.req.param("id"));
  dbError(error);
  return c.body(null, 204);
});

// ── Message templates: defaults merged with this org's edits
account.get("/templates", requireOrg, async (c) => {
  const ctx = ctxOf(c);
  const [{ data: defaults, error: e1 }, { data: custom, error: e2 }] = await Promise.all([
    ctx.db.from("default_message_templates").select("*"),
    ctx.db.from("message_templates").select("*").eq("org_id", ctx.orgId),
  ]);
  dbError(e1); dbError(e2);
  return c.json((defaults ?? []).map((d) => {
    const own = custom?.find((t) => t.tone === d.tone && t.channel === d.channel && t.language === d.language);
    return { tone: d.tone, channel: d.channel, language: d.language,
      subject: own?.subject ?? d.subject, body: own?.body ?? d.body, customised: Boolean(own) };
  }));
});

const TemplateKey = z.object({
  tone: z.enum(["friendly", "firm", "final"]), channel: z.enum(["email", "whatsapp"]), language: z.enum(["en", "hi"]),
});

account.put("/templates", requireOrg, async (c) => {
  const ctx = ctxOf(c);
  const t = parse(TemplateKey.extend({ subject: z.string().max(200).nullable().optional(), body: z.string().min(1).max(4000) }), await jsonBody(c));
  const data = must(await ctx.db.from("message_templates")
    .upsert({ org_id: ctx.orgId, ...t, subject: t.subject ?? null }, { onConflict: "org_id,tone,channel,language" }).select().single());
  return c.json(data);
});

account.delete("/templates", requireOrg, async (c) => {
  const ctx = ctxOf(c);
  const t = parse(TemplateKey, { tone: c.req.query("tone"), channel: c.req.query("channel"), language: c.req.query("language") });
  const { error } = await ctx.db.from("message_templates").delete()
    .eq("org_id", ctx.orgId).eq("tone", t.tone).eq("channel", t.channel).eq("language", t.language);
  dbError(error);
  return c.body(null, 204);
});
