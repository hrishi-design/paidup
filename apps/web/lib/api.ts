"use client";

export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown) { super(message); }
}

const ORG_KEY = "paidup.org";
export const currentOrg = () => (typeof window === "undefined" ? null : localStorage.getItem(ORG_KEY));
export const setCurrentOrg = (id: string | null) => (id ? localStorage.setItem(ORG_KEY, id) : localStorage.removeItem(ORG_KEY));

/** Call the PaidUp API as the signed-in user, for the organisation picked in the header. */
export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const org = currentOrg();
  if (org) headers["x-org-id"] = org;
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) { headers["content-type"] = "application/json"; body = JSON.stringify(opts.body); }
  const res = await fetch(`/api/v1${path}`, { method: opts.method ?? (body ? "POST" : "GET"), headers, body, credentials: "same-origin" });
  if (res.status === 204) return undefined as T;
  const type = res.headers.get("content-type") ?? "";
  const data = type.includes("json") ? await res.json() : await res.text();
  if (!res.ok) throw new ApiError(res.status, (data as any)?.error ?? `HTTP ${res.status}`, (data as any)?.details);
  return data as T;
}

/** Link for file downloads (plain links cannot send headers, so the org goes in the query). */
export function downloadUrl(path: string): string {
  const org = currentOrg();
  return `/api/v1${path}${org ? `${path.includes("?") ? "&" : "?"}org=${org}` : ""}`;
}

export const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "" && v !== false) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
