import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./env";

const noSession = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

/** Server-only client with the secret key. Bypasses RLS: every query must filter by org_id. */
export function serviceClient(): SupabaseClient {
  return createClient(env.supabaseUrl, env.supabaseServiceKey, noSession);
}

/** Client acting as a user identified by a Supabase access token (Authorization: Bearer <jwt>). */
export function tokenClient(accessToken: string): SupabaseClient {
  return createClient(env.supabaseUrl, env.supabaseAnonKey, {
    ...noSession,
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

/** Client acting as the user signed in through the browser (Supabase auth cookies). */
export function cookieClient(
  cookies: { name: string; value: string }[],
  setCookie: (name: string, value: string, options: Record<string, unknown>) => void,
): SupabaseClient {
  return createServerClient(env.supabaseUrl, env.supabaseAnonKey, {
    cookies: {
      getAll: () => cookies,
      setAll: (list) => list.forEach(({ name, value, options }) => setCookie(name, value, options ?? {})),
    },
  });
}
