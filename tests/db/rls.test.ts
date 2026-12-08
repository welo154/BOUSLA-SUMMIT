import { afterAll, describe, expect, it } from "vitest";
import { asRole, createEvent, createUser, grantRole, pool, randomReference, register } from "./helpers";

afterAll(() => pool.end());

describe("row level security and grants", () => {
  it("students read only their own registration, ticket and profile", async () => {
    const eventId = await createEvent();
    const alice = await createUser();
    const bob = await createUser();
    const a = await register(alice, eventId);
    await register(bob, eventId);

    const rows = await asRole("authenticated", alice.id, async (c) => {
      const tickets = await c.query("select id, reference, status from public.tickets");
      const regs = await c.query("select id from public.registrations");
      const profiles = await c.query("select id from public.profiles");
      return { tickets: tickets.rows, regs: regs.rows, profiles: profiles.rows };
    });
    expect(rows.tickets).toEqual([{ id: a.ticket_id, reference: a.reference, status: "active" }]);
    expect(rows.regs).toHaveLength(1);
    expect(rows.profiles).toEqual([{ id: alice.id }]);
  });

  it("students cannot read ticket secrets (token hash / ciphertext)", async () => {
    const eventId = await createEvent();
    const alice = await createUser();
    await register(alice, eventId);
    await expect(
      asRole("authenticated", alice.id, (c) => c.query("select token_hash from public.tickets")),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asRole("authenticated", alice.id, (c) => c.query("select token_ciphertext from public.tickets")),
    ).rejects.toThrow(/permission denied/);
  });

  it("students cannot change ticket status, write check-ins or assign roles", async () => {
    const eventId = await createEvent();
    const alice = await createUser();
    const a = await register(alice, eventId);

    await expect(
      asRole("authenticated", alice.id, (c) =>
        c.query("update public.tickets set status = 'checked_in' where id = $1", [a.ticket_id]),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asRole("authenticated", alice.id, (c) =>
        c.query("insert into public.check_ins (ticket_id, event_id, method) values ($1, $2, 'qr')", [
          a.ticket_id,
          eventId,
        ]),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asRole("authenticated", alice.id, (c) =>
        c.query("insert into public.user_roles (user_id, role) values ($1, 'admin')", [alice.id]),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asRole("authenticated", alice.id, (c) => c.query("update public.events set capacity = 99999")),
    ).rejects.toThrow(/permission denied/);
  });

  it("students cannot call privileged functions directly", async () => {
    const eventId = await createEvent();
    const alice = await createUser();
    const a = await register(alice, eventId);
    for (const sql of [
      `select public.approve_check_in('${alice.id}', '${eventId}', null, '${a.reference}', 'manual')`,
      `select public.lookup_ticket('${alice.id}', '${eventId}', null, '${a.reference}')`,
      `select public.set_ticket_status('${alice.id}', '${a.ticket_id}', 'reactivate', null)`,
      `select public.set_user_role('${alice.id}', 'x@example.test', 'admin', true)`,
      `select public.rate_limit_hit('k', 60, 10)`,
      `select public.event_stats('${eventId}')`,
      `select public.claim_email_batch(10, 60)`,
      `select public.register_for_event('${alice.id}', 'a@b.c', '${eventId}', 'A B', 'S S', 'grade_10', 'cairo',
         null, 'en', false, true, '${randomReference()}', '\\x${"00".repeat(32)}', 'x')`,
    ]) {
      await expect(asRole("authenticated", alice.id, (c) => c.query(sql))).rejects.toThrow(/permission denied/);
      await expect(asRole("anon", null, (c) => c.query(sql))).rejects.toThrow(/permission denied/);
    }
  });

  it("students can update only allowed profile columns of their own profile", async () => {
    const eventId = await createEvent();
    const alice = await createUser();
    const bob = await createUser();
    await register(alice, eventId);
    await register(bob, eventId);

    const updated = await asRole("authenticated", alice.id, async (c) => {
      await c.query("update public.profiles set school_name = 'New School', marketing_opt_in = true where id = $1", [
        alice.id,
      ]);
      const other = await c.query("update public.profiles set school_name = 'Hacked' where id = $1", [bob.id]);
      return other.rowCount;
    });
    expect(updated).toBe(0);

    const { rows } = await pool.query(
      "select id, school_name, marketing_opt_in, marketing_opt_in_at from public.profiles where id = any($1)",
      [[alice.id, bob.id]],
    );
    const aliceRow = rows.find((r) => r.id === alice.id);
    const bobRow = rows.find((r) => r.id === bob.id);
    expect(aliceRow.school_name).toBe("New School");
    expect(aliceRow.marketing_opt_in_at).not.toBeNull();
    expect(bobRow.school_name).toBe("Test School");

    await expect(
      asRole("authenticated", alice.id, (c) =>
        c.query("update public.profiles set email = 'evil@example.test' where id = $1", [alice.id]),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("anon can read published events but nothing personal", async () => {
    const eventId = await createEvent();
    await register(await createUser(), eventId);
    const events = await asRole("anon", null, (c) => c.query("select id from public.events where id = $1", [eventId]));
    expect(events.rows).toHaveLength(1);
    for (const table of ["profiles", "registrations", "tickets", "email_outbox", "audit_logs", "user_roles", "admin_students"]) {
      await expect(asRole("anon", null, (c) => c.query(`select * from public.${table}`))).rejects.toThrow(
        /permission denied/,
      );
    }
  });

  it("unpublished events are hidden from the public", async () => {
    const eventId = await createEvent();
    await pool.query("update public.events set is_published = false where id = $1", [eventId]);
    const events = await asRole("anon", null, (c) => c.query("select id from public.events where id = $1", [eventId]));
    expect(events.rows).toHaveLength(0);
  });

  it("users see only their own role rows", async () => {
    const admin = await createUser();
    const staff = await createUser();
    await grantRole(admin.id, "admin");
    await grantRole(staff.id, "staff");
    const rows = await asRole("authenticated", staff.id, (c) => c.query("select user_id, role from public.user_roles"));
    expect(rows.rows).toEqual([{ user_id: staff.id, role: "staff" }]);
  });

  it("audit logs are append-only", async () => {
    await pool.query("insert into public.audit_logs (action) values ('test.event')");
    await expect(pool.query("update public.audit_logs set action = 'x' where action = 'test.event'")).rejects.toThrow(
      /append-only/,
    );
    await expect(pool.query("delete from public.audit_logs where action = 'test.event'")).rejects.toThrow(/append-only/);
  });
});
