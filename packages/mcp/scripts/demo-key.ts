/**
 * Create an API key for the public DEMO organisation, to try the MCP server.
 *   pnpm --filter @paidup/mcp demo-key
 * Uses the Supabase project in apps/web/.env.local. For your real organisation, create
 * keys in PaidUp under Settings → API keys instead.
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const envFile = new URL("../../../apps/web/.env.local", import.meta.url);
const env = Object.fromEntries(
  readFileSync(envFile, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

const { error: signInError } = await sb.auth.signInWithPassword({ email: "demo@paidup.example", password: "paidup-demo-2026" });
if (signInError) throw new Error(`Demo sign-in failed: ${signInError.message}`);
const { data: org, error: orgError } = await sb.from("organizations").select("id").eq("is_demo", true).single();
if (orgError) throw orgError;
const { data: key, error } = await sb.rpc("create_api_key", { p_org: org.id, p_name: `MCP demo ${new Date().toISOString().slice(0, 10)}` });
if (error) throw error;
console.log(`Demo API key (copy it now, it is not shown again):\n${key}`);
