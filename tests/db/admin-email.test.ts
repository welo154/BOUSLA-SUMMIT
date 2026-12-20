import { afterAll, describe, expect, it } from "vitest";
import { createEvent, createUser, grantRole, pool, register, rpc, setStatus } from "./helpers";

afterAll(() => pool.end());

async function adminUser() {
  const admin = await createUser();
  await grantRole(admin.id, "admin");
  return admin;
}

describe("set_ticket_status", () => {
  it("requires admin and writes an audit log", async () => {
    const eventId = await createEvent();
    const staff = await createUser();
    await grantRole(staff.id, "staff");
    const admin = await adminUser();
    const reg = await register(await createUser(), eventId);

    expect((await setStatus(staff.id, reg.ticket_id!, "revoke")).outcome).toBe("forbidden");
    expect((await setStatus(admin.id, reg.ticket_id!, "revoke", "fraud")).outcome).toBe("updated");
    const { rows } = await pool.query(
      "select action, details from public.audit_logs where target_id = $1 order by id desc limit 1",
      [reg.ticket_id],
    );
    expect(rows[0].action).toBe("ticket.revoke");
    expect(rows[0].details).toMatchObject({ from: "active", to: "revoked", reason: "fraud" });
    const reg2 = await pool.query("select status from public.registrations where id = $1", [reg.registration_id]);
    expect(reg2.rows[0].status).toBe("cancelled");
  });

  it("reactivation respects capacity", async () => {
    const eventId = await createEvent({ capacity: 1 });
    const admin = await adminUser();
    const first = await register(await createUser(), eventId);
    await setStatus(admin.id, first.ticket_id!, "revoke");
    // The freed seat is taken by someone else.
    const second = await register(await createUser(), eventId);
    expect(second.outcome).toBe("registered");
    expect((await setStatus(admin.id, first.ticket_id!, "reactivate")).outcome).toBe("sold_out");
    // Free the seat again; reactivation now succeeds.
    await setStatus(admin.id, second.ticket_id!, "cancel");
    expect((await setStatus(admin.id, first.ticket_id!, "reactivate")).outcome).toBe("updated");
  });

  it("rejects invalid transitions (e.g. revoking a checked-in ticket)", async () => {
    const eventId = await createEvent();
    const admin = await adminUser();
    const reg = await register(await createUser(), eventId);
    expect((await setStatus(admin.id, reg.ticket_id!, "reactivate")).outcome).toBe("invalid_transition");
    await rpc("select public.approve_check_in($1, $2, $3, null, 'qr') as r", [admin.id, eventId, reg.tokenHash]);
    expect((await setStatus(admin.id, reg.ticket_id!, "revoke")).outcome).toBe("invalid_transition");
  });
});

describe("update_event_settings", () => {
  const base = {
    title_en: "Bousla Summit",
    title_ar: "قمة بوصلة",
    registration_open: true,
  };

  it("refuses to reduce capacity below allocated admissions", async () => {
    const eventId = await createEvent({ capacity: 5 });
    const admin = await adminUser();
    await register(await createUser(), eventId);
    await register(await createUser(), eventId);

    const low = await rpc<{ outcome: string; allocated: number }>(
      "select public.update_event_settings($1, $2, $3) as r",
      [admin.id, eventId, { ...base, capacity: 1 }],
    );
    expect(low).toEqual({ outcome: "capacity_below_allocated", allocated: 2 });

    const ok = await rpc<{ outcome: string }>("select public.update_event_settings($1, $2, $3) as r", [
      admin.id,
      eventId,
      { ...base, capacity: 2, map_url: "https://maps.example.test/x" },
    ]);
    expect(ok.outcome).toBe("updated");
    const { rows } = await pool.query("select capacity, map_url from public.events where id = $1", [eventId]);
    expect(rows[0]).toEqual({ capacity: 2, map_url: "https://maps.example.test/x" });
  });

  it("is admin-only", async () => {
    const eventId = await createEvent();
    const student = await createUser();
    const res = await rpc<{ outcome: string }>("select public.update_event_settings($1, $2, $3) as r", [
      student.id,
      eventId,
      { ...base, capacity: 100 },
    ]);
    expect(res.outcome).toBe("forbidden");
  });
});

