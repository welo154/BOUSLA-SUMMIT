import { describe, expect, it } from "vitest";
import { asRole, createEvent, createUser, grantRole, lookup, newTokenHash, pool, randomReference, rpc } from "./helpers";

/*
 * Grade 9 for the summit, parent tickets and pickup-point seat limits
 * (20261215000100_parents_and_grades.sql). Seeded prices: summit 100,
 * summit + bus 150.
 */

interface BookResult {
  outcome: string;
  day?: string;
  order_id?: string;
  amount_egp?: number;
  order_status?: string;
  reference?: string;
}

async function twoDays(opts: { capacity?: number } = {}) {
  const summit = await createEvent({ capacity: opts.capacity ?? 10 });
  const workshop = await createEvent({ capacity: 10 });
  await pool.query("update public.events set allowed_school_years = $2 where id = $1", [
    summit,
    ["grade_9", "grade_10", "grade_11", "grade_12"],
  ]);
  await pool.query("update public.events set kind = 'workshop', allowed_school_years = $2 where id = $1", [
    workshop,
    ["grade_10", "grade_11", "grade_12"],
  ]);
  return { summit, workshop };
}

async function createPoint(eventId: string, seatLimit: number | null = null) {
  const { rows } = await pool.query<{ id: string }>(
    "insert into public.transport_points (event_id, name_en, name_ar, seat_limit) values ($1, 'Point', 'نقطة', $2) returning id",
    [eventId, seatLimit],
  );
  return rows[0].id;
}

interface StudentOpts {
  summit?: boolean;
  workshop?: boolean;
  year?: string;
  summitBus?: boolean | null;
  summitPoint?: string | null;
}

function bookStudent(user: { id: string; email: string }, ev: { summit: string; workshop: string }, o: StudentOpts) {
  return rpc<BookResult>(
    `select public.book_tickets($1, $2, $3, $4, $5, $6, 'Test Student', 'Test School', $7, 'igcse', 'cairo', null,
       'en', false, true, $8, $9, null, null, null, $10, $11, 'v1.ciphertext') as r`,
    [
      user.id,
      user.email,
      ev.summit,
      ev.workshop,
      o.summit ?? false,
      o.workshop ?? false,
      o.year ?? "grade_11",
      o.summitBus ?? null,
      o.summitPoint ?? null,
      randomReference(),
      newTokenHash(),
    ],
  );
}

interface ParentOpts {
  childEmail?: string;
  bus?: boolean | null;
  point?: string | null;
  interests?: string[] | null;
}

function bookParent(user: { id: string; email: string }, summit: string, o: ParentOpts = {}) {
  return rpc<BookResult>(
    `select public.book_parent_ticket($1, $2, $3, 'Test Parent', '01012345678', 'giza', 'mother', 'Test Child', $4,
       'Test School', 'grade_11', 'Engineer', 'bachelor', 'school', $5, 'en', false, true, $6, $7, $8, $9,
       'v1.ciphertext') as r`,
    [
      user.id,
      user.email,
      summit,
      o.childEmail ?? "child@example.test",
      o.interests ?? ["fees", "majors"],
      o.bus ?? null,
      o.point ?? null,
      randomReference(),
      newTokenHash(),
    ],
  );
}

/** Pays every open order of a user (as an approved receipt would). */
async function markPaid(userId: string) {
  await pool.query("update public.orders set status = 'paid', paid_at = now(), hold_expires_at = null where user_id = $1", [userId]);
  await pool.query("update public.tickets set status = 'active' where user_id = $1 and status = 'pending_payment'", [userId]);
}

async function admin() {
  const a = await createUser();
  await grantRole(a.id, "admin");
  return a;
}

describe("grade 9", () => {
  it("can book the summit but not the workshop day", async () => {
    const ev = await twoDays();
    expect(await bookStudent(await createUser(), ev, { summit: true, year: "grade_9" })).toMatchObject({ outcome: "booked" });
    expect(await bookStudent(await createUser(), ev, { workshop: true, year: "grade_9" })).toMatchObject({
      outcome: "grade_not_allowed",
      day: "workshop",
    });
  });

  it("the migration opened the real summit to grade 9 and kept the workshop at 10–12", async () => {
    const { rows } = await pool.query<{ kind: string; allowed_school_years: string[] }>(
      "select kind, allowed_school_years from public.events where slug in ('bousla-summit', 'bousla-workshop')",
    );
    const by = Object.fromEntries(rows.map((r) => [r.kind, r.allowed_school_years]));
    expect(by.summit).toEqual(["grade_9", "grade_10", "grade_11", "grade_12"]);
    expect(by.workshop).toEqual(["grade_10", "grade_11", "grade_12"]);
  });

  it("blocks changing the grade to 9 while holding a workshop ticket", async () => {
    const ev = await twoDays();
    const user = await createUser();
    expect(await bookStudent(user, ev, { workshop: true, year: "grade_10" })).toMatchObject({ outcome: "booked" });

    await expect(
      asRole("authenticated", user.id, (c) =>
        c.query("update public.profiles set school_year = 'grade_9' where id = $1", [user.id]),
      ),
    ).rejects.toThrow(/grade_locked/);
    // Other grades the workshop allows are fine.
    await asRole("authenticated", user.id, (c) =>
      c.query("update public.profiles set school_year = 'grade_12' where id = $1", [user.id]),
    );
    // Booking the summit with grade 9 on top is refused the same way.
    await markPaid(user.id);
    expect(await bookStudent(user, ev, { summit: true, year: "grade_9" })).toMatchObject({ outcome: "grade_locked" });
  });

  it("allows the change once the workshop ticket is cancelled", async () => {
    const ev = await twoDays();
    const user = await createUser();
    await bookStudent(user, ev, { workshop: true, year: "grade_10" });
    await pool.query("update public.tickets set status = 'cancelled' where user_id = $1", [user.id]);
    await asRole("authenticated", user.id, (c) =>
      c.query("update public.profiles set school_year = 'grade_9' where id = $1", [user.id]),
    );
  });
});

