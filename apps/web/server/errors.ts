import type { PostgrestError } from "@supabase/supabase-js";
import { z } from "zod";

export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

export const notFound = (what: string) => new ApiError(404, `${what} not found`);
export const badRequest = (msg: string, details?: unknown) => new ApiError(400, msg, details);

/** Turn a PostgREST/Postgres error into an ApiError with a sensible status. */
export function dbError(e: PostgrestError | null): never | void {
  if (!e) return;
  if (e.code === "42501") throw new ApiError(403, e.message.includes("row-level security") ? "Not allowed" : e.message);
  if (e.code === "23505") throw new ApiError(409, "Already exists", e.details);
  if (e.code === "PGRST116") throw new ApiError(404, "Not found");
  if (e.code?.startsWith("22") || e.code?.startsWith("23") || e.code === "P0001") throw new ApiError(400, e.message, e.details);
  throw new ApiError(500, e.message, e.details);
}

/** Unwrap a Supabase response, throwing on error. */
// Rows are untyped until `supabase gen types` output is added; `any` keeps handlers readable meanwhile.
export function must<T = any>(res: { data: T; error: PostgrestError | null }, what = "Record"): NonNullable<T> {
  dbError(res.error);
  if (res.data === null || res.data === undefined) throw notFound(what);
  return res.data as NonNullable<T>;
}

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const r = schema.safeParse(input);
  if (!r.success) {
    throw badRequest("Invalid request", r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
  }
  return r.data;
}
