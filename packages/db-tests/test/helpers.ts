import pg from "pg";

/**
 * Connect the way PostgREST does: log in as `authenticator`, then SET ROLE to
 * anon / authenticated / service_role with JWT claims. Connecting as `postgres`
 * would bypass the access checks we want to test.
 */
export const DB_URL = process.env.PAIDUP_TEST_DB_URL ?? "postgresql://authenticator:postgres@127.0.0.1:54322/postgres";
export const DEMO_ORG = "d3000000-0000-4000-8000-000000000001";
export const DEMO_USER = "d3000000-0000-4000-8000-0000000000aa";
export const OUTSIDER = "0e000000-0000-4000-8000-0000000000ee";

export type Role = "anon" | "authenticated" | "service_role";

export class Session {
  constructor(private client: pg.Client) {}

  async as(role: Role, userId?: string) {
    const claims = JSON.stringify({ role, ...(userId ? { sub: userId } : {}) });
    await this.client.query(`select set_config('role', $1, true), set_config('request.jwt.claims', $2, true)`, [role, claims]);
  }

  async query<T extends pg.QueryResultRow = any>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.client.query<T>(sql, params)).rows;
  }

  async one<T extends pg.QueryResultRow = any>(sql: string, params: unknown[] = []): Promise<T> {
    const rows = await this.query<T>(sql, params);
    if (rows.length !== 1) throw new Error(`Expected 1 row, got ${rows.length}`);
    return rows[0]!;
  }

  /** Run a statement that should fail, inside a savepoint so the transaction survives. */
  async fails(sql: string, params: unknown[] = []): Promise<string> {
    await this.client.query("savepoint expect_fail");
    try {
      await this.client.query(sql, params);
    } catch (e) {
      await this.client.query("rollback to savepoint expect_fail");
      return (e as Error).message;
    }
    await this.client.query("release savepoint expect_fail");
    throw new Error(`Expected failure but succeeded: ${sql}`);
  }
}

export const ADMIN_DB_URL = process.env.PAIDUP_ADMIN_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

/** A second signed-up user who is not a member of the demo org (created once, as the database owner). */
export async function ensureOutsider() {
  const admin = new pg.Client({ connectionString: ADMIN_DB_URL });
  await admin.connect();
  try {
    await admin.query(
      `insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
       values ('00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated', 'outsider@example.com', now(), now())
       on conflict (id) do nothing`, [OUTSIDER]);
  } finally {
    await admin.end();
  }
}

/** Each test runs in a transaction that is rolled back, so the seeded demo data never changes. */
export async function withTx(fn: (s: Session) => Promise<void>) {
  const client = new pg.Client({ connectionString: DB_URL });
  await client.connect();
  try {
    await client.query("begin");
    await fn(new Session(client));
  } finally {
    await client.query("rollback").catch(() => {});
    await client.end();
  }
}
