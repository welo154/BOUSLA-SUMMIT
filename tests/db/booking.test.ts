import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  approve,
  createEvent,
  createUser,
  grantRole,
  lookup,
  newTokenHash,
  pool,
  randomReference,
  register,
  rpc,
  setStatus,
} from "./helpers";

/*
 * Workshop day + paid tickets (20261212000100_workshop_and_payments.sql).
 * Prices come from the seeded ticket_packages: summit 100, +bus 150,
 * workshop 250, +bus 300, both 300, both with buses 400.
 */

interface BookResult {
  outcome: string;
  day?: string;
  order_id?: string;
  amount_egp?: number;
  order_status?: string;
  reference?: string;
  hold_expires_at?: string | null;
}

async function twoDays(opts: { capacity?: number; workshopCapacity?: number } = {}) {
  const summit = await createEvent({ capacity: opts.capacity ?? 10 });
  const workshop = await createEvent({ capacity: opts.workshopCapacity ?? 10 });
  await pool.query("update public.events set kind = 'workshop', allowed_school_years = $2 where id = $1", [
    workshop,
    ["grade_10", "grade_11", "grade_12"],
  ]);
  return { summit, workshop };
}

async function createFaculty(eventId: string, opts: { capacity?: number | null; active?: boolean } = {}) {
  const { rows } = await pool.query<{ id: string }>(
    "insert into public.faculties (event_id, name_en, name_ar, capacity, is_active) values ($1, $2, 'كلية', $3, $4) returning id",
    [eventId, `Faculty ${randomUUID().slice(0, 6)}`, opts.capacity ?? null, opts.active ?? true],
  );
  return rows[0].id;
}

async function createPoint(eventId: string) {
  const { rows } = await pool.query<{ id: string }>(
    "insert into public.transport_points (event_id, name_en, name_ar) values ($1, 'Point', 'نقطة') returning id",
    [eventId],
  );
  return rows[0].id;
}

interface BookOpts {
  summit?: boolean;
  workshop?: boolean;
  summitBus?: boolean | null;
  summitPoint?: string | null;
  workshopBus?: boolean | null;
  workshopPoint?: string | null;
  faculty?: string | null;
  year?: string;
  tokenHash?: Buffer;
  reference?: string;
}

async function book(user: { id: string; email: string }, ev: { summit: string; workshop: string }, o: BookOpts) {
  const tokenHash = o.tokenHash ?? newTokenHash();
  const r = await rpc<BookResult>(
    `select public.book_tickets($1, $2, $3, $4, $5, $6, 'Test Student', 'Test School', $7, 'igcse', 'cairo', null,
       'en', false, true, $8, $9, $10, $11, $12, $13, $14, 'v1.ciphertext') as r`,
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
      o.workshopBus ?? null,
      o.workshopPoint ?? null,
      o.faculty ?? null,
      o.reference ?? randomReference(),
      tokenHash,
    ],
  );
  return { ...r, tokenHash };
}

const ticketsOf = async (userId: string) =>
  (
    await pool.query<{ event_id: string; status: string; reference: string; token_hash: Buffer }>(
      "select event_id, status, reference, token_hash from public.tickets where user_id = $1 order by created_at",
      [userId],
    )
  ).rows;

const review = (adminId: string, orderId: string, action: string, note: string | null = null) =>
  rpc<{ outcome: string; order_status?: string }>("select public.review_order($1, $2, $3, $4) as r", [
    adminId,
    orderId,
    action,
    note,
  ]);

const submitReceipt = (userId: string, orderId: string, file = "receipt.jpg") =>
  rpc<{ outcome: string }>("select public.submit_payment_receipt($1, $2, $3, 'Paid from 010') as r", [
    userId,
    orderId,
    `${userId}/${orderId}/${file}`,
  ]);

async function admin() {
  const a = await createUser();
  await grantRole(a.id, "admin");
  return a;
}

