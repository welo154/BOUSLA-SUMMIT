import { afterAll, describe, expect, it } from "vitest";
import {
  asRole,
  createEvent,
  createUser,
  grantRole,
  newTokenHash,
  pool,
  randomReference,
  register,
  rpc,
  setStatus,
} from "./helpers";

afterAll(() => pool.end());

async function createPoint(eventId: string, opts: { active?: boolean; name?: string } = {}): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into public.transport_points (event_id, name_en, name_ar, is_active)
     values ($1, $2, 'نقطة تجمع', $3) returning id`,
    [eventId, opts.name ?? "Nasr City", opts.active ?? true],
  );
  return rows[0].id;
}

type Outcome = { outcome: string; ticket_id?: string; registration_id?: string };

function registerWithTransport(
  user: { id: string; email: string },
  eventId: string,
  needs: boolean | null,
  pointId: string | null,
) {
  return rpc<Outcome>(
    `select public.register_for_event($1, $2, $3, 'Test Student', 'Test School', 'grade_11',
       'cairo', null, 'ar', false, true, $4, $5, 'v1.ciphertext', $6, $7) as r`,
    [user.id, user.email, eventId, randomReference(), newTokenHash(), needs, pointId],
  );
}

const setChoice = (actorId: string, registrationId: string, needs: boolean | null, pointId: string | null) =>
  rpc<Outcome>("select public.set_transport_choice($1, $2, $3, $4) as r", [actorId, registrationId, needs, pointId]);

async function registrationOf(userId: string) {
  const { rows } = await pool.query(
    "select id, needs_transport, transport_point_id from public.registrations where user_id = $1",
    [userId],
  );
  return rows[0] as { id: string; needs_transport: boolean | null; transport_point_id: string | null };
}

describe("transport at registration", () => {
  it("does not ask (stores null) when the event has no active pickup points", async () => {
    const eventId = await createEvent();
    await createPoint(eventId, { active: false });
    const user = await createUser();
    const res = await registerWithTransport(user, eventId, true, null);
    expect(res.outcome).toBe("registered");
    expect(await registrationOf(user.id)).toMatchObject({ needs_transport: null, transport_point_id: null });
  });

  it("requires an answer when pickup points exist", async () => {
    const eventId = await createEvent();
    await createPoint(eventId);
    const user = await createUser();
    expect((await registerWithTransport(user, eventId, null, null)).outcome).toBe("transport_required");
    expect((await registerWithTransport(user, eventId, true, null)).outcome).toBe("transport_required");
    const { rows } = await pool.query("select count(*)::int as n from public.tickets where user_id = $1", [user.id]);
    expect(rows[0].n).toBe(0);
  });

  it("stores the chosen pickup point", async () => {
    const eventId = await createEvent();
    const point = await createPoint(eventId);
    const user = await createUser();
    expect((await registerWithTransport(user, eventId, true, point)).outcome).toBe("registered");
    expect(await registrationOf(user.id)).toMatchObject({ needs_transport: true, transport_point_id: point });
  });

  it("stores 'no transport' and drops any point sent with it", async () => {
    const eventId = await createEvent();
    const point = await createPoint(eventId);
    const user = await createUser();
    expect((await registerWithTransport(user, eventId, false, point)).outcome).toBe("registered");
    expect(await registrationOf(user.id)).toMatchObject({ needs_transport: false, transport_point_id: null });
  });

  it("rejects hidden points and points of another event", async () => {
    const eventId = await createEvent();
    await createPoint(eventId);
    const hidden = await createPoint(eventId, { active: false });
    const otherEvent = await createEvent();
    const foreign = await createPoint(otherEvent);
    const user = await createUser();
    expect((await registerWithTransport(user, eventId, true, hidden)).outcome).toBe("invalid_transport");
    expect((await registerWithTransport(user, eventId, true, foreign)).outcome).toBe("invalid_transport");
  });

  it("enforces consistency and same-event points at the table level", async () => {
    const eventId = await createEvent();
    const otherEvent = await createEvent();
    const foreign = await createPoint(otherEvent);
    const user = await createUser();
    await registerWithTransport(user, eventId, false, null);
    const reg = await registrationOf(user.id);
    await expect(
      pool.query("update public.registrations set needs_transport = true where id = $1", [reg.id]),
    ).rejects.toThrow(/registrations_transport_consistent/);
    await expect(
      pool.query("update public.registrations set needs_transport = true, transport_point_id = $2 where id = $1", [
        reg.id,
        foreign,
      ]),
    ).rejects.toThrow(/registrations_transport_point_fk/);
  });
});

describe("set_transport_choice", () => {
  it("lets the owner change their pickup point", async () => {
    const eventId = await createEvent();
    const a = await createPoint(eventId, { name: "Point A" });
    const b = await createPoint(eventId, { name: "Point B" });
    const user = await createUser();
    await registerWithTransport(user, eventId, true, a);
    const reg = await registrationOf(user.id);
    expect((await setChoice(user.id, reg.id, true, b)).outcome).toBe("updated");
    expect(await registrationOf(user.id)).toMatchObject({ transport_point_id: b });
    // The bus is part of the paid package: students can't drop or add it themselves.
    expect((await setChoice(user.id, reg.id, false, null)).outcome).toBe("bus_locked");
    expect(await registrationOf(user.id)).toMatchObject({ needs_transport: true, transport_point_id: b });
  });

  it("forbids other students and allows admins (audited)", async () => {
    const eventId = await createEvent();
    const a = await createPoint(eventId);
    const user = await createUser();
    const other = await createUser();
    const admin = await createUser();
    await grantRole(admin.id, "admin");
    await registerWithTransport(user, eventId, false, null);
    const reg = await registrationOf(user.id);
    expect((await setChoice(other.id, reg.id, true, a)).outcome).toBe("forbidden");
    expect((await setChoice(admin.id, reg.id, true, a)).outcome).toBe("updated");
    const { rows } = await pool.query(
      "select count(*)::int as n from public.audit_logs where action = 'transport.set_choice' and target_id = $1",
      [reg.id],
    );
    expect(rows[0].n).toBe(1);
  });

  it("locks the owner out once check-in opens or the ticket is no longer active", async () => {
    const eventId = await createEvent();
    const a = await createPoint(eventId);
    const user = await createUser();
    const admin = await createUser();
    await grantRole(admin.id, "admin");
    const res = await registerWithTransport(user, eventId, false, null);
    const reg = await registrationOf(user.id);

    await setStatus(admin.id, res.ticket_id!, "cancel");
    expect((await setChoice(user.id, reg.id, true, a)).outcome).toBe("locked");
    await setStatus(admin.id, res.ticket_id!, "reactivate");

    await pool.query("update public.events set checkin_opens_at = now() - interval '1 minute' where id = $1", [eventId]);
    expect((await setChoice(user.id, reg.id, true, a)).outcome).toBe("locked");
    expect((await setChoice(admin.id, reg.id, true, a)).outcome).toBe("updated");
  });

  it("keeps a point that was hidden after it was chosen, but won't switch to a hidden one", async () => {
    const eventId = await createEvent();
    const a = await createPoint(eventId);
    const hidden = await createPoint(eventId, { active: false });
    const user = await createUser();
    await registerWithTransport(user, eventId, true, a);
    const reg = await registrationOf(user.id);
    await pool.query("update public.transport_points set is_active = false where id = $1", [a]);
    expect((await setChoice(user.id, reg.id, true, a)).outcome).toBe("updated");
    expect((await setChoice(user.id, reg.id, true, hidden)).outcome).toBe("invalid_transport");
  });
});

describe("admin pickup point management", () => {
  it("creates and updates points, admin only", async () => {
    const eventId = await createEvent();
    const admin = await createUser();
    const student = await createUser();
    await grantRole(admin.id, "admin");
    const data = { name_en: "  Maadi  ", name_ar: "المعادي", details_en: "", pickup_time: "07:30", sort_order: 5, is_active: true };

    const denied = await rpc<Outcome>("select public.save_transport_point($1, $2, null, $3) as r", [student.id, eventId, data]);
    expect(denied.outcome).toBe("forbidden");

    const created = await rpc<Outcome & { id: string }>("select public.save_transport_point($1, $2, null, $3) as r", [
      admin.id,
      eventId,
      data,
    ]);
    expect(created.outcome).toBe("created");
    const { rows } = await pool.query("select name_en, details_en, pickup_time::text from public.transport_points where id = $1", [
      created.id,
    ]);
    expect(rows[0]).toEqual({ name_en: "Maadi", details_en: null, pickup_time: "07:30:00" });

    const updated = await rpc<Outcome>("select public.save_transport_point($1, $2, $3, $4) as r", [
      admin.id,
      eventId,
      created.id,
      { ...data, pickup_time: "", is_active: false },
    ]);
    expect(updated.outcome).toBe("updated");

    const otherEvent = await createEvent();
    const wrong = await rpc<Outcome>("select public.save_transport_point($1, $2, $3, $4) as r", [admin.id, otherEvent, created.id, data]);
    expect(wrong.outcome).toBe("not_found");
  });

  it("refuses to delete a point that students chose", async () => {
    const eventId = await createEvent();
    const a = await createPoint(eventId);
    const unused = await createPoint(eventId);
    const admin = await createUser();
    await grantRole(admin.id, "admin");
    await registerWithTransport(await createUser(), eventId, true, a);

    const inUse = await rpc<Outcome & { count: number }>("select public.delete_transport_point($1, $2) as r", [admin.id, a]);
    expect(inUse).toMatchObject({ outcome: "in_use", count: 1 });
    expect((await rpc<Outcome>("select public.delete_transport_point($1, $2) as r", [admin.id, unused])).outcome).toBe("deleted");
  });

  it("summarises riders per point counting only seat-holding tickets", async () => {
    const eventId = await createEvent();
    const a = await createPoint(eventId);
    const b = await createPoint(eventId);
    const admin = await createUser();
    await grantRole(admin.id, "admin");
    await registerWithTransport(await createUser(), eventId, true, a);
    await registerWithTransport(await createUser(), eventId, true, a);
    await registerWithTransport(await createUser(), eventId, true, b);
    await registerWithTransport(await createUser(), eventId, false, null);
    const cancelled = await registerWithTransport(await createUser(), eventId, true, b);
    await setStatus(admin.id, cancelled.ticket_id!, "cancel");

    const s = await rpc<{ needs_transport: number; own_transport: number; unanswered: number; points: Record<string, number> }>(
      "select public.transport_summary($1) as r",
      [eventId],
    );
    expect(s).toEqual({
      needs_transport: 3,
      own_transport: 1,
      unanswered: 0,
      parents_on_bus: 0,
      points: { [a]: 2, [b]: 1 },
      held: { [a]: 2, [b]: 1 },
    });
  });
});

describe("transport_points access", () => {
  it("anon sees only active points; clients can't write or call the functions", async () => {
    const eventId = await createEvent();
    const active = await createPoint(eventId);
    await createPoint(eventId, { active: false });
    const visible = await asRole("anon", null, async (c) => {
      const { rows } = await c.query("select id from public.transport_points where event_id = $1", [eventId]);
      return rows.map((r) => r.id);
    });
    expect(visible).toEqual([active]);

    const user = await createUser();
    await expect(
      asRole("authenticated", user.id, (c) =>
        c.query("insert into public.transport_points (event_id, name_en, name_ar) values ($1, 'xx', 'yy')", [eventId]),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asRole("authenticated", user.id, (c) => c.query("select public.transport_summary($1)", [eventId])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asRole("authenticated", user.id, (c) => c.query("select public.set_transport_choice($1, $1, false, null)", [user.id])),
    ).rejects.toThrow(/permission denied/);
  });

  it("the old helper (no transport args) still registers on events without points", async () => {
    const eventId = await createEvent();
    const res = await register(await createUser(), eventId);
    expect(res.outcome).toBe("registered");
  });
});
