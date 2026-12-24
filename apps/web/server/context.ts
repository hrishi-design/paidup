import type { SupabaseClient } from "@supabase/supabase-js";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { ApiError } from "./errors";
import { cookieClient, serviceClient, tokenClient } from "./supabase";

/**
 * Who is calling and which organisation they act for.
 *
 * - Browser / app users: Supabase session (cookies or `Authorization: Bearer <access token>`).
 *   Queries run with RLS, so Postgres itself enforces org membership.
 * - Scripts and the MCP server: `Authorization: Bearer pu_live_...` API key.
 *   Queries run with the service role, scoped to the key's organisation by our code.
 *
 * Every handler filters by ctx.orgId either way.
 */
export interface Ctx {
  db: SupabaseClient;
  orgId: string;
  userId: string | null;
  via: "session" | "api_key";
}

export type Env = { Variables: { ctx: Ctx; user: { id: string; email?: string } | null; userDb: SupabaseClient | null } };

export function userDbFrom(c: Context<Env>): SupabaseClient {
  const auth = c.req.header("authorization");
  if (auth?.startsWith("Bearer ") && !auth.startsWith("Bearer pu_")) return tokenClient(auth.slice(7));
  const cookies = Object.entries(getCookie(c)).map(([name, value]) => ({ name, value }));
  return cookieClient(cookies, (name, value, options) => setCookie(c, name, value, options as never));
}

/** Resolve the signed-in user (no organisation needed). */
export const requireUser: MiddlewareHandler<Env> = async (c, next) => {
  if (c.req.header("authorization")?.startsWith("Bearer pu_")) {
    throw new ApiError(403, "This endpoint needs a signed-in user, not an API key");
  }
  const db = userDbFrom(c);
  const { data, error } = await db.auth.getUser();
  if (error || !data.user) throw new ApiError(401, "Sign in required");
  c.set("user", { id: data.user.id, email: data.user.email });
  c.set("userDb", db);
  await next();
};

/** Resolve user or API key, and the organisation the request acts for. */
export const requireOrg: MiddlewareHandler<Env> = async (c, next) => {
  if (c.get("ctx")) return next(); // already resolved by an overlapping route pattern
  const auth = c.req.header("authorization");
  if (auth?.startsWith("Bearer pu_")) {
    const svc = serviceClient();
    const { data: orgId, error } = await svc.rpc("resolve_api_key", { p_key: auth.slice(7) });
    if (error || !orgId) throw new ApiError(401, "Invalid or revoked API key");
    c.set("ctx", { db: svc, orgId: orgId as string, userId: null, via: "api_key" });
    return next();
  }

  const db = userDbFrom(c);
  const { data, error } = await db.auth.getUser();
  if (error || !data.user) throw new ApiError(401, "Sign in required");

  const requested = c.req.header("x-org-id") ?? c.req.query("org");
  let q = db.from("org_members").select("org_id").eq("user_id", data.user.id);
  if (requested) q = q.eq("org_id", requested);
  const { data: memberships } = await q.order("created_at").limit(1);
  const orgId = memberships?.[0]?.org_id as string | undefined;
  if (!orgId) {
    throw requested
      ? new ApiError(403, "You are not a member of that organisation")
      : new ApiError(409, "Create an organisation first (POST /api/v1/orgs)");
  }
  c.set("user", { id: data.user.id, email: data.user.email });
  c.set("ctx", { db, orgId, userId: data.user.id, via: "session" });
  await next();
};
