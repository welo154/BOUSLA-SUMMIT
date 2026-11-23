import { afterAll, describe, expect, it } from "vitest";
import { createEvent, createUser, pool, randomReference, register, rpc } from "./helpers";

afterAll(() => pool.end());

describe("register_for_event", () => {
  it("creates profile, registration, active ticket and outbox row in one transaction", async () => {
    const eventId = await createEvent({ capacity: 5 });
    const user = await createUser();
    const res = await register(user, eventId);

    expect(res.outcome).toBe("registered");
    expect(res.ticket_status).toBe("active");
    expect(res.reference).toMatch(/^BSL-[0-9A-Z]{4}-[0-9A-Z]{4}$/);

    const { rows } = await pool.query(
      `select p.full_name, p.email, p.marketing_opt_in, t.status, o.kind, o.status as outbox_status
         from public.tickets t
         join public.profiles p on p.id = t.user_id
         join public.email_outbox o on o.ticket_id = t.id
        where t.id = $1`,
      [res.ticket_id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      full_name: "Test Student",
      email: user.email,
      marketing_opt_in: false,
      status: "active",
      kind: "registration_confirmation",
      outbox_status: "pending",
    });
  });

  it("is idempotent for duplicate registration and never issues a second ticket", async () => {
    const eventId = await createEvent({ capacity: 5 });
    const user = await createUser();
    const first = await register(user, eventId);
    const second = await register(user, eventId);

    expect(second.outcome).toBe("already_registered");
    expect(second.ticket_id).toBe(first.ticket_id);
    const { rows } = await pool.query("select count(*)::int as n from public.tickets where user_id = $1", [user.id]);
    expect(rows[0].n).toBe(1);
  });

  it("enforces one registration per user/event at the database level", async () => {
    const eventId = await createEvent();
    const user = await createUser();
    await register(user, eventId);
    await expect(
      pool.query("insert into public.registrations (event_id, user_id) values ($1, $2)", [eventId, user.id]),
    ).rejects.toThrow(/registrations_one_per_user_event/);
  });

  it("allocates exactly the remaining seat under concurrent requests", async () => {
    const eventId = await createEvent({ capacity: 1 });
    const users = await Promise.all(Array.from({ length: 12 }, () => createUser()));
    const results = await Promise.all(users.map((u) => register(u, eventId)));

    const outcomes = results.map((r) => r.outcome);
    expect(outcomes.filter((o) => o === "registered")).toHaveLength(1);
    expect(outcomes.filter((o) => o === "sold_out")).toHaveLength(11);
    const { rows } = await pool.query(
      "select count(*)::int as n from public.tickets where event_id = $1 and status in ('active','checked_in')",
      [eventId],
    );
    expect(rows[0].n).toBe(1);
  });

  it("handles concurrent double-submit from the same student", async () => {
    const eventId = await createEvent({ capacity: 10 });
    const user = await createUser();
    const results = await Promise.all(Array.from({ length: 5 }, () => register(user, eventId)));
    expect(results.filter((r) => r.outcome === "registered")).toHaveLength(1);
    expect(results.filter((r) => r.outcome === "already_registered")).toHaveLength(4);
    expect(new Set(results.map((r) => r.ticket_id)).size).toBe(1);
  });

  it("returns closed when registration is not open or past the closing time", async () => {
    const closed = await createEvent({ registration_open: false });
    expect((await register(await createUser(), closed)).outcome).toBe("closed");

    const past = await createEvent({ registration_closes_at: "2000-01-01T00:00:00Z" });
    expect((await register(await createUser(), past)).outcome).toBe("closed");
  });

  it("returns sold_out when capacity is zero", async () => {
    const eventId = await createEvent({ capacity: 0 });
    expect((await register(await createUser(), eventId)).outcome).toBe("sold_out");
  });

  it("returns retry on a reference collision without partial writes", async () => {
    const eventId = await createEvent({ capacity: 5 });
    const ref = randomReference();
    await register(await createUser(), eventId, { reference: ref });
    const user = await createUser();
    const res = await register(user, eventId, { reference: ref });
    expect(res.outcome).toBe("retry");
    const { rows } = await pool.query("select count(*)::int as n from public.registrations where user_id = $1", [
      user.id,
    ]);
    expect(rows[0].n).toBe(0);
  });

  it("requires the privacy acknowledgement", async () => {
    const eventId = await createEvent();
    const user = await createUser();
    await expect(
      rpc(
        `select public.register_for_event($1, $2, $3, 'A B', 'School', 'grade_10', 'giza', null, 'ar', false, false,
           $4, $5, 'x') as r`,
        [user.id, user.email, eventId, randomReference(), Buffer.alloc(32, 1)],
      ),
    ).rejects.toThrow(/privacy acknowledgement required/);
  });

  it("rejects invalid profile values via check constraints", async () => {
    const eventId = await createEvent();
    const user = await createUser();
    await expect(
      rpc(
        `select public.register_for_event($1, $2, $3, 'A B', 'School', 'grade_99', 'giza', null, 'en', false, true,
           $4, $5, 'x') as r`,
        [user.id, user.email, eventId, randomReference(), Buffer.alloc(32, 2)],
      ),
    ).rejects.toThrow(/school_year/);
  });
});
