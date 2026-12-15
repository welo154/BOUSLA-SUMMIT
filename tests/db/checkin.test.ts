import { afterAll, describe, expect, it } from "vitest";
import { approve, createEvent, createUser, grantRole, lookup, newTokenHash, pool, register, setStatus } from "./helpers";

afterAll(() => pool.end());

async function setup(eventOpts = {}) {
  const eventId = await createEvent({ capacity: 10, ...eventOpts });
  const staff = await createUser();
  await grantRole(staff.id, "staff");
  const admin = await createUser();
  await grantRole(admin.id, "admin");
  const student = await createUser();
  const reg = await register(student, eventId);
  return { eventId, staff, admin, student, reg };
}

describe("lookup_ticket (scan)", () => {
  it("validates a ticket without recording attendance", async () => {
    const { eventId, staff, reg } = await setup();
    const res = await lookup(staff.id, eventId, reg.tokenHash);
    expect(res.outcome).toBe("valid");
    expect(res.full_name).toBe("Test Student");

    const { rows } = await pool.query("select count(*)::int as n from public.check_ins where ticket_id = $1", [
      reg.ticket_id,
    ]);
    expect(rows[0].n).toBe(0);
    const t = await pool.query("select status from public.tickets where id = $1", [reg.ticket_id]);
    expect(t.rows[0].status).toBe("active");
  });

  it("does not expose personal data beyond the minimum", async () => {
    const { eventId, staff, reg } = await setup();
    const res = await lookup(staff.id, eventId, reg.tokenHash);
    expect(Object.keys(res).sort()).toEqual(
      [
        "attendee_type", "checked_in_at", "child_name", "days", "faculty_ar", "faculty_en", "full_name",
        "needs_transport", "outcome", "pickup_ar", "pickup_en", "reference", "relation", "school_year",
        "ticket_id", "ticket_status",
      ].sort(),
    );
  });

  it("rejects unknown tokens, other events and non-staff callers", async () => {
    const { eventId, staff, student, reg } = await setup();
    expect((await lookup(staff.id, eventId, newTokenHash())).outcome).toBe("invalid");
    const otherEvent = await createEvent();
    expect((await lookup(staff.id, otherEvent, reg.tokenHash)).outcome).toBe("wrong_event");
    expect((await lookup(student.id, eventId, reg.tokenHash)).outcome).toBe("forbidden");
  });

  it("supports manual lookup by ticket reference (case-insensitive)", async () => {
    const { eventId, staff, reg } = await setup();
    const res = await lookup(staff.id, eventId, null, reg.reference!.toLowerCase());
    expect(res.outcome).toBe("valid");
    expect(res.reference).toBe(reg.reference);
  });
});

