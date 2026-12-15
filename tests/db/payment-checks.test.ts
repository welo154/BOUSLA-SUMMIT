import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createEvent, createUser, grantRole, newTokenHash, pool, randomReference, rpc } from "./helpers";

/*
 * InstaPay payment checks (20261215000200_payment_checks.sql): reference
 * numbers, one booking per transfer, upload history and the reviewer's check.
 * Summit-only booking costs 100 (seeded ticket_packages).
 */

async function bookSummit(user: { id: string; email: string }) {
  const summit = await createEvent({ capacity: 10 });
  const workshop = await createEvent({ capacity: 10 });
  await pool.query("update public.events set kind = 'workshop' where id = $1", [workshop]);
  const r = await rpc<{
    outcome: string;
    order_id: string;
    amount_egp: number;
  }>(
    `select public.book_tickets($1, $2, $3, $4, true, false, 'Test Student', 'Test School', 'grade_11', 'igcse', 'cairo', null,
       'en', false, true, null, null, null, null, null, $5, $6, 'v1.ciphertext') as r`,
    [user.id, user.email, summit, workshop, randomReference(), newTokenHash()],
  );
  expect(r.outcome).toBe("booked");
  return r;
}

interface ProofOpts {
  reference?: string;
  amount?: number;
  payer?: string;
  account?: string | null;
  image?: string;
}

const proof = (userId: string, orderId: string, o: ProofOpts = {}) =>
  rpc<{ outcome: string }>("select public.submit_payment_proof($1, $2, $3, $4, $5, $6, $7, $8) as r", [
    userId,
    orderId,
    `${userId}/${orderId}/${randomUUID()}.jpg`,
    createHash("sha256")
      .update(o.image ?? randomUUID())
      .digest("hex"),
    o.reference ?? randomUUID().replace(/-/g, "").slice(0, 12),
    o.amount ?? 100,
    o.payer ?? "Parent Name",
    o.account ?? null,
  ]);

const review = (
  adminId: string,
  orderId: string,
  action: string,
  o: {
    reason?: string | null;
    note?: string | null;
    amount?: number | null;
    tail?: string | null;
  } = {},
) =>
  rpc<{ outcome: string; order_status?: string }>("select public.review_payment($1, $2, $3, $4, $5, $6, $7) as r", [
    adminId,
    orderId,
    action,
    o.reason ?? null,
    o.note ?? null,
    o.amount ?? null,
    o.tail ?? null,
  ]);

async function admin() {
  const a = await createUser();
  await grantRole(a.id, "admin");
  return a;
}

const orderOf = async (id: string) => (await pool.query("select * from public.orders where id = $1", [id])).rows[0];

describe("submit_payment_proof", () => {
  it("stores the transfer details, normalising the reference, and keeps every upload", async () => {
    const user = await createUser();
    const r = await bookSummit(user);
    expect(
      (
        await proof(user.id, r.order_id, {
          reference: "ab 12-cd34ef",
          payer: "  Mona Ali ",
        })
      ).outcome,
    ).toBe("submitted");
    expect(await orderOf(r.order_id)).toMatchObject({
      status: "in_review",
      instapay_reference: "AB12CD34EF",
      paid_amount_egp: 100,
      payer_name: "Mona Ali",
      hold_expires_at: null,
    });
    // A corrected upload replaces the details but the first one stays on record.
    expect((await proof(user.id, r.order_id, { reference: "XY98765432" })).outcome).toBe("submitted");
    const { rows } = await pool.query("select instapay_reference from public.payment_receipts where order_id = $1 order by created_at", [
      r.order_id,
    ]);
    expect(rows.map((x) => x.instapay_reference)).toEqual(["AB12CD34EF", "XY98765432"]);
    expect((await orderOf(r.order_id)).instapay_reference).toBe("XY98765432");
  });

  it("refuses a reference already used by another live booking, and logs the attempt", async () => {
    const a = await createUser();
    const b = await createUser();
    const ra = await bookSummit(a);
    const rb = await bookSummit(b);
    const ref = `REF${Date.now()}`;
    expect((await proof(a.id, ra.order_id, { reference: ref })).outcome).toBe("submitted");
    expect((await proof(b.id, rb.order_id, { reference: ref.toLowerCase() })).outcome).toBe("reference_used");
    expect((await orderOf(rb.order_id)).status).toBe("awaiting_payment");
    const { rows } = await pool.query(
      "select count(*)::int as n from public.audit_logs where action = 'order.reference_reused' and target_id = $1",
      [rb.order_id],
    );
    expect(rows[0].n).toBe(1);
    // The owner can resubmit the same reference on their own booking.
    expect((await proof(a.id, ra.order_id, { reference: ref })).outcome).toBe("submitted");
  });

  it("frees the reference when the booking holding it is cancelled", async () => {
    const adm = await admin();
    const a = await createUser();
    const b = await createUser();
    const ra = await bookSummit(a);
    const rb = await bookSummit(b);
    const ref = `FREE${Date.now()}`;
    await proof(a.id, ra.order_id, { reference: ref });
    expect((await review(adm.id, ra.order_id, "cancel", { reason: "duplicate" })).order_status).toBe("cancelled");
    expect((await proof(b.id, rb.order_id, { reference: ref })).outcome).toBe("submitted");
  });

  it("validates its inputs", async () => {
    const user = await createUser();
    const r = await bookSummit(user);
    await expect(proof(user.id, r.order_id, { reference: "12" })).rejects.toThrow(/invalid reference/);
    await expect(proof(user.id, r.order_id, { amount: 0 })).rejects.toThrow(/invalid amount/);
    await expect(proof(user.id, r.order_id, { payer: " " })).rejects.toThrow(/invalid payer name/);
    const other = await createUser();
    expect((await proof(other.id, r.order_id)).outcome).toBe("not_found");
  });
});

