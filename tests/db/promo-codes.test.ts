import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { asRole, createEvent, createUser, grantRole, newTokenHash, pool, randomReference, rpc } from "./helpers";

/*
 * School promo codes (20261221000100_promo_codes.sql).
 * Seeded prices: summit 100, workshop 250, both 300.
 */

interface BookResult {
  outcome: string;
  order_id?: string;
  amount_egp?: number;
  order_status?: string;
  discount_egp?: number;
}

async function twoDays() {
  const summit = await createEvent({ capacity: 50 });
  const workshop = await createEvent({ capacity: 50 });
  await pool.query("update public.events set kind = 'workshop', allowed_school_years = $2 where id = $1", [
    workshop,
    ["grade_10", "grade_11", "grade_12"],
  ]);
  return { summit, workshop };
}

async function book(
  user: { id: string; email: string },
  ev: { summit: string; workshop: string },
  o: { summit?: boolean; workshop?: boolean; code?: string | null },
) {
  return rpc<BookResult>(
    `select public.book_tickets($1, $2, $3, $4, $5, $6, 'Test Student', 'Test School', 'grade_11', 'igcse', 'cairo', null,
       'en', false, true, null, null, null, null, null, $7, $8, 'v1.ciphertext', $9) as r`,
    [user.id, user.email, ev.summit, ev.workshop, o.summit ?? false, o.workshop ?? false, randomReference(), newTokenHash(), o.code ?? null],
  );
}

async function admin() {
  const a = await createUser();
  await grantRole(a.id, "admin");
  return a;
}

const uniq = (p: string) => `${p}-${randomUUID().slice(0, 6).toUpperCase()}`;

async function createBatch(
  adminId: string,
  data: Partial<{ name: string; discount_kind: string; discount_value: number; uses_per_code: number; expires_at: string | null }>,
  codes: string[],
) {
  return rpc<{ outcome: string; id?: string; count?: number; field?: string; codes?: string[] }>(
    "select public.create_promo_batch($1, $2, $3) as r",
    [adminId, JSON.stringify({ name: "Nile School", discount_kind: "percent", discount_value: 100, uses_per_code: 1, ...data }), codes],
  );
}

const check = (userId: string | null, code: string) =>
  rpc<{ outcome: string; discount_kind?: string; discount_value?: number; code_id?: string }>(
    "select public.check_promo_code($1, $2) as r",
    [userId, code],
  );