describe("approve_check_in", () => {
  it("records exactly one admission with staff id and server timestamp", async () => {
    const { eventId, staff, reg } = await setup();
    const res = await approve(staff.id, eventId, reg.tokenHash);
    expect(res.outcome).toBe("approved");
    expect(res.checked_in_at).toBeTruthy();

    const { rows } = await pool.query("select staff_id, method from public.check_ins where ticket_id = $1", [
      reg.ticket_id,
    ]);
    expect(rows).toEqual([{ staff_id: staff.id, method: "qr" }]);
    const audit = await pool.query(
      "select count(*)::int as n from public.audit_logs where action = 'checkin.approve' and target_id = $1",
      [reg.ticket_id],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it("is idempotent: repeating approval returns the original check-in time", async () => {
    const { eventId, staff, reg } = await setup();
    const first = await approve(staff.id, eventId, reg.tokenHash);
    const second = await approve(staff.id, eventId, reg.tokenHash);
    expect(second.outcome).toBe("already_checked_in");
    expect(second.checked_in_at).toBe(first.checked_in_at);
    expect((await lookup(staff.id, eventId, reg.tokenHash)).outcome).toBe("already_checked_in");
  });

  it("produces one check-in when several devices approve simultaneously", async () => {
    const { eventId, reg } = await setup();
    const staffUsers = await Promise.all(Array.from({ length: 8 }, () => createUser()));
    await Promise.all(staffUsers.map((s) => grantRole(s.id, "staff")));
    const results = await Promise.all(staffUsers.map((s) => approve(s.id, eventId, reg.tokenHash)));

    expect(results.filter((r) => r.outcome === "approved")).toHaveLength(1);
    expect(results.filter((r) => r.outcome === "already_checked_in")).toHaveLength(7);
    const { rows } = await pool.query("select count(*)::int as n from public.check_ins where ticket_id = $1", [
      reg.ticket_id,
    ]);
    expect(rows[0].n).toBe(1);
  });

  it("fails approval when the ticket is revoked between scanning and approval", async () => {
    const { eventId, staff, admin, reg } = await setup();
    expect((await lookup(staff.id, eventId, reg.tokenHash)).outcome).toBe("valid");
    expect((await setStatus(admin.id, reg.ticket_id!, "revoke", "duplicate account")).outcome).toBe("updated");
    const res = await approve(staff.id, eventId, reg.tokenHash);
    expect(res.outcome).toBe("revoked");
    const { rows } = await pool.query("select count(*)::int as n from public.check_ins where ticket_id = $1", [
      reg.ticket_id,
    ]);
    expect(rows[0].n).toBe(0);
  });

  it("rejects cancelled tickets, wrong events, invalid tokens and non-staff", async () => {
    const { eventId, staff, admin, student, reg } = await setup();
    expect((await approve(student.id, eventId, reg.tokenHash)).outcome).toBe("forbidden");
    expect((await approve(staff.id, eventId, newTokenHash())).outcome).toBe("invalid");
    expect((await approve(staff.id, await createEvent(), reg.tokenHash)).outcome).toBe("wrong_event");
    await setStatus(admin.id, reg.ticket_id!, "cancel");
    expect((await approve(staff.id, eventId, reg.tokenHash)).outcome).toBe("cancelled");
  });

  it("re-checks a staff member's role at approval time", async () => {
    const { eventId, staff, reg } = await setup();
    expect((await lookup(staff.id, eventId, reg.tokenHash)).outcome).toBe("valid");
    await pool.query("delete from public.user_roles where user_id = $1", [staff.id]);
    expect((await approve(staff.id, eventId, reg.tokenHash)).outcome).toBe("forbidden");
  });

  it("enforces the configured check-in window", async () => {
    const future = await setup({ checkin_opens_at: "2999-01-01T00:00:00Z" });
    expect((await approve(future.staff.id, future.eventId, future.reg.tokenHash)).outcome).toBe("outside_window");
    const past = await setup({ checkin_opens_at: "2000-01-01T00:00:00Z", checkin_closes_at: "2000-01-02T00:00:00Z" });
    expect((await approve(past.staff.id, past.eventId, past.reg.tokenHash)).outcome).toBe("outside_window");
  });

  it("supports manual admission by reference with the same rules", async () => {
    const { eventId, staff, reg } = await setup();
    const res = await approve(staff.id, eventId, null, reg.reference!);
    expect(res.outcome).toBe("approved");
    const { rows } = await pool.query("select method from public.check_ins where ticket_id = $1", [reg.ticket_id]);
    expect(rows[0].method).toBe("manual");
  });

  it("enforces a unique check-in per ticket at the database level", async () => {
    const { eventId, staff, reg } = await setup();
    await approve(staff.id, eventId, reg.tokenHash);
    await expect(
      pool.query("insert into public.check_ins (ticket_id, event_id, staff_id, method) values ($1, $2, $3, 'qr')", [
        reg.ticket_id,
        eventId,
        staff.id,
      ]),
    ).rejects.toThrow(/check_ins_one_per_ticket/);
  });
});