describe("review_payment", () => {
  it("approves only after the reviewer's own check matches the reference and covers the amount", async () => {
    const adm = await admin();
    const user = await createUser();
    const r = await bookSummit(user);
    await proof(user.id, r.order_id, { reference: "INSTA123456789" });

    expect(
      (
        await review(user.id, r.order_id, "approve", {
          amount: 100,
          tail: "6789",
        })
      ).outcome,
    ).toBe("forbidden");
    expect((await review(adm.id, r.order_id, "approve")).outcome).toBe("check_required");
    expect((await review(adm.id, r.order_id, "approve", { amount: 100 })).outcome).toBe("check_required");
    expect(
      (
        await review(adm.id, r.order_id, "approve", {
          amount: 100,
          tail: "1234",
        })
      ).outcome,
    ).toBe("reference_mismatch");
    expect(
      (
        await review(adm.id, r.order_id, "approve", {
          amount: 90,
          tail: "6789",
        })
      ).outcome,
    ).toBe("amount_short");
    expect(
      await review(adm.id, r.order_id, "approve", {
        amount: 100,
        tail: " 6789",
      }),
    ).toMatchObject({
      outcome: "updated",
      order_status: "paid",
    });
    expect(await orderOf(r.order_id)).toMatchObject({
      verified_amount_egp: 100,
      verified_reference_tail: "6789",
      reviewed_by: adm.id,
    });
    const t = await pool.query("select status from public.tickets where user_id = $1", [user.id]);
    expect(t.rows[0].status).toBe("active");
    const { rows } = await pool.query(
      "select count(*)::int as n from public.audit_logs where action = 'order.check_mismatch' and target_id = $1",
      [r.order_id],
    );
    expect(rows[0].n).toBe(1);
  });

  it("approving without a reference on file (paid in person) needs a note", async () => {
    const adm = await admin();
    const user = await createUser();
    const r = await bookSummit(user);
    expect((await review(adm.id, r.order_id, "approve", { amount: 100 })).outcome).toBe("note_required");
    expect(
      (
        await review(adm.id, r.order_id, "approve", {
          amount: 100,
          note: "Paid cash at the desk",
        })
      ).order_status,
    ).toBe("paid");
  });

  it("sends back with a reason, keeps the screenshot on record and records a short amount", async () => {
    const adm = await admin();
    const user = await createUser();
    const r = await bookSummit(user);
    await proof(user.id, r.order_id, { amount: 60 });
    expect((await review(adm.id, r.order_id, "reject")).outcome).toBe("reason_required");
    expect((await review(adm.id, r.order_id, "reject", { reason: "other" })).outcome).toBe("note_required");
    expect((await review(adm.id, r.order_id, "reject", { reason: "amount_short" })).outcome).toBe("check_required");
    expect(
      await review(adm.id, r.order_id, "reject", {
        reason: "amount_short",
        amount: 60,
      }),
    ).toMatchObject({
      order_status: "awaiting_payment",
    });
    const o = await orderOf(r.order_id);
    expect(o).toMatchObject({
      review_reason: "amount_short",
      verified_amount_egp: 60,
      receipt_path: null,
    });
    expect(o.hold_expires_at).not.toBeNull();
    const kept = await pool.query("select count(*)::int as n from public.payment_receipts where order_id = $1", [r.order_id]);
    expect(kept.rows[0].n).toBe(1);
    const mail = await pool.query("select count(*)::int as n from public.email_outbox where user_id = $1 and kind = 'payment_rejected'", [
      user.id,
    ]);
    expect(mail.rows[0].n).toBe(1);
  });
});

describe("order_payment_checks", () => {
  it("flags reused references and identical screenshots across bookings, with history", async () => {
    const adm = await admin();
    const a = await createUser();
    const b = await createUser();
    const ra = await bookSummit(a);
    const rb = await bookSummit(b);
    const ref = `DUP${Date.now()}`;
    await proof(a.id, ra.order_id, { reference: ref, image: "same-image" });
    await review(adm.id, ra.order_id, "cancel", { reason: "duplicate" });
    await proof(b.id, rb.order_id, { reference: ref, image: "same-image" });

    const { rows } = await pool.query("select * from public.order_payment_checks($1, $2)", [adm.id, [rb.order_id]]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      instapay_reference: ref,
      reference_used_by: 1,
      same_image_orders: 1,
    });
    expect(rows[0].receipts).toHaveLength(1);
    expect(rows[0].receipts[0]).toMatchObject({
      reference: ref,
      current: true,
    });

    const found = await pool.query("select * from public.orders_by_instapay_reference($1, $2)", [adm.id, ref.slice(-6)]);
    expect(found.rows.map((x) => x.orders_by_instapay_reference).sort()).toEqual([ra.order_id, rb.order_id].sort());

    // Not for non-admins.
    const none = await pool.query("select * from public.order_payment_checks($1, $2)", [a.id, [rb.order_id]]);
    expect(none.rows).toHaveLength(0);
  });
});