describe("book_parent_ticket", () => {
  it("books the summit at the student price with a parent profile and no school", async () => {
    const ev = await twoDays();
    const parent = await createUser();
    expect(await bookParent(parent, ev.summit)).toMatchObject({ outcome: "booked", amount_egp: 100, order_status: "awaiting_payment" });

    const { rows } = await pool.query(
      "select attendee_type, school_name, school_year, relation, child_name, child_email, interests from public.profiles where id = $1",
      [parent.id],
    );
    expect(rows[0]).toEqual({
      attendee_type: "parent",
      school_name: null,
      school_year: null,
      relation: "mother",
      child_name: "Test Child",
      child_email: "child@example.test",
      interests: ["fees", "majors"],
    });
    const t = await pool.query("select status from public.tickets where user_id = $1", [parent.id]);
    expect(t.rows).toEqual([{ status: "pending_payment" }]);
  });

  it("prices the bus like a student's and stores the pickup point", async () => {
    const ev = await twoDays();
    const point = await createPoint(ev.summit);
    const parent = await createUser();
    expect(await bookParent(parent, ev.summit, { bus: true, point })).toMatchObject({ outcome: "booked", amount_egp: 150 });
    const { rows } = await pool.query("select needs_transport, transport_point_id from public.registrations where user_id = $1", [parent.id]);
    expect(rows[0]).toEqual({ needs_transport: true, transport_point_id: point });
    expect(await bookParent(await createUser(), ev.summit, { bus: null })).toMatchObject({ outcome: "transport_required" });
  });

  it("allows at most two parents per child email (case-insensitive), counting only seats held", async () => {
    const ev = await twoDays();
    const p1 = await createUser();
    expect(await bookParent(p1, ev.summit, { childEmail: "kid@example.test" })).toMatchObject({ outcome: "booked" });
    expect(await bookParent(await createUser(), ev.summit, { childEmail: "KID@example.test" })).toMatchObject({ outcome: "booked" });
    expect(await bookParent(await createUser(), ev.summit, { childEmail: "kid@example.test" })).toMatchObject({ outcome: "parent_limit" });

    // A cancelled parent frees the slot.
    await pool.query("update public.tickets set status = 'cancelled' where user_id = $1", [p1.id]);
    expect(await bookParent(await createUser(), ev.summit, { childEmail: "kid@example.test" })).toMatchObject({ outcome: "booked" });
  });

  it("rejects the parent's own email as the child's", async () => {
    const ev = await twoDays();
    const parent = await createUser();
    expect(await bookParent(parent, ev.summit, { childEmail: parent.email.toUpperCase() })).toMatchObject({ outcome: "own_email" });
  });

  it("shares the summit capacity with students", async () => {
    const ev = await twoDays({ capacity: 1 });
    expect(await bookStudent(await createUser(), ev, { summit: true })).toMatchObject({ outcome: "booked" });
    expect(await bookParent(await createUser(), ev.summit)).toMatchObject({ outcome: "sold_out" });
  });

  it("keeps student and parent accounts apart while they hold tickets", async () => {
    const ev = await twoDays();
    const student = await createUser();
    await bookStudent(student, ev, { summit: true });
    await markPaid(student.id);
    expect(await bookParent(student, ev.summit)).toMatchObject({ outcome: "wrong_audience" });

    const parent = await createUser();
    await bookParent(parent, ev.summit);
    await markPaid(parent.id);
    expect(await bookStudent(parent, ev, { workshop: true })).toMatchObject({ outcome: "wrong_audience" });
  });

  it("refuses a second booking and a closed summit", async () => {
    const ev = await twoDays();
    const parent = await createUser();
    await bookParent(parent, ev.summit);
    expect(await bookParent(parent, ev.summit)).toMatchObject({ outcome: "pending_order" });

    const closed = await createEvent({ registration_open: false });
    expect(await bookParent(await createUser(), closed)).toMatchObject({ outcome: "closed" });
    // Only summit-kind events can be booked by parents.
    expect(await bookParent(await createUser(), ev.workshop)).toMatchObject({ outcome: "event_not_found" });
  });

  it("is not callable by clients and the scanner shows the parent", async () => {
    const ev = await twoDays();
    const parent = await createUser();
    await expect(
      asRole("authenticated", parent.id, (c) =>
        c.query("select public.book_parent_ticket($1, $2, $3, 'P', '010', 'giza', 'mother', 'C', 'c@x.test', null, null, null, null, null, null, 'en', false, true, null, null, 'BSL-AAAA-AAAA', '\\x00', 'x')", [
          parent.id,
          parent.email,
          ev.summit,
        ]),
      ),
    ).rejects.toThrow(/permission denied/);

    const tokenHash = newTokenHash();
    await rpc(
      `select public.book_parent_ticket($1, $2, $3, 'Test Parent', '01012345678', 'giza', 'father', 'Mona', 'mona@example.test',
         null, null, null, null, null, null, 'en', false, true, null, null, $4, $5, 'v1.ciphertext') as r`,
      [parent.id, parent.email, ev.summit, randomReference(), tokenHash],
    );
    await pool.query("update public.tickets set status = 'active' where user_id = $1", [parent.id]);
    const staff = await createUser();
    await grantRole(staff.id, "staff");
    const res = await lookup(staff.id, ev.summit, tokenHash);
    expect(res).toMatchObject({ outcome: "valid", attendee_type: "parent", relation: "father", child_name: "Mona", school_year: null });
  });

  it("counts parents in event stats and the admin list", async () => {
    const ev = await twoDays();
    await bookStudent(await createUser(), ev, { summit: true });
    await bookParent(await createUser(), ev.summit);
    const stats = await rpc<{ parents: number; pending_payment: number }>("select public.event_stats($1) as r", [ev.summit]);
    expect(stats).toMatchObject({ parents: 1, pending_payment: 2 });
    const { rows } = await pool.query("select attendee_type from public.admin_students where event_id = $1 order by attendee_type", [ev.summit]);
    expect(rows.map((r) => r.attendee_type)).toEqual(["parent", "student"]);
  });
});

