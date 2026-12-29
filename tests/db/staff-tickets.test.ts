import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { asRole, createEvent, createUser, grantRole, lookup, newTokenHash, pool, randomReference, rpc } from "./helpers";

/*
 * Staff register themselves with a staff promo code: free workshop, only the
 * bus is paid (20261229000200_staff_promo_codes.sql).
 */

interface BookResult {
  outcome: string;
  order_id?: string;
  amount_egp?: number;
  order_status?: string;
  reference?: string;
}
type User = { id: string; email: string };

async function setup(opts: { capacity?: number; open?: boolean } = {}) {
  const admin = await createUser();
  await grantRole(admin.id, "admin");
  const workshop = await createEvent({ capacity: opts.capacity ?? 10, registration_open: opts.open ?? true });
  await pool.query("update public.events set kind = 'workshop' where id = $1", [workshop]);
  const { rows } = await pool.query<{ id: string }>(
    "insert into public.transport_points (event_id, name_en, name_ar, seat_limit) values ($1, 'Point', 'نقطة', 1) returning id",
    [workshop],
  );
  return { admin, workshop, point: rows[0].id };
}

const uniq = (p: string) => `${p}-${randomUUID().slice(0, 6).toUpperCase()}`;

async function staffCode(adminId: string, o: { bus?: number | null; uses?: number; expires?: string } = {}) {
  const code = uniq("STAFF");
  const r = await rpc<{ outcome: string; id: string; field?: string }>("select public.create_promo_batch($1, $2, $3) as r", [
    adminId,
    JSON.stringify({
      name: code,
      kind: "staff",
      bus_price_egp: o.bus === undefined ? 50 : o.bus,
      discount_kind: "percent",
      discount_value: 100,
      uses_per_code: o.uses ?? 50,
      expires_at: o.expires ?? "",
    }),
    [code],
  ]);
  return { ...r, code };
}

function registerStaff(user: User, workshop: string, code: string | null, o: { bus?: boolean | null; point?: string | null; privacy?: boolean } = {}) {
  return rpc<BookResult>(
    `select public.register_staff($1, $2, $3, 'Test Staff', null, 'en', $4, $5, null, $6, $7, 'v1.ciphertext', $8, $9) as r`,
    [user.id, user.email, workshop, o.bus === undefined ? false : o.bus, o.point ?? null, randomReference(), newTokenHash(), code, o.privacy ?? true],
  );
}

const ticketStatus = async (userId: string) =>
  (await pool.query("select status from public.tickets where user_id = $1", [userId])).rows[0]?.status;
const emails = async (userId: string) =>
  (await pool.query("select kind from public.email_outbox where user_id = $1 order by created_at", [userId])).rows.map((r) => r.kind);