describe("book_tickets", () => {
  it("books both days on one order with one shared QR, holding seats until payment", async () => {
    const ev = await twoDays();
    const faculty = await createFaculty(ev.workshop);
    const user = await createUser();
    const r = await book(user, ev, { summit: true, workshop: true, faculty });
    expect(r).toMatchObject({ outcome: "booked", amount_egp: 300, order_status: "awaiting_payment" });
    expect(Date.parse(r.hold_expires_at!)).toBeGreaterThan(Date.now() + 47 * 3600_000);

    const tickets = await ticketsOf(user.id);
    expect(tickets).toHaveLength(2);
    expect(tickets.every((t) => t.status === "pending_payment")).toBe(true);
    expect(tickets[0].reference).toBe(tickets[1].reference);
    expect(tickets[0].token_hash.equals(tickets[1].token_hash)).toBe(true);

    // Held seats count against capacity.
    const stats = await rpc<{ remaining: number; pending_payment: number }>("select public.event_stats($1) as r", [ev.summit]);
    expect(stats).toMatchObject({ remaining: 9, pending_payment: 1 });

    // A payment reminder is queued (not a ticket confirmation).
    const { rows } = await pool.query("select kind from public.email_outbox where user_id = $1", [user.id]);
    expect(rows.map((x) => x.kind)).toEqual(["payment_pending"]);
  });

  it("prices every combination from the package list", async () => {
    const ev = await twoDays();
    const faculty = await createFaculty(ev.workshop);
    const sp = await createPoint(ev.summit);
    const wp = await createPoint(ev.workshop);
    const cases: [BookOpts, number][] = [
      [{ summit: true, summitBus: false }, 100],
      [{ summit: true, summitBus: true, summitPoint: sp }, 150],
      [{ workshop: true, workshopBus: false, faculty }, 250],
      [{ workshop: true, workshopBus: true, workshopPoint: wp, faculty }, 300],
      [{ summit: true, summitBus: false, workshop: true, workshopBus: false, faculty }, 300],
      [{ summit: true, summitBus: true, summitPoint: sp, workshop: true, workshopBus: false, faculty }, 350],
      [{ summit: true, summitBus: true, summitPoint: sp, workshop: true, workshopBus: true, workshopPoint: wp, faculty }, 400],
    ];
    for (const [opts, price] of cases) {
      const r = await book(await createUser(), ev, opts);
      expect(r, JSON.stringify(opts)).toMatchObject({ outcome: "booked", amount_egp: price });
    }
  });

  it("issues free packages straight away", async () => {
    const ev = await twoDays();
    await pool.query("update public.ticket_packages set price_egp = 0 where code = 'summit'");
    try {
      const user = await createUser();
      const r = await book(user, ev, { summit: true });
      expect(r).toMatchObject({ outcome: "booked", amount_egp: 0, order_status: "paid" });
      expect((await ticketsOf(user.id))[0].status).toBe("active");
      const { rows } = await pool.query("select kind from public.email_outbox where user_id = $1", [user.id]);
      expect(rows.map((x) => x.kind)).toEqual(["registration_confirmation"]);
    } finally {
      await pool.query("update public.ticket_packages set price_egp = 100 where code = 'summit'");
    }
  });

  it("requires a valid, non-full faculty and an allowed grade for the workshop", async () => {
    const ev = await twoDays();
    const small = await createFaculty(ev.workshop, { capacity: 1 });
    const hidden = await createFaculty(ev.workshop, { active: false });
    const other = await createFaculty(ev.summit);
    expect((await book(await createUser(), ev, { workshop: true })).outcome).toBe("faculty_required");
    expect((await book(await createUser(), ev, { workshop: true, faculty: hidden })).outcome).toBe("invalid_faculty");
    expect((await book(await createUser(), ev, { workshop: true, faculty: other })).outcome).toBe("invalid_faculty");
    expect((await book(await createUser(), ev, { workshop: true, faculty: small, year: "grade_9" })).outcome).toBe(
      "grade_not_allowed",
    );
    expect((await book(await createUser(), ev, { workshop: true, faculty: small })).outcome).toBe("booked");
    expect((await book(await createUser(), ev, { workshop: true, faculty: small })).outcome).toBe("faculty_full");
  });

  it("checks capacity, open registration and transport per day", async () => {
    const ev = await twoDays({ workshopCapacity: 1 });
    const faculty = await createFaculty(ev.workshop);
    const point = await createPoint(ev.summit);
    await book(await createUser(), ev, { workshop: true, faculty });
    expect(await book(await createUser(), ev, { summit: true, summitBus: false, workshop: true, faculty })).toMatchObject({
      outcome: "sold_out",
      day: "workshop",
    });
    expect(await book(await createUser(), ev, { summit: true })).toMatchObject({ outcome: "transport_required", day: "summit" });
    expect(await book(await createUser(), ev, { summit: true, summitBus: true })).toMatchObject({ outcome: "transport_required" });
    await pool.query("update public.events set registration_open = false where id = $1", [ev.summit]);
    expect(await book(await createUser(), ev, { summit: true, summitBus: true, summitPoint: point })).toMatchObject({
      outcome: "closed",
      day: "summit",
    });
    expect((await book(await createUser(), ev, {})).outcome).toBe("nothing_selected");
  });

  it("allows one open order per student and blocks booking a day twice", async () => {
    const ev = await twoDays();
    const faculty = await createFaculty(ev.workshop);
    const user = await createUser();
    const first = await book(user, ev, { summit: true });
    expect(await book(user, ev, { workshop: true, faculty })).toMatchObject({ outcome: "pending_order", order_id: first.order_id });
    const a = await admin();
    expect((await review(a.id, first.order_id!, "approve")).outcome).toBe("updated");
    expect(await book(user, ev, { summit: true })).toMatchObject({ outcome: "already_registered", day: "summit" });
  });

  it("adds the other day later for the difference, on the same QR", async () => {
    const ev = await twoDays();
    const faculty = await createFaculty(ev.workshop);
    const a = await admin();
    const user = await createUser();
    const first = await book(user, ev, { summit: true });
    await review(a.id, first.order_id!, "approve");
    const second = await book(user, ev, { workshop: true, faculty });
    // both (300) − summit (100)
    expect(second).toMatchObject({ outcome: "booked", amount_egp: 200, reference: first.reference });
    const tickets = await ticketsOf(user.id);
    expect(tickets.map((t) => t.status)).toEqual(["active", "pending_payment"]);
    expect(tickets[0].token_hash.equals(tickets[1].token_hash)).toBe(true);

    // Legacy free summit ticket (registered before payments) pays the same difference.
    const legacy = await createUser();
    await register(legacy, ev.summit);
    expect(await book(legacy, ev, { workshop: true, faculty })).toMatchObject({ outcome: "booked", amount_egp: 200 });
  });
});

