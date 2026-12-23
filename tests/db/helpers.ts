import { randomBytes, randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";

export const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/bousla_test";

export const pool = new Pool({ connectionString: TEST_DB_URL, max: 20 });

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function randomReference(): string {
  const pick = () =>
    Array.from(randomBytes(4), (b) => ALPHABET[b % 32]).join("");
  return `BSL-${pick()}-${pick()}`;
}

export async function createUser(email = `s-${randomUUID()}@example.test`): Promise<{ id: string; email: string }> {
  const { rows } = await pool.query<{ id: string }>(
    "insert into auth.users (email) values ($1) returning id",
    [email],
  );
  return { id: rows[0].id, email };
}

export async function grantRole(userId: string, role: "staff" | "admin" | "approver"): Promise<void> {
  await pool.query("insert into public.user_roles (user_id, role) values ($1, $2) on conflict do nothing", [
    userId,
    role,
  ]);
}

export interface EventOptions {
  capacity?: number;
  registration_open?: boolean;
  checkin_opens_at?: string | null;
  checkin_closes_at?: string | null;
  registration_closes_at?: string | null;
}

export async function createEvent(opts: EventOptions = {}): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into public.events (slug, title_en, title_ar, capacity, registration_open,
       checkin_opens_at, checkin_closes_at, registration_closes_at)
     values ($1, 'Test', 'اختبار', $2, $3, $4, $5, $6) returning id`,
    [
      `t-${randomUUID().slice(0, 12)}`,
      opts.capacity ?? 10,
      opts.registration_open ?? true,
      opts.checkin_opens_at ?? null,
      opts.checkin_closes_at ?? null,
      opts.registration_closes_at ?? null,
    ],
  );
  return rows[0].id;
}

/** Run `fn` inside a transaction as a given database role, like PostgREST does. */
export async function asRole<T>(
  role: "anon" | "authenticated" | "service_role",
  sub: string | null,
  fn: (c: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(`set local role ${role}`);
    await client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify(sub ? { sub, role } : { role }),
    ]);
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export interface RegisterResult {
  outcome: string;
  ticket_id?: string;
  registration_id?: string;
  reference?: string;
  ticket_status?: string;
}

export function newTokenHash(): Buffer {
  return randomBytes(32);
}

/** Calls register_for_event as service_role (how the server does it). */
export async function register(
  user: { id: string; email: string },
  eventId: string,
  overrides: Partial<{ reference: string; tokenHash: Buffer }> = {},
): Promise<RegisterResult & { tokenHash: Buffer }> {
  const tokenHash = overrides.tokenHash ?? newTokenHash();
  const result = await asRole("service_role", null, async (c) => {
    const { rows } = await c.query<{ r: RegisterResult }>(
      `select public.register_for_event($1, $2, $3, 'Test Student', 'Test School', 'grade_11',
         'cairo', null, 'en', false, true, $4, $5, 'v1.ciphertext') as r`,
      [user.id, user.email, eventId, overrides.reference ?? randomReference(), tokenHash],
    );
    return rows[0].r;
  });
  return { ...result, tokenHash };
}

export async function rpc<T = Record<string, unknown>>(sql: string, params: unknown[]): Promise<T> {
  return asRole("service_role", null, async (c) => {
    const { rows } = await c.query<{ r: T }>(sql, params);
    return rows[0].r;
  });
}

export const approve = (staffId: string, eventId: string, tokenHash: Buffer | null, reference: string | null = null) =>
  rpc<{ outcome: string; checked_in_at?: string; full_name?: string }>(
    "select public.approve_check_in($1, $2, $3, $4, $5) as r",
    [staffId, eventId, tokenHash, reference, tokenHash ? "qr" : "manual"],
  );

export const lookup = (staffId: string, eventId: string, tokenHash: Buffer | null, reference: string | null = null) =>
  rpc<{ outcome: string; full_name?: string; reference?: string }>(
    "select public.lookup_ticket($1, $2, $3, $4) as r",
    [staffId, eventId, tokenHash, reference],
  );

export const setStatus = (adminId: string, ticketId: string, action: string, reason: string | null = null) =>
  rpc<{ outcome: string; ticket_status?: string }>("select public.set_ticket_status($1, $2, $3, $4) as r", [
    adminId,
    ticketId,
    action,
    reason,
  ]);