describe("staff promo codes", () => {
  it("is free without the bus, even while public registration is closed", async () => {
    const { admin, workshop } = await setup({ open: false });
    const { code } = await staffCode(admin.id);
    const u = await createUser();
    // Typed in lower case with a space.
    expect(await registerStaff(u, workshop, ` ${code.toLowerCase()}`)).toMatchObject({ outcome: "booked", amount_egp: 0, order_status: "paid" });
    expect(await ticketStatus(u.id)).toBe("active");
    expect(await emails(u.id)).toEqual(["registration_confirmation"]);
  });

  it("charges the code's own bus price, and approving the payment issues the ticket", async () => {
    const { admin, workshop, point } = await setup();
    const { code } = await staffCode(admin.id, { bus: 70 });
    const u = await createUser();
    const r = await registerStaff(u, workshop, code, { bus: true, point });
    expect(r).toMatchObject({ outcome: "booked", amount_egp: 70, order_status: "awaiting_payment" });
    expect(await ticketStatus(u.id)).toBe("pending_payment");
    expect(await emails(u.id)).toEqual(["payment_pending"]);
    await rpc("select public.review_order($1, $2, 'approve', null) as r", [admin.id, r.order_id]);
    expect(await ticketStatus(u.id)).toBe("active");
    const shown = await pool.query("select promo_code, amount_egp from public.admin_orders where order_id = $1", [r.order_id]);
    expect(shown.rows[0]).toEqual({ promo_code: code, amount_egp: 70 });
    // The meeting point had one seat.
    expect(await registerStaff(await createUser(), workshop, code, { bus: true, point })).toMatchObject({ outcome: "transport_full" });
  });

  it("a free bus needs no payment", async () => {
    const { admin, workshop, point } = await setup();
    const { code } = await staffCode(admin.id, { bus: 0 });
    expect(await registerStaff(await createUser(), workshop, code, { bus: true, point })).toMatchObject({ outcome: "booked", amount_egp: 0, order_status: "paid" });
  });

  it("a changed bus price applies from then on; the kind of a code can't change", async () => {
    const { admin, workshop, point } = await setup();
    const { id, code } = await staffCode(admin.id);
    const data = { name: code, kind: "discount", bus_price_egp: 65, discount_kind: "percent", discount_value: 100, uses_per_code: 50 };
    const update = (d: object) => rpc("select public.update_promo_batch($1, $2, $3) as r", [admin.id, id, JSON.stringify(d)]);
    expect(await update(data)).toEqual({ outcome: "updated" });
    expect(await update({ ...data, bus_price_egp: -1 })).toEqual({ outcome: "invalid", field: "bus_price_egp" });
    expect(await update({ ...data, bus_price_egp: null })).toEqual({ outcome: "invalid", field: "bus_price_egp" });
    expect((await pool.query("select kind, bus_price_egp from public.admin_promo_batches where id = $1", [id])).rows[0]).toEqual({ kind: "staff", bus_price_egp: 65 });
    expect(await registerStaff(await createUser(), workshop, code, { bus: true, point })).toMatchObject({ amount_egp: 65 });
  });

  it("refuses missing, unknown, expired, switched-off and used-up codes, and saves nothing", async () => {
    const { admin, workshop } = await setup();
    const u = await createUser();
    expect(await registerStaff(u, workshop, null)).toEqual({ outcome: "promo_invalid" });
    expect(await registerStaff(u, workshop, "NOPE-1234")).toEqual({ outcome: "promo_invalid" });
    const old = await staffCode(admin.id, { expires: "2020-01-01T00:00:00Z" });
    expect(await registerStaff(u, workshop, old.code)).toEqual({ outcome: "promo_expired" });
    const off = await staffCode(admin.id);
    await pool.query("update public.promo_batches set is_active = false where id = $1", [off.id]);
    expect(await registerStaff(u, workshop, off.code)).toEqual({ outcome: "promo_invalid" });
    const one = await staffCode(admin.id, { uses: 1 });
    expect((await registerStaff(await createUser(), workshop, one.code)).outcome).toBe("booked");
    expect(await registerStaff(u, workshop, one.code)).toEqual({ outcome: "promo_used_up" });
    expect((await pool.query("select 1 from public.orders where user_id = $1", [u.id])).rowCount).toBe(0);
  });

  it("two people can't share the last use", async () => {
    const { admin, workshop } = await setup();
    const { code } = await staffCode(admin.id, { uses: 1 });
    const users = await Promise.all(Array.from({ length: 5 }, () => createUser()));
    const r = await Promise.all(users.map((u) => registerStaff(u, workshop, code)));
    expect(r.filter((x) => x.outcome === "booked")).toHaveLength(1);
    expect(r.filter((x) => x.outcome === "promo_used_up")).toHaveLength(4);
  });

  it("staff codes and school codes only work in their own form", async () => {
    const { admin, workshop, point } = await setup();
    const { code } = await staffCode(admin.id);
    const school = uniq("NILE");
    await rpc("select public.create_promo_batch($1, $2, $3) as r", [
      admin.id,
      JSON.stringify({ name: school, discount_kind: "percent", discount_value: 100, uses_per_code: 5 }),
      [school],
    ]);
    const u = await createUser();
    expect(await registerStaff(u, workshop, school)).toEqual({ outcome: "promo_invalid" });
    const book = (c: string) =>
      rpc<BookResult>(
        `select public.book_tickets($1, $2, null, $3, false, true, 'Test Student', 'School', 'grade_11', 'igcse', 'cairo', null,
           'en', false, true, null, null, false, null, null, $4, $5, 'v1.ciphertext', $6) as r`,
        [u.id, u.email, workshop, randomReference(), newTokenHash(), c],
      );
    expect(await book(code)).toEqual({ outcome: "promo_staff_code" });
    expect(await rpc("select public.check_promo_code(null, $1) as r", [code])).toEqual({ outcome: "staff_code" });
    expect(await rpc("select public.check_staff_code(null, $1) as r", [code])).toEqual({ outcome: "valid", code, bus_price_egp: 50 });
    expect(await rpc("select public.check_staff_code(null, $1) as r", [school])).toEqual({ outcome: "invalid" });
    expect(await book(school)).toMatchObject({ outcome: "booked", amount_egp: 0 });
    expect(point).toBeTruthy();
  });

  it("only admins make codes, and only the server can call these functions", async () => {
    const { workshop } = await setup();
    const actor = await createUser();
    await grantRole(actor.id, "approver");
    expect(await staffCode(actor.id)).toMatchObject({ outcome: "forbidden" });
    for (const role of ["anon", "authenticated"] as const) {
      await expect(asRole(role, actor.id, (c) => c.query("select public.check_staff_code(null, 'X')"))).rejects.toThrow(/permission denied/);
      await expect(
        asRole(role, actor.id, (c) =>
          c.query("select public.register_staff($1, 'a@b.c', $2, 'x', null, 'en', false, null, null, 'r', '\\x00', 'c', 'X', true)", [actor.id, workshop]),
        ),
      ).rejects.toThrow(/permission denied/);
    }
  });

  it("gives a team member a ticket without touching their permissions, and nobody a role", async () => {
    const { admin, workshop } = await setup();
    const { code } = await staffCode(admin.id);
    const member = await createUser();
    await grantRole(member.id, "staff");
    const other = await createUser();
    const r = await registerStaff(member, workshop, code);
    await registerStaff(other, workshop, code);
    const roles = await pool.query("select user_id, role from public.user_roles where user_id = any($1)", [[member.id, other.id]]);
    expect(roles.rows).toEqual([{ user_id: member.id, role: "staff" }]);
    expect(await lookup(admin.id, workshop, null, r.reference!)).toMatchObject({ outcome: "valid", attendee_type: "staff" });
  });

  it("asks for the bus answer and the privacy tick, and stops at the workshop's capacity", async () => {
    const { admin, workshop } = await setup({ capacity: 1 });
    const { code } = await staffCode(admin.id);
    const u = await createUser();
    expect(await registerStaff(u, workshop, code, { bus: null })).toMatchObject({ outcome: "transport_required" });
    await expect(registerStaff(u, workshop, code, { privacy: false })).rejects.toThrow(/privacy/);
    expect((await registerStaff(u, workshop, code)).outcome).toBe("booked");
    expect(await registerStaff(await createUser(), workshop, code)).toMatchObject({ outcome: "sold_out" });
  });

  it("one ticket per person; an expired hold gives the code's use back", async () => {
    const { admin, workshop, point } = await setup();
    const { code } = await staffCode(admin.id, { uses: 1 });
    const u = await createUser();
    const first = await registerStaff(u, workshop, code, { bus: true, point });
    expect(await registerStaff(u, workshop, code)).toMatchObject({ outcome: "pending_order" });
    await pool.query("update public.orders set hold_expires_at = now() - interval '1 minute' where id = $1", [first.order_id]);
    expect(await registerStaff(u, workshop, code)).toMatchObject({ outcome: "booked", amount_egp: 0 });
    expect(await registerStaff(u, workshop, code)).toMatchObject({ outcome: "already_registered" });
  });

  it("can't be turned into a discounted student booking", async () => {
    const { admin, workshop } = await setup();
    const { code } = await staffCode(admin.id);
    const summit = await createEvent({ capacity: 10 });
    const u = await createUser();
    await registerStaff(u, workshop, code);
    await expect(
      rpc(
        `select public.book_tickets($1, $2, $3, $4, true, false, 'Test Staff', 'School', 'grade_11', 'igcse', 'cairo', null,
           'en', false, true, null, null, null, null, null, $5, $6, 'v1.ciphertext') as r`,
        [u.id, u.email, summit, workshop, randomReference(), newTokenHash()],
      ),
    ).rejects.toThrow(/staff_ticket_held/);
  });
});