describe("promo codes", () => {
  it("a 100% code makes the booking free: paid at once, active ticket, no InstaPay", async () => {
    const ev = await twoDays();
    const a = await admin();
    const code = uniq("FREE");
    expect(await createBatch(a.id, {}, [code])).toMatchObject({ outcome: "created", count: 1 });

    const user = await createUser();
    // Lower-case with spaces still matches.
    const r = await book(user, ev, { summit: true, workshop: true, code: ` ${code.toLowerCase()} ` });
    expect(r).toMatchObject({ outcome: "booked", amount_egp: 0, order_status: "paid", discount_egp: 300 });
    const { rows } = await pool.query("select status from public.tickets where user_id = $1", [user.id]);
    expect(rows.map((x) => x.status)).toEqual(["active", "active"]);
    const { rows: mail } = await pool.query("select kind from public.email_outbox where user_id = $1", [user.id]);
    expect(mail.map((m) => m.kind)).not.toContain("payment_pending");
  });

  it("percent and fixed-amount codes lower the amount to pay", async () => {
    const ev = await twoDays();
    const a = await admin();
    const half = uniq("HALF");
    const fifty = uniq("FIFTY");
    await createBatch(a.id, { discount_value: 50 }, [half]);
    await createBatch(a.id, { discount_kind: "amount", discount_value: 50 }, [fifty]);

    expect(await book(await createUser(), ev, { workshop: true, code: half })).toMatchObject({
      outcome: "booked",
      amount_egp: 125,
      discount_egp: 125,
      order_status: "awaiting_payment",
    });
    expect(await book(await createUser(), ev, { summit: true, code: fifty })).toMatchObject({
      outcome: "booked",
      amount_egp: 50,
      discount_egp: 50,
    });
  });

  it("a fixed amount bigger than the price makes it free, never negative", async () => {
    const ev = await twoDays();
    const a = await admin();
    const code = uniq("BIG");
    await createBatch(a.id, { discount_kind: "amount", discount_value: 1000 }, [code]);
    expect(await book(await createUser(), ev, { summit: true, code })).toMatchObject({
      outcome: "booked",
      amount_egp: 0,
      discount_egp: 100,
      order_status: "paid",
    });
  });

  it("refuses unknown, switched-off, expired and used-up codes, and saves nothing", async () => {
    const ev = await twoDays();
    const a = await admin();
    const single = uniq("ONE");
    const off = uniq("OFF");
    const old = uniq("OLD");
    await createBatch(a.id, {}, [single]);
    const offBatch = await createBatch(a.id, {}, [off]);
    await createBatch(a.id, { expires_at: new Date(Date.now() - 60_000).toISOString() }, [old]);
    await pool.query("update public.promo_batches set is_active = false where id = $1", [offBatch.id]);

    const user = await createUser();
    expect((await book(user, ev, { summit: true, code: "NOPE-0000" })).outcome).toBe("promo_invalid");
    expect((await book(user, ev, { summit: true, code: off })).outcome).toBe("promo_invalid");
    expect((await book(user, ev, { summit: true, code: old })).outcome).toBe("promo_expired");
    const { rows } = await pool.query("select 1 from public.orders where user_id = $1", [user.id]);
    expect(rows).toHaveLength(0);

    expect((await book(await createUser(), ev, { summit: true, code: single })).outcome).toBe("booked");
    expect((await check(null, single)).outcome).toBe("used_up");
    expect((await book(await createUser(), ev, { summit: true, code: single })).outcome).toBe("promo_used_up");
  });

  it("a multi-use code works for several students but once per student; cancelled bookings give the use back", async () => {
    const ev = await twoDays();
    const a = await admin();
    const code = uniq("SCHOOL");
    await createBatch(a.id, { discount_value: 20, uses_per_code: 2 }, [code]);

    const s1 = await createUser();
    const r1 = await book(s1, ev, { summit: true, code });
    expect(r1).toMatchObject({ outcome: "booked", amount_egp: 80 });
    expect((await check(s1.id, code)).outcome).toBe("already_used");
    expect((await check(null, code)).outcome).toBe("valid");

    expect((await book(await createUser(), ev, { summit: true, code })).outcome).toBe("booked");
    expect((await book(await createUser(), ev, { summit: true, code })).outcome).toBe("promo_used_up");

    // s1's hold runs out: the use comes back.
    await pool.query("update public.orders set hold_expires_at = now() - interval '1 minute' where id = $1", [r1.order_id]);
    await pool.query("select private.expire_order_holds()");
    expect((await book(await createUser(), ev, { summit: true, code })).outcome).toBe("booked");
  });

  it("ignores a code when there's nothing to pay", async () => {
    const ev = await twoDays();
    await pool.query("update public.ticket_packages set price_egp = 0 where code = 'summit'");
    try {
      const a = await admin();
      const code = uniq("ZERO");
      await createBatch(a.id, {}, [code]);
      const r = await book(await createUser(), ev, { summit: true, code });
      expect(r).toMatchObject({ outcome: "booked", amount_egp: 0, discount_egp: 0 });
      expect((await check(null, code)).outcome).toBe("valid");
    } finally {
      await pool.query("update public.ticket_packages set price_egp = 100 where code = 'summit'");
    }
  });

  it("check_promo_code tells the form the discount without revealing the code's id", async () => {
    const a = await admin();
    const code = uniq("SHOW");
    await createBatch(a.id, { discount_kind: "amount", discount_value: 75 }, [code]);
    const r = await check(null, code.toLowerCase());
    expect(r).toMatchObject({ outcome: "valid", discount_kind: "amount", discount_value: 75, code });
    expect(r.code_id).toBeUndefined();
  });

  it("only admins manage lists; codes are unique; used codes can't be deleted", async () => {
    const ev = await twoDays();
    const a = await admin();
    const staff = await createUser();
    await grantRole(staff.id, "staff");
    const code = uniq("ADM");
    expect((await createBatch(staff.id, {}, [code])).outcome).toBe("forbidden");
    expect((await createBatch(a.id, { discount_value: 150 }, [code])).outcome).toBe("invalid");
    expect((await createBatch(a.id, {}, ["bad code!"])).outcome).toBe("invalid");

    const b = await createBatch(a.id, {}, [code]);
    expect(b.outcome).toBe("created");
    expect(await createBatch(a.id, {}, [code, uniq("NEW")])).toMatchObject({ outcome: "code_taken", codes: [code] });
    const more = uniq("MORE");
    expect(
      await rpc("select public.add_promo_codes($1, $2, $3) as r", [a.id, b.id, [more]]),
    ).toMatchObject({ outcome: "created", count: 1 });

    expect(
      await rpc("select public.update_promo_batch($1, $2, $3) as r", [
        a.id,
        b.id,
        JSON.stringify({ name: "Nile School (half)", discount_kind: "percent", discount_value: 50, uses_per_code: 1 }),
      ]),
    ).toMatchObject({ outcome: "updated" });

    await book(await createUser(), ev, { summit: true, code });
    const { rows: ids } = await pool.query<{ id: string; code: string }>("select id, code from public.promo_codes where batch_id = $1", [b.id]);
    const used = ids.find((x) => x.code === code)!.id;
    const unused = ids.find((x) => x.code === more)!.id;
    expect((await rpc("select public.delete_promo_code($1, $2) as r", [a.id, used])).outcome).toBe("in_use");
    expect((await rpc("select public.delete_promo_batch($1, $2) as r", [a.id, b.id])).outcome).toBe("in_use");
    expect((await rpc("select public.delete_promo_code($1, $2) as r", [a.id, unused])).outcome).toBe("deleted");

    // Switch one code off.
    expect((await rpc("select public.set_promo_code_active($1, $2, false) as r", [a.id, used])).outcome).toBe("updated");
    expect((await check(null, code)).outcome).toBe("invalid");

    const { rows: batch } = await pool.query("select * from public.admin_promo_batches where id = $1", [b.id]);
    expect(batch[0]).toMatchObject({ code_count: 1, use_count: 1, discount_value: 50 });
    const { rows: order } = await pool.query("select promo_code, discount_egp from public.admin_orders where promo_code = $1", [code]);
    expect(order[0]).toMatchObject({ promo_code: code, discount_egp: 50 });
  });

  it("students and anonymous users can't read codes or call the functions", async () => {
    const user = await createUser();
    await expect(asRole("authenticated", user.id, (c) => c.query("select * from public.promo_codes"))).rejects.toThrow();
    await expect(
      asRole("anon", null, (c) => c.query("select public.check_promo_code(null, 'X')")),
    ).rejects.toThrow();
  });
});
