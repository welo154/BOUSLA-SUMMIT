import { afterAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { asRole, createEvent, createUser, grantRole, pool, rpc } from "./helpers";

afterAll(() => pool.end());

type Outcome = { outcome: string; id?: string };

async function createPoint(eventId: string, name = "Nasr City"): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into public.transport_points (event_id, name_en, name_ar) values ($1, $2, 'نقطة') returning id`,
    [eventId, name],
  );
  return rows[0].id;
}

const saveBus = (adminId: string, eventId: string, busId: string | null, data: Record<string, unknown>) =>
  rpc<Outcome>("select public.save_bus($1, $2, $3, $4) as r", [adminId, eventId, busId, JSON.stringify(data)]);

const ping = (userId: string, busId: string, lat = 30.05, lng = 31.3) =>
  rpc<Outcome>("select public.bus_report_location($1, $2, $3, $4, 12, 90, 10, 80) as r", [userId, busId, lat, lng]);

const markStop = (userId: string, busId: string, pointId: string, reached: boolean, lat: number | null = null, lng: number | null = null) =>
  rpc<Outcome>("select public.bus_mark_stop($1, $2, $3, $4, $5, $6) as r", [userId, busId, pointId, reached, lat, lng]);

async function roles(userId: string): Promise<string[]> {
  const { rows } = await pool.query<{ role: string }>("select role from public.user_roles where user_id = $1 order by role", [userId]);
  return rows.map((r) => r.role);
}

async function setup() {
  const admin = await createUser();
  await grantRole(admin.id, "admin");
  const moderator = await createUser();
  const eventId = await createEvent();
  const p1 = await createPoint(eventId, "First");
  const p2 = await createPoint(eventId, "Second");
  const p3 = await createPoint(eventId, "Third");
  const r = await saveBus(admin.id, eventId, null, { name: "Bus 1", moderator_email: moderator.email.toUpperCase(), stops: [p2, p1] });
  expect(r.outcome).toBe("created");
  return { admin, moderator, eventId, p1, p2, p3, busId: r.id! };
}

describe("buses (admin)", () => {
  it("creates a bus with an ordered route and grants the moderator role", async () => {
    const { moderator, busId, p1, p2 } = await setup();
    const { rows } = await pool.query("select point_id, position from public.bus_stops where bus_id = $1 order by position", [busId]);
    expect(rows.map((x) => x.point_id)).toEqual([p2, p1]);
    expect(await roles(moderator.id)).toEqual(["bus_moderator"]);
  });

  it("rejects non-admins, unknown moderators, busy moderators and checkpoints from another day", async () => {
    const { admin, moderator, eventId, p1 } = await setup();
    const student = await createUser();
    expect((await saveBus(student.id, eventId, null, { name: "X", stops: [] })).outcome).toBe("forbidden");
    expect((await saveBus(admin.id, eventId, null, { name: "X", moderator_email: "nobody@example.test", stops: [] })).outcome).toBe(
      "user_not_found",
    );
    expect((await saveBus(admin.id, eventId, null, { name: "X", moderator_email: moderator.email, stops: [] })).outcome).toBe(
      "moderator_busy",
    );
    const otherDay = await createEvent();
    const foreign = await createPoint(otherDay);
    expect((await saveBus(admin.id, eventId, null, { name: "X", stops: [p1, foreign] })).outcome).toBe("invalid_stops");
    expect((await saveBus(admin.id, eventId, null, { name: "X", stops: [p1, p1] })).outcome).toBe("invalid_stops");
  });

  it("keeps reached times when the route changes and moves the role with the moderator", async () => {
    const { admin, moderator, eventId, busId, p1, p2, p3 } = await setup();
    expect((await markStop(moderator.id, busId, p2, true)).outcome).toBe("updated");
    const next = await createUser();
    const r = await saveBus(admin.id, eventId, busId, { name: "Bus 1", moderator_email: next.email, stops: [p2, p3] });
    expect(r.outcome).toBe("updated");
    const { rows } = await pool.query("select point_id, reached_at from public.bus_stops where bus_id = $1 order by position", [busId]);
    expect(rows.map((x) => x.point_id)).toEqual([p2, p3]);
    expect(rows[0].reached_at).not.toBeNull();
    expect(p1).toBeTruthy();
    expect(await roles(moderator.id)).toEqual([]);
    expect(await roles(next.id)).toEqual(["bus_moderator"]);
    expect((await rpc<Outcome>("select public.delete_bus($1, $2) as r", [admin.id, busId])).outcome).toBe("deleted");
    expect(await roles(next.id)).toEqual([]);
  });

  it("sets and clears a checkpoint's map position", async () => {
    const { admin, p1 } = await setup();
    const set = (lat: number | null, lng: number | null) =>
      rpc<Outcome>("select public.set_transport_point_location($1, $2, $3, $4) as r", [admin.id, p1, lat, lng]);
    expect((await set(30.1, 31.4)).outcome).toBe("updated");
    expect((await set(null, null)).outcome).toBe("updated");
    const { rows } = await pool.query("select latitude from public.transport_points where id = $1", [p1]);
    expect(rows[0].latitude).toBeNull();
  });
});

describe("buses (moderator)", () => {
  it("only the bus's moderator or an admin can report its location", async () => {
    const { admin, moderator, busId } = await setup();
    const stranger = await createUser();
    expect((await ping(stranger.id, busId)).outcome).toBe("forbidden");
    expect((await ping(moderator.id, busId)).outcome).toBe("ok");
    expect((await ping(admin.id, busId)).outcome).toBe("too_soon");
    const { rows } = await pool.query("select last_lat, last_battery, trip_started_at from public.buses where id = $1", [busId]);
    expect(rows[0].last_lat).toBeCloseTo(30.05);
    expect(rows[0].last_battery).toBe(80);
    expect(rows[0].trip_started_at).not.toBeNull();
    const pings = await pool.query("select count(*)::int as n from public.bus_pings where bus_id = $1", [busId]);
    expect(pings.rows[0].n).toBe(1);
  });

  it("rejects impossible coordinates", async () => {
    const { moderator, busId } = await setup();
    await expect(ping(moderator.id, busId, 120, 31)).rejects.toThrow(/invalid coordinates/);
  });

  it("marks checkpoints, pins an unmapped checkpoint and can undo", async () => {
    const { moderator, busId, p1, p3 } = await setup();
    const stranger = await createUser();
    expect((await markStop(stranger.id, busId, p1, true)).outcome).toBe("forbidden");
    expect((await markStop(moderator.id, busId, p3, true)).outcome).toBe("not_found"); // not on this route
    expect((await markStop(moderator.id, busId, p1, true, 30.2, 31.5)).outcome).toBe("updated");
    const pt = await pool.query("select latitude, longitude from public.transport_points where id = $1", [p1]);
    expect(pt.rows[0]).toMatchObject({ latitude: 30.2, longitude: 31.5 });
    // A second reach never overwrites the first time or the checkpoint's position.
    expect((await markStop(moderator.id, busId, p1, true, 29, 30)).outcome).toBe("updated");
    const again = await pool.query("select latitude from public.transport_points where id = $1", [p1]);
    expect(again.rows[0].latitude).toBe(30.2);
    expect((await markStop(moderator.id, busId, p1, false)).outcome).toBe("updated");
    const stop = await pool.query("select reached_at from public.bus_stops where bus_id = $1 and point_id = $2", [busId, p1]);
    expect(stop.rows[0].reached_at).toBeNull();
  });

  it("stops accepting locations after arrival, and an admin reset clears the trip", async () => {
    const { admin, moderator, busId, p1 } = await setup();
    await ping(moderator.id, busId);
    await markStop(moderator.id, busId, p1, true);
    expect((await rpc<Outcome>("select public.bus_finish_trip($1, $2, true) as r", [moderator.id, busId])).outcome).toBe("updated");
    await pool.query("update public.buses set last_seen_at = now() - interval '1 minute' where id = $1", [busId]);
    expect((await ping(moderator.id, busId)).outcome).toBe("finished");
    expect((await rpc<Outcome>("select public.reset_bus_trip($1, $2) as r", [moderator.id, busId])).outcome).toBe("forbidden");
    expect((await rpc<Outcome>("select public.reset_bus_trip($1, $2) as r", [admin.id, busId])).outcome).toBe("reset");
    const { rows } = await pool.query("select trip_started_at, trip_finished_at, last_lat from public.buses where id = $1", [busId]);
    expect(rows[0]).toEqual({ trip_started_at: null, trip_finished_at: null, last_lat: null });
    const reached = await pool.query("select count(*)::int as n from public.bus_stops where bus_id = $1 and reached_at is not null", [busId]);
    expect(reached.rows[0].n).toBe(0);
    const pings = await pool.query("select count(*)::int as n from public.bus_pings where bus_id = $1", [busId]);
    expect(pings.rows[0].n).toBe(0);
  });
});

describe("buses (client roles)", () => {
  it("anon and signed-in users can't read or call anything", async () => {
    const { moderator, busId } = await setup();
    for (const table of ["buses", "bus_stops", "bus_pings"]) {
      await expect(asRole("authenticated", moderator.id, (c) => c.query(`select * from public.${table}`))).rejects.toThrow(
        /permission denied/,
      );
      await expect(asRole("anon", null, (c) => c.query(`select * from public.${table}`))).rejects.toThrow(/permission denied/);
    }
    await expect(
      asRole("authenticated", moderator.id, (c) =>
        c.query("select public.bus_report_location($1, $2, 30, 31)", [moderator.id, busId]),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("buses (tracker app)", () => {
  const hash = (s: string) => createHash("sha256").update(s).digest();
  const byToken = (token: string, lat = 30.1, lng = 31.4, at: string | null = null) =>
    rpc<Outcome>("select public.bus_report_location_by_token($1, $2, $3, 8, 45, 12, 70, $4) as r", [hash(token), lat, lng, at]);

  it("only the moderator or an admin can make a tracker link, and only a current link is accepted", async () => {
    const { admin, moderator, busId } = await setup();
    const stranger = await createUser();
    const setToken = (userId: string, token: string | null) =>
      rpc<Outcome>("select public.set_bus_tracker_token($1, $2, $3) as r", [userId, busId, token ? hash(token) : null]);
    expect((await setToken(stranger.id, "t-stranger")).outcome).toBe("forbidden");
    expect((await byToken("t-unknown")).outcome).toBe("not_found");
    expect((await setToken(moderator.id, "t-one")).outcome).toBe("updated");
    expect((await byToken("t-one")).outcome).toBe("ok");
    const { rows } = await pool.query("select last_source, last_battery, last_speed_mps from public.buses where id = $1", [busId]);
    expect(rows[0]).toEqual({ last_source: "app", last_battery: 70, last_speed_mps: 12 });
    // A new link replaces the old one.
    expect((await setToken(admin.id, "t-two")).outcome).toBe("updated");
    expect((await byToken("t-one")).outcome).toBe("not_found");
    expect((await setToken(moderator.id, null)).outcome).toBe("updated");
    expect((await byToken("t-two")).outcome).toBe("not_found");
  });

  it("late positions from the app's offline buffer only extend the trail", async () => {
    const { moderator, busId } = await setup();
    await rpc("select public.set_bus_tracker_token($1, $2, $3) as r", [moderator.id, busId, hash("t-late")]);
    expect((await byToken("t-late", 30.2, 31.5)).outcome).toBe("ok");
    const old = new Date(Date.now() - 10 * 60_000).toISOString();
    expect((await byToken("t-late", 30.0, 31.0, old)).outcome).toBe("stale");
    const { rows } = await pool.query("select last_lat from public.buses where id = $1", [busId]);
    expect(rows[0].last_lat).toBeCloseTo(30.2);
    const pings = await pool.query("select count(*)::int as n from public.bus_pings where bus_id = $1", [busId]);
    expect(pings.rows[0].n).toBe(2);
  });

  it("the web page marks its positions as 'web'", async () => {
    const { moderator, busId } = await setup();
    await ping(moderator.id, busId);
    const { rows } = await pool.query("select last_source from public.buses where id = $1", [busId]);
    expect(rows[0].last_source).toBe("web");
  });
});

describe("set_moderator_buses (team screen)", () => {
  const setBuses = (adminId: string, email: string, ids: string[]) =>
    rpc<Outcome>("select public.set_moderator_buses($1, $2, $3::uuid[]) as r", [adminId, email, ids]);
  const moderatorOf = async (busId: string) =>
    (await pool.query("select moderator_id from public.buses where id = $1", [busId])).rows[0].moderator_id as string | null;

  it("puts a person on one bus per day, moves them, replaces the old moderator and keeps the role in step", async () => {
    const { admin, moderator, eventId, busId } = await setup();
    const otherDay = await createEvent();
    const bus2 = (await saveBus(admin.id, eventId, null, { name: "Bus 2", stops: [] })).id!;
    const busOther = (await saveBus(admin.id, otherDay, null, { name: "Bus A", stops: [] })).id!;
    const helper = await createUser();

    // Takes over Bus 1 from the old moderator, plus a bus on the other day.
    expect((await setBuses(admin.id, helper.email.toUpperCase(), [busId, busOther])).outcome).toBe("updated");
    expect(await moderatorOf(busId)).toBe(helper.id);
    expect(await moderatorOf(busOther)).toBe(helper.id);
    expect(await roles(helper.id)).toEqual(["bus_moderator"]);
    expect(await roles(moderator.id)).toEqual([]);
    expect((await setBuses(admin.id, helper.email, [busOther, busId])).outcome).toBe("unchanged");

    // Moves to Bus 2 the same day; Bus 1 is left without a moderator.
    expect((await setBuses(admin.id, helper.email, [bus2, busOther])).outcome).toBe("updated");
    expect(await moderatorOf(busId)).toBeNull();
    expect(await moderatorOf(bus2)).toBe(helper.id);

    // Off every bus: the role goes too.
    expect((await setBuses(admin.id, helper.email, [])).outcome).toBe("updated");
    expect(await roles(helper.id)).toEqual([]);

    const audit = await pool.query("select details from public.audit_logs where target_id = $1 and action = 'staff.set_buses' order by id", [helper.id]);
    expect(audit.rows[0].details.replaced).toEqual([{ bus_id: busId, moderator_id: moderator.id }]);
  });

  it("refuses two buses on one day, unknown buses or people, and non-admins", async () => {
    const { admin, eventId, busId } = await setup();
    const bus2 = (await saveBus(admin.id, eventId, null, { name: "Bus 2", stops: [] })).id!;
    const helper = await createUser();
    expect((await setBuses(admin.id, helper.email, [busId, bus2])).outcome).toBe("one_bus_per_day");
    expect((await setBuses(admin.id, helper.email, ["00000000-0000-4000-8000-000000000099"])).outcome).toBe("not_found");
    expect((await setBuses(admin.id, "nobody@example.test", [busId])).outcome).toBe("user_not_found");
    expect((await setBuses(helper.id, helper.email, [busId])).outcome).toBe("forbidden");
  });
});
