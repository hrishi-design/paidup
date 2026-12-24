/**
 * Thin client for the PaidUp REST API (/api/v1), authenticated with an org API key.
 * The MCP server never touches the database directly: every rule (org scoping,
 * demo mode, payment validation) lives in the API.
 */
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export class PaidUpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export interface ApiOptions {
  baseUrl: string;   // e.g. https://paidup.example.com or http://localhost:3000
  apiKey: string;    // pu_live_...
  fetch?: Fetch;
}

export function createApi({ baseUrl, apiKey, fetch: f = fetch }: ApiOptions) {
  const root = baseUrl.replace(/\/+$/, "") + "/api/v1";

  async function request<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await f(root + path, {
        method,
        headers: {
          authorization: `Bearer ${apiKey}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw new PaidUpError(0, `Could not reach PaidUp at ${baseUrl}: ${(e as Error).message}`);
    }
    if (res.status === 204) return undefined as T;
    const type = res.headers.get("content-type") ?? "";
    const data = type.includes("json") ? await res.json() : await res.text();
    if (!res.ok) {
      const msg = typeof data === "object" && data && "error" in data ? String((data as any).error) : `HTTP ${res.status}`;
      throw new PaidUpError(res.status, res.status === 401 ? `${msg}. Check PAIDUP_API_KEY.` : msg);
    }
    return data as T;
  }

  return {
    get: <T = any>(path: string) => request<T>("GET", path),
    post: <T = any>(path: string, body: unknown = {}) => request<T>("POST", path, body),
    patch: <T = any>(path: string, body: unknown) => request<T>("PATCH", path, body),
  };
}

export type Api = ReturnType<typeof createApi>;

export const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