describe("set_user_role", () => {
  it("grants and revokes staff by email, audited, and blocks self-demotion", async () => {
    const admin = await adminUser();
    const helper = await createUser(`Helper-${Date.now()}@Example.test`);

    const granted = await rpc<{ outcome: string }>("select public.set_user_role($1, $2, 'staff', true) as r", [
      admin.id,
      helper.email.toLowerCase(),
    ]);
    expect(granted.outcome).toBe("updated");
    const again = await rpc<{ outcome: string }>("select public.set_user_role($1, $2, 'staff', true) as r", [
      admin.id,
      helper.email,
    ]);
    expect(again.outcome).toBe("unchanged");

    const missing = await rpc<{ outcome: string }>("select public.set_user_role($1, 'nobody@example.test', 'staff', true) as r", [
      admin.id,
    ]);
    expect(missing.outcome).toBe("user_not_found");

    const self = await rpc<{ outcome: string }>("select public.set_user_role($1, $2, 'admin', false) as r", [
      admin.id,
      (await pool.query("select email from auth.users where id = $1", [admin.id])).rows[0].email,
    ]);
    expect(self.outcome).toBe("cannot_demote_self");

    const revoked = await rpc<{ outcome: string }>("select public.set_user_role($1, $2, 'staff', false) as r", [
      admin.id,
      helper.email,
    ]);
    expect(revoked.outcome).toBe("updated");
    const audit = await pool.query(
      "select action from public.audit_logs where target_id = $1 order by id",
      [helper.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(["role.grant", "role.revoke"]);
  });
});

describe("email outbox", () => {
  it("resend respects a server-side cooldown and never creates a ticket", async () => {
    const eventId = await createEvent();
    const student = await createUser();
    const reg = await register(student, eventId);

    // The confirmation row was just created, so an immediate resend is in cooldown.
    const cooled = await rpc<{ outcome: string; retry_after_seconds: number }>(
      "select public.enqueue_ticket_email($1, $2, 120) as r",
      [student.id, reg.ticket_id],
    );
    expect(cooled.outcome).toBe("cooldown");
    expect(cooled.retry_after_seconds).toBeGreaterThan(0);

    const queued = await rpc<{ outcome: string }>("select public.enqueue_ticket_email($1, $2, 0) as r", [
      student.id,
      reg.ticket_id,
    ]);
    expect(queued.outcome).toBe("queued");
    const { rows } = await pool.query("select count(*)::int as n from public.tickets where user_id = $1", [student.id]);
    expect(rows[0].n).toBe(1);
  });

  it("forbids resending someone else's ticket unless admin", async () => {
    const eventId = await createEvent();
    const reg = await register(await createUser(), eventId);
    const other = await createUser();
    const res = await rpc<{ outcome: string }>("select public.enqueue_ticket_email($1, $2, 0) as r", [
      other.id,
      reg.ticket_id,
    ]);
    expect(res.outcome).toBe("forbidden");
    const admin = await adminUser();
    expect(
      (await rpc<{ outcome: string }>("select public.enqueue_ticket_email($1, $2, 0) as r", [admin.id, reg.ticket_id]))
        .outcome,
    ).toBe("queued");
  });

  it("claims with SKIP LOCKED, retries failures with backoff and marks failed after max attempts", async () => {
    await pool.query("update public.email_outbox set status = 'sent'"); // isolate from other tests
    const eventId = await createEvent();
    const reg = await register(await createUser(), eventId);
    await pool.query("update public.email_outbox set max_attempts = 2 where ticket_id = $1", [reg.ticket_id]);

    // Two concurrent workers never claim the same row.
    const [a, b] = await Promise.all([
      rpc<unknown>("select coalesce(json_agg(x.id), '[]') as r from public.claim_email_batch(10, 60) x", []),
      rpc<unknown>("select coalesce(json_agg(x.id), '[]') as r from public.claim_email_batch(10, 60) x", []),
    ]);
    const claimed = [...(a as string[]), ...(b as string[])];
    expect(claimed).toHaveLength(1);
    const id = claimed[0];

    await rpc("select public.complete_email($1, false, null, 'provider 500') as r", [id]);
    let row = (await pool.query("select status, attempts, next_attempt_at > now() as later from public.email_outbox where id = $1", [id])).rows[0];
    expect(row).toEqual({ status: "pending", attempts: 1, later: true });

    // Not due yet → nothing claimed.
    const none = await rpc<unknown[]>("select coalesce(json_agg(x.id), '[]') as r from public.claim_email_batch(10, 60) x", []);
    expect(none).toHaveLength(0);

    await pool.query("update public.email_outbox set next_attempt_at = now() where id = $1", [id]);
    await rpc("select coalesce(json_agg(x.id), '[]') as r from public.claim_email_batch(10, 60) x", []);
    await rpc("select public.complete_email($1, false, null, 'provider 500') as r", [id]);
    row = (await pool.query("select status, attempts from public.email_outbox where id = $1", [id])).rows[0];
    expect(row).toEqual({ status: "failed", attempts: 2 });

    // The ticket is untouched by email failure.
    const t = await pool.query("select status from public.tickets where id = $1", [reg.ticket_id]);
    expect(t.rows[0].status).toBe("active");
  });

  it("reclaims rows whose worker lock expired, and success marks sent", async () => {
    await pool.query("update public.email_outbox set status = 'sent'");
    const eventId = await createEvent();
    const reg = await register(await createUser(), eventId);
    const first = await rpc<string[]>("select coalesce(json_agg(x.id), '[]') as r from public.claim_email_batch(10, 60) x", []);
    expect(first).toHaveLength(1);
    await pool.query("update public.email_outbox set locked_until = now() - interval '1 second' where id = $1", [first[0]]);
    const again = await rpc<string[]>("select coalesce(json_agg(x.id), '[]') as r from public.claim_email_batch(10, 60) x", []);
    expect(again).toEqual(first);
    await rpc("select public.complete_email($1, true, 'msg_123', null) as r", [first[0]]);
    const row = (await pool.query("select status, provider_message_id, sent_at is not null as sent from public.email_outbox where id = $1", [first[0]])).rows[0];
    expect(row).toEqual({ status: "sent", provider_message_id: "msg_123", sent: true });
    expect(reg.outcome).toBe("registered");
  });
});

describe("rate_limit_hit and event_stats", () => {
  it("counts hits in a shared window", async () => {
    const key = `test:${Date.now()}`;
    const results = await Promise.all(
      Array.from({ length: 5 }, () => rpc<{ allowed: boolean }>("select public.rate_limit_hit($1, 3600, 3) as r", [key])),
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(3);
  });

  it("summarises an event", async () => {
    const eventId = await createEvent({ capacity: 4 });
    const admin = await adminUser();
    const a = await register(await createUser(), eventId);
    const b = await register(await createUser(), eventId);
    await register(await createUser(), eventId);
    await setStatus(admin.id, a.ticket_id!, "revoke");
    await rpc("select public.approve_check_in($1, $2, $3, null, 'qr') as r", [admin.id, eventId, b.tokenHash]);
    const stats = await rpc<Record<string, number>>("select public.event_stats($1) as r", [eventId]);
    expect(stats).toMatchObject({ registrations: 3, active: 1, checked_in: 1, revoked: 1, cancelled: 0, capacity: 4, remaining: 2 });
  });
});

describe("set_staff_access", () => {
  const access = (adminId: string, email: string, roles: string[]) =>
    rpc<{ outcome: string }>("select public.set_staff_access($1, $2, $3::text[]) as r", [adminId, email, roles]);
  const rolesOf = async (userId: string) =>
    (await pool.query("select role from public.user_roles where user_id = $1 order by role", [userId])).rows.map((r) => r.role);

  it("sets a person's whole set of permissions in one step, audited", async () => {
    const admin = await adminUser();
    const helper = await createUser();

    expect((await access(admin.id, helper.email, ["staff", "approver"])).outcome).toBe("updated");
    expect(await rolesOf(helper.id)).toEqual(["approver", "staff"]);
    expect((await access(admin.id, helper.email, ["approver", "staff"])).outcome).toBe("unchanged");

    expect((await access(admin.id, helper.email.toUpperCase(), ["approver"])).outcome).toBe("updated");
    expect(await rolesOf(helper.id)).toEqual(["approver"]);

    expect((await access(admin.id, helper.email, [])).outcome).toBe("updated");
    expect(await rolesOf(helper.id)).toEqual([]);

    const audit = await pool.query("select details from public.audit_logs where target_id = $1 and action = 'staff.set_access' order by id", [helper.id]);
    expect(audit.rows[0].details).toEqual({ added: ["approver", "staff"], removed: [] });
    expect(audit.rows[1].details).toEqual({ added: [], removed: ["staff"] });
  });

  it("keeps bus moderator rows, refuses non-admins, unknown emails, bad roles and self-demotion", async () => {
    const admin = await adminUser();
    const adminEmail = (await pool.query("select email from auth.users where id = $1", [admin.id])).rows[0].email;
    const helper = await createUser();
    await pool.query("insert into public.user_roles (user_id, role) values ($1, 'bus_moderator')", [helper.id]);

    await access(admin.id, helper.email, ["staff"]);
    await access(admin.id, helper.email, []);
    expect(await rolesOf(helper.id)).toEqual(["bus_moderator"]);

    expect((await access(helper.id, adminEmail, [])).outcome).toBe("forbidden");
    expect((await access(admin.id, "nobody@example.test", ["staff"])).outcome).toBe("user_not_found");
    expect((await access(admin.id, adminEmail, ["staff"])).outcome).toBe("cannot_demote_self");
    await expect(access(admin.id, helper.email, ["bus_moderator"])).rejects.toThrow(/invalid role/);
  });
});