describe("payments", () => {
  it("saves the InstaPay link, keeps it when an older admin page omits it, and rejects non-https links", async () => {
    const a = await admin();
    const save = (data: object) => rpc("select public.save_payment_settings($1, $2::jsonb) as r", [a.id, JSON.stringify(data)]);
    const read = async () => (await pool.query("select instapay_address, payment_link, hold_hours from public.payment_settings")).rows[0];
    const before = await read();
    // Seeded by the migration.
    expect(before.payment_link).toMatch(/^https:\/\/ipn\.eg\//);
    try {
      expect((await save({ instapay_address: "x@instapay", hold_hours: 48, payment_link: "https://ipn.eg/S/x/instapay/abc" })).outcome).toBe("updated");
      expect(await read()).toMatchObject({ instapay_address: "x@instapay", payment_link: "https://ipn.eg/S/x/instapay/abc" });
      await save({ instapay_address: "x@instapay", hold_hours: 48 });
      expect((await read()).payment_link).toBe("https://ipn.eg/S/x/instapay/abc");
      await expect(save({ instapay_address: "x@instapay", hold_hours: 48, payment_link: "javascript:alert(1)" })).rejects.toThrow();
      expect((await save({ payment_link: "", hold_hours: 48 })).outcome).toBe("updated");
      expect((await read()).payment_link).toBeNull();
    } finally {
      await pool.query("update public.payment_settings set instapay_address = $1, payment_link = $2, hold_hours = $3", [
        before.instapay_address,
        before.payment_link,
        before.hold_hours,
      ]);
    }
  });

  it("receipt → review → approve activates every ticket and queues confirmations", async () => {
    const ev = await twoDays();
    const faculty = await createFaculty(ev.workshop);
    const a = await admin();
    const user = await createUser();
    const r = await book(user, ev, { summit: true, workshop: true, faculty });
    expect((await submitReceipt(user.id, r.order_id!)).outcome).toBe("submitted");
    const order = (await pool.query("select status, hold_expires_at from public.orders where id = $1", [r.order_id])).rows[0];
    expect(order).toMatchObject({ status: "in_review", hold_expires_at: null });

    expect((await review(user.id, r.order_id!, "approve")).outcome).toBe("forbidden");
    expect(await review(a.id, r.order_id!, "approve")).toMatchObject({ outcome: "updated", order_status: "paid" });
    expect((await ticketsOf(user.id)).map((t) => t.status)).toEqual(["active", "active"]);
    const { rows } = await pool.query(
      "select count(*)::int as n from public.email_outbox where user_id = $1 and kind = 'registration_confirmation'",
      [user.id],
    );
    // One confirmation for the whole order (the email lists both days).
    expect(rows[0].n).toBe(1);
    expect((await review(a.id, r.order_id!, "approve")).outcome).toBe("invalid_state");
  });

  it("only accepts receipts stored under the student's own order", async () => {
    const ev = await twoDays();
    const user = await createUser();
    const other = await createUser();
    const r = await book(user, ev, { summit: true });
    expect((await submitReceipt(other.id, r.order_id!)).outcome).toBe("not_found");
    await expect(
      rpc("select public.submit_payment_receipt($1, $2, $3, null) as r", [user.id, r.order_id, `${other.id}/${r.order_id}/x.jpg`]),
    ).rejects.toThrow(/does not belong/);
    await expect(rpc("select public.submit_payment_receipt($1, $2, '../etc/passwd', null) as r", [user.id, r.order_id])).rejects.toThrow(
      /invalid receipt path/,
    );
  });

  it("reject asks for a new receipt with a fresh hold; cancel releases the seats", async () => {
    const ev = await twoDays();
    const a = await admin();
    const user = await createUser();
    const r = await book(user, ev, { summit: true });
    await submitReceipt(user.id, r.order_id!);
    expect((await review(a.id, r.order_id!, "reject")).outcome).toBe("note_required");
    expect(await review(a.id, r.order_id!, "reject", "Amount doesn't match")).toMatchObject({ order_status: "awaiting_payment" });
    const order = (await pool.query("select receipt_path, review_note, hold_expires_at from public.orders where id = $1", [r.order_id]))
      .rows[0];
    expect(order.receipt_path).toBeNull();
    expect(order.review_note).toBe("Amount doesn't match");
    expect(order.hold_expires_at).not.toBeNull();

    expect(await review(a.id, r.order_id!, "cancel")).toMatchObject({ order_status: "cancelled" });
    expect((await ticketsOf(user.id))[0].status).toBe("cancelled");
    // The student can book again.
    expect((await book(user, ev, { summit: true })).outcome).toBe("booked");
  });

  it("expires unpaid holds and frees the seat for someone else", async () => {
    const ev = await twoDays({ capacity: 1 });
    const user = await createUser();
    const r = await book(user, ev, { summit: true });
    expect((await book(await createUser(), ev, { summit: true })).outcome).toBe("sold_out");
    await pool.query("update public.orders set hold_expires_at = now() - interval '1 minute' where id = $1", [r.order_id]);
    // Uploading after expiry is refused.
    expect((await submitReceipt(user.id, r.order_id!)).outcome).toBe("expired");
    expect((await ticketsOf(user.id))[0].status).toBe("cancelled");
    expect((await book(await createUser(), ev, { summit: true })).outcome).toBe("booked");
  });

  it("never lets an admin reactivate an unpaid ticket for free", async () => {
    const ev = await twoDays();
    const a = await admin();
    const user = await createUser();
    const r = await book(user, ev, { summit: true });
    await review(a.id, r.order_id!, "cancel");
    const [ticket] = (await pool.query("select id from public.tickets where user_id = $1", [user.id])).rows;
    expect((await setStatus(a.id, ticket.id, "reactivate")).outcome).toBe("invalid_transition");
  });
});

describe("scanner across two days", () => {
  it("one QR admits each paid day once and is refused on a day it doesn't cover", async () => {
    const ev = await twoDays();
    const faculty = await createFaculty(ev.workshop);
    const a = await admin();
    const staff = await createUser();
    await grantRole(staff.id, "staff");

    const both = await createUser();
    const rb = await book(both, ev, { summit: true, workshop: true, faculty });
    // Unpaid tickets can't get in.
    expect((await lookup(staff.id, ev.workshop, rb.tokenHash)).outcome).toBe("unpaid");
    expect((await approve(staff.id, ev.workshop, rb.tokenHash)).outcome).toBe("unpaid");
    await review(a.id, rb.order_id!, "approve");

    const res = await lookup(staff.id, ev.workshop, rb.tokenHash);
    expect(res).toMatchObject({ outcome: "valid" });
    expect((res as unknown as { days: string[] }).days.sort()).toEqual(["summit", "workshop"]);
    expect((await approve(staff.id, ev.workshop, rb.tokenHash)).outcome).toBe("approved");
    expect((await approve(staff.id, ev.workshop, rb.tokenHash)).outcome).toBe("already_checked_in");
    // Same QR still valid on the other day.
    expect((await approve(staff.id, ev.summit, rb.tokenHash)).outcome).toBe("approved");

    const summitOnly = await createUser();
    const rs = await book(summitOnly, ev, { summit: true });
    await review(a.id, rs.order_id!, "approve");
    const wrong = await lookup(staff.id, ev.workshop, rs.tokenHash);
    expect(wrong).toMatchObject({ outcome: "wrong_event", full_name: "Test Student" });
    expect((await lookup(staff.id, ev.workshop, null, rs.reference)).outcome).toBe("wrong_event");
    expect((await lookup(staff.id, ev.summit, null, rs.reference)).outcome).toBe("valid");
  });
});

describe("review_order permissions", () => {
  it("lets a payment approver approve and send back, but not cancel; scanners get nothing", async () => {
    const ev = await twoDays();
    const approver = await createUser();
    await grantRole(approver.id, "approver");
    const scanner = await createUser();
    await grantRole(scanner.id, "staff");

    const a = await createUser();
    const ra = await book(a, ev, { summit: true, summitBus: false });
    await submitReceipt(a.id, ra.order_id!);
    expect((await review(scanner.id, ra.order_id!, "approve")).outcome).toBe("forbidden");
    expect((await review(approver.id, ra.order_id!, "approve")).outcome).toBe("updated");
    expect((await ticketsOf(a.id))[0].status).toBe("active");

    const b = await createUser();
    const rb = await book(b, ev, { summit: true, summitBus: false });
    await submitReceipt(b.id, rb.order_id!);
    expect((await review(approver.id, rb.order_id!, "reject", "Amount is short")).outcome).toBe("updated");
    expect((await review(approver.id, rb.order_id!, "cancel")).outcome).toBe("forbidden");
    expect((await review((await admin()).id, rb.order_id!, "cancel")).outcome).toBe("updated");
  });
});