describe("pickup point seat limits", () => {
  it("stops booking a full point for students and parents, counting held seats", async () => {
    const ev = await twoDays();
    const point = await createPoint(ev.summit, 2);
    const other = await createPoint(ev.summit);
    expect(await bookStudent(await createUser(), ev, { summit: true, summitBus: true, summitPoint: point })).toMatchObject({ outcome: "booked" });
    expect(await bookParent(await createUser(), ev.summit, { bus: true, point })).toMatchObject({ outcome: "booked" });
    expect(await bookStudent(await createUser(), ev, { summit: true, summitBus: true, summitPoint: point })).toMatchObject({
      outcome: "transport_full",
      day: "summit",
    });
    expect(await bookParent(await createUser(), ev.summit, { bus: true, point })).toMatchObject({ outcome: "transport_full" });
    // Other points and "no bus" still work.
    expect(await bookStudent(await createUser(), ev, { summit: true, summitBus: true, summitPoint: other })).toMatchObject({ outcome: "booked" });
    expect(await bookStudent(await createUser(), ev, { summit: true, summitBus: false })).toMatchObject({ outcome: "booked" });

    const seats = await rpc<Record<string, number>>("select public.transport_point_seats($1) as r", [ev.summit]);
    expect(seats).toEqual({ [point]: 2 });
  });

  it("lets a student keep their point but not move into a full one; admins can", async () => {
    const ev = await twoDays();
    const full = await createPoint(ev.summit, 1);
    const open = await createPoint(ev.summit);
    await bookStudent(await createUser(), ev, { summit: true, summitBus: true, summitPoint: full });
    const mover = await createUser();
    await bookStudent(mover, ev, { summit: true, summitBus: true, summitPoint: open });
    const reg = (await pool.query<{ id: string }>("select id from public.registrations where user_id = $1", [mover.id])).rows[0].id;

    const set = (actor: string, point: string) =>
      rpc<{ outcome: string }>("select public.set_transport_choice($1, $2, true, $3) as r", [actor, reg, point]);
    expect(await set(mover.id, full)).toEqual({ outcome: "transport_full" });
    expect(await set(mover.id, open)).toEqual({ outcome: "updated" });
    expect(await set((await admin()).id, full)).toEqual({ outcome: "updated" });
    // Already at the (now over-full) point: staying is fine.
    expect(await set(mover.id, full)).toEqual({ outcome: "updated" });
  });

  it("admins set and clear the limit", async () => {
    const ev = await twoDays();
    const a = await admin();
    const r = await rpc<{ outcome: string; id: string }>("select public.save_transport_point($1, $2, null, $3) as r", [
      a.id,
      ev.summit,
      { name_en: "Maadi", name_ar: "المعادي", seat_limit: "45" },
    ]);
    expect(r.outcome).toBe("created");
    const limit = async () => (await pool.query("select seat_limit from public.transport_points where id = $1", [r.id])).rows[0].seat_limit;
    expect(await limit()).toBe(45);
    await rpc("select public.save_transport_point($1, $2, $3, $4) as r", [a.id, ev.summit, r.id, { name_en: "Maadi", name_ar: "المعادي", seat_limit: "" }]);
    expect(await limit()).toBeNull();
  });
});
