import { describe, expect, it } from "vitest";
import { asRole, createEvent, createUser, grantRole, lookup, newTokenHash, pool, randomReference, rpc } from "./helpers";

/* Free workshop tickets for staff (20261229000100_staff_workshop_tickets.sql). Staff bus price: 50. */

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

function bookStaff(adminId: string, user: User, workshop: string, o: { bus?: boolean | null; point?: string | null; faculty?: string | null } = {}) {
  return rpc<BookResult>(
    `select public.book_staff_ticket($1, $2, $3, $4, 'Test Staff', null, 'en', $5, $6, $7, $8, $9, 'v1.ciphertext') as r`,
    [adminId, user.id, user.email, workshop, o.bus === undefined ? false : o.bus, o.point ?? null, o.faculty ?? null, randomReference(), newTokenHash()],
  );
}

const ticketStatus = async (userId: string) =>
  (await pool.query("select status from public.tickets where user_id = $1", [userId])).rows[0]?.status;
const emails = async (userId: string) =>
  (await pool.query("select kind from public.email_outbox where user_id = $1 order by created_at", [userId])).rows.map((r) => r.kind);

describe("staff workshop tickets", () => {
  it("is free without the bus, even while registration is closed", async () => {
    const { admin, workshop } = await setup({ open: false });
    const u = await createUser();
    expect(await bookStaff(admin.id, u, workshop)).toMatchObject({ outcome: "booked", amount_egp: 0, order_status: "paid" });
    expect(await ticketStatus(u.id)).toBe("active");
    expect(await emails(u.id)).toEqual(["registration_confirmation"]);
  });

  it("costs only the bus price with the bus, and approving it issues the ticket", async () => {
    const { admin, workshop, point } = await setup();
    const u = await createUser();
    const r = await bookStaff(admin.id, u, workshop, { bus: true, point });
    expect(r).toMatchObject({ outcome: "booked", amount_egp: 50, order_status: "awaiting_payment" });
    expect(await ticketStatus(u.id)).toBe("pending_payment");
    expect(await emails(u.id)).toEqual(["payment_pending"]);
    await rpc("select public.review_order($1, $2, 'approve', null) as r", [admin.id, r.order_id]);
    expect(await ticketStatus(u.id)).toBe("active");
    // The meeting point had one seat.
    expect(await bookStaff(admin.id, await createUser(), workshop, { bus: true, point })).toMatchObject({ outcome: "transport_full" });
  });

  it("asks for the bus answer and a meeting point", async () => {
    const { admin, workshop } = await setup();
    const u = await createUser();
    expect(await bookStaff(admin.id, u, workshop, { bus: null })).toMatchObject({ outcome: "transport_required" });
    expect((await bookStaff(admin.id, u, workshop, { bus: true })).outcome).not.toBe("booked");
  });

  it("works for team members and leaves their permissions alone", async () => {
    const { admin, workshop } = await setup();
    const u = await createUser();
    await grantRole(u.id, "staff");
    const r = await bookStaff(admin.id, u, workshop);
    expect(r.outcome).toBe("booked");
    const roles = await pool.query("select role from public.user_roles where user_id = $1", [u.id]);
    expect(roles.rows).toEqual([{ role: "staff" }]);
    // The ticket itself gives nobody a role.
    const other = await createUser();
    await bookStaff(admin.id, other, workshop);
    expect((await pool.query("select 1 from public.user_roles where user_id = $1", [other.id])).rowCount).toBe(0);
  });

  it("is for admins only", async () => {
    const { workshop } = await setup();
    const u = await createUser();
    for (const role of ["staff", "approver"] as const) {
      const actor = await createUser();
      await grantRole(actor.id, role);
      expect(await bookStaff(actor.id, u, workshop)).toEqual({ outcome: "forbidden" });
      expect(await rpc("select public.save_staff_bus_price($1, 0) as r", [actor.id])).toEqual({ outcome: "forbidden" });
    }
    for (const role of ["anon", "authenticated"] as const) {
      await expect(
        asRole(role, u.id, (c) => c.query("select public.save_staff_bus_price($1, 0)", [u.id])),
      ).rejects.toThrow(/permission denied/);
    }
  });

  it("uses a workshop seat and stops when the workshop is full", async () => {
    const { admin, workshop } = await setup({ capacity: 1 });
    expect((await bookStaff(admin.id, await createUser(), workshop)).outcome).toBe("booked");
    expect(await bookStaff(admin.id, await createUser(), workshop)).toMatchObject({ outcome: "sold_out" });
  });

  it("gives one ticket per person, and lets an expired one be added again", async () => {
    const { admin, workshop, point } = await setup();
    const u = await createUser();
    const first = await bookStaff(admin.id, u, workshop, { bus: true, point });
    expect(await bookStaff(admin.id, u, workshop)).toMatchObject({ outcome: "pending_order" });
    await pool.query("update public.orders set hold_expires_at = now() - interval '1 minute' where id = $1", [first.order_id]);
    expect(await bookStaff(admin.id, u, workshop)).toMatchObject({ outcome: "booked", amount_egp: 0 });
    expect(await bookStaff(admin.id, u, workshop)).toMatchObject({ outcome: "already_registered" });
  });

  it("can't be turned into a discounted student booking", async () => {
    const { admin, workshop } = await setup();
    const summit = await createEvent({ capacity: 10 });
    const u = await createUser();
    await bookStaff(admin.id, u, workshop);
    await expect(
      rpc(
        `select public.book_tickets($1, $2, $3, $4, true, false, 'Test Staff', 'School', 'grade_11', 'igcse', 'cairo', null,
           'en', false, true, null, null, null, null, null, $5, $6, 'v1.ciphertext') as r`,
        [u.id, u.email, summit, workshop, randomReference(), newTokenHash()],
      ),
    ).rejects.toThrow(/staff_ticket_held/);
  });

  it("charges a changed price from then on and records it", async () => {
    const { admin, workshop, point } = await setup();
    try {
      expect(await rpc("select public.save_staff_bus_price($1, 60) as r", [admin.id])).toEqual({ outcome: "updated" });
      expect(await rpc("select public.save_staff_bus_price($1, -1) as r", [admin.id])).toEqual({ outcome: "invalid" });
      expect(await bookStaff(admin.id, await createUser(), workshop, { bus: true, point })).toMatchObject({ amount_egp: 60 });
      const log = await pool.query("select details from public.audit_logs where actor_id = $1 and action = 'payments.update_staff_bus_price'", [admin.id]);
      expect(log.rows[0].details).toEqual({ before: 50, after: 60 });
    } finally {
      await rpc("select public.save_staff_bus_price($1, 50) as r", [admin.id]);
    }
  });

  it("shows as staff to the scanner", async () => {
    const { admin, workshop } = await setup();
    const u = await createUser();
    const r = await bookStaff(admin.id, u, workshop);
    expect(await lookup(admin.id, workshop, null, r.reference!)).toMatchObject({ outcome: "valid", attendee_type: "staff" });
  });
});
