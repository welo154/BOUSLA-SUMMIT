import { describe, expect, it } from "vitest";
import { bookingPrice, bundleSaving, dayPrice, formatEgp, NOTHING, packagePrice, type TicketPackage } from "@/lib/pricing";
import { renderPaymentEmail, renderTicketEmail } from "@/lib/services/email/templates";
import {
  bookingSchemaFor,
  orderReviewSchema,
  paymentProofSchema,
  paymentSettingsSchema,
  profileUpdateSchema,
  scanRequestSchema,
  studentFilterSchema,
  transportChoiceSchema,
} from "@/lib/validation";

const P = (code: string, s: number, sb: number, w: number, wb: number, price: number): TicketPackage => ({
  code,
  includes_summit: !!s,
  summit_bus: !!sb,
  includes_workshop: !!w,
  workshop_bus: !!wb,
  price_egp: price,
});

// The organisers' agreed price list.
const packages = [
  P("summit", 1, 0, 0, 0, 100),
  P("summit_bus", 1, 1, 0, 0, 150),
  P("workshop", 0, 0, 1, 0, 250),
  P("workshop_bus", 0, 0, 1, 1, 300),
  P("both", 1, 0, 1, 0, 300),
  P("both_summit_bus", 1, 1, 1, 0, 350),
  P("both_workshop_bus", 1, 0, 1, 1, 350),
  P("both_buses", 1, 1, 1, 1, 400),
];

describe("pricing", () => {
  it("prices every combination", () => {
    expect(packagePrice(packages, { ...NOTHING, summit: true })).toBe(100);
    expect(packagePrice(packages, { ...NOTHING, summit: true, summitBus: true })).toBe(150);
    expect(packagePrice(packages, { ...NOTHING, workshop: true })).toBe(250);
    expect(packagePrice(packages, { ...NOTHING, workshop: true, workshopBus: true })).toBe(300);
    expect(packagePrice(packages, { summit: true, summitBus: false, workshop: true, workshopBus: false })).toBe(300);
    expect(packagePrice(packages, { summit: true, summitBus: true, workshop: true, workshopBus: true })).toBe(400);
    expect(packagePrice(packages, NOTHING)).toBe(0);
  });

  it("ignores a bus flag for a day that isn't booked", () => {
    expect(packagePrice(packages, { ...NOTHING, summit: true, workshopBus: true })).toBe(100);
  });

  it("charges only the difference when adding a day", () => {
    const heldSummit = { ...NOTHING, summit: true };
    expect(bookingPrice(packages, { ...NOTHING, workshop: true }, heldSummit)).toBe(200);
    expect(bookingPrice(packages, { ...NOTHING, workshop: true, workshopBus: true }, heldSummit)).toBe(250);
    const heldWorkshopBus = { ...NOTHING, workshop: true, workshopBus: true };
    expect(bookingPrice(packages, { ...NOTHING, summit: true, summitBus: true }, heldWorkshopBus)).toBe(100);
  });

  it("returns null for a combination that isn't sold", () => {
    expect(bookingPrice(packages.filter((p) => p.code !== "both"), { summit: true, summitBus: false, workshop: true, workshopBus: false })).toBeNull();
  });

  it("shows the both-days saving", () => {
    expect(bundleSaving(packages, { summit: true, summitBus: false, workshop: true, workshopBus: false })).toBe(50);
    expect(bundleSaving(packages, { summit: true, summitBus: true, workshop: true, workshopBus: true })).toBe(50);
    expect(bundleSaving(packages, { ...NOTHING, summit: true })).toBe(0);
    expect(dayPrice(packages, "workshop", true)).toBe(300);
  });

  it("formats Egyptian pounds with Latin digits", () => {
    expect(formatEgp(1250, "en")).toBe("EGP 1,250");
    expect(formatEgp(300, "ar")).toBe("300 جنيه");
  });
});

describe("booking validation", () => {
  const base = {
    fullName: "Mona Ahmed",
    schoolName: "Cairo American College",
    schoolYear: "grade_11",
    governorate: "cairo",
    phone: "",
    certificateType: "igcse",
    privacyAck: true,
  };
  const open = { summitOpen: true, workshopOpen: true, summitTransport: true, workshopTransport: true, faculties: true };
  const issues = (schema: ReturnType<typeof bookingSchemaFor>, v: object) => {
    const r = schema.safeParse(v);
    return r.success ? [] : r.error.issues.map((i) => `${String(i.path[0])}:${i.message}`);
  };

  // The browser form submits the resolver's *parsed* values (empty → null) and
  // the server action parses them again: that second parse must pass too.
  // Regression: an empty optional phone failed with "Something went wrong".
  it("takes an https InstaPay link or nothing", () => {
    const ok = paymentSettingsSchema.safeParse({ hold_hours: "48", payment_link: " https://ipn.eg/S/bousla.tajan/instapay/65XG5c " });
    expect(ok.success && ok.data.payment_link).toBe("https://ipn.eg/S/bousla.tajan/instapay/65XG5c");
    expect(paymentSettingsSchema.parse({ hold_hours: "48", payment_link: "" }).payment_link).toBeNull();
    for (const bad of ["http://ipn.eg/x", "javascript:alert(1)", "ipn.eg/S/x"]) {
      const r = paymentSettingsSchema.safeParse({ hold_hours: "48", payment_link: bad });
      expect(r.success ? [] : r.error.issues.map((i) => i.message)).toEqual(["invalid_url"]);
    }
  });

  it("accepts its own parsed output (client parse, then server parse)", () => {
    const s = bookingSchemaFor(open);
    const forms = [
      { ...base, wantSummit: true, summitBus: "no", summitPointId: "", workshopPointId: "", facultyId: "" },
      {
        ...base,
        phone: "010 1234 5678",
        wantWorkshop: true,
        workshopBus: "yes",
        workshopPointId: "00000000-0000-4000-8000-000000000001",
        facultyId: "00000000-0000-4000-8000-000000000002",
      },
    ];
    for (const form of forms) {
      const once = s.parse(form);
      expect(s.safeParse(once).success).toBe(true);
      expect(s.parse(once)).toEqual(once);
    }
    const profile = profileUpdateSchema.parse({ ...base, certificateType: "", marketingOptIn: false });
    expect(profile.phone).toBeNull();
    expect(profileUpdateSchema.safeParse(profile).success).toBe(true);
    const transport = transportChoiceSchema.parse({ needsTransport: "no", transportPointId: "" });
    expect(transportChoiceSchema.safeParse(transport).success).toBe(true);
  });

  it("needs at least one open day", () => {
    expect(issues(bookingSchemaFor(open), base)).toContain("wantWorkshop:day_required");
    expect(issues(bookingSchemaFor({ ...open, summitOpen: false }), { ...base, wantSummit: true })).toContain("wantWorkshop:day_required");
  });

  it("asks the bus question and a faculty only for the days booked", () => {
    const s = bookingSchemaFor(open);
    expect(issues(s, { ...base, wantWorkshop: true })).toEqual(
      expect.arrayContaining(["workshopBus:transport_required", "facultyId:faculty_required"]),
    );
    expect(issues(s, { ...base, wantSummit: true, summitBus: "yes" })).toEqual(["summitPointId:transport_point_required"]);
    expect(issues(s, { ...base, wantSummit: true, summitBus: "no" })).toEqual([]);
  });

  it("only takes grades 10–12 and the five certificate types", () => {
    const s = bookingSchemaFor(open);
    expect(issues(s, { ...base, wantSummit: true, summitBus: "no", schoolYear: "grade_9" })).toContain("schoolYear:grade_not_allowed");
    expect(issues(s, { ...base, wantSummit: true, summitBus: "no", certificateType: "french" })).toContain("certificateType:required");
  });

  it("asks for a reason when sending a payment back, and the account check when approving", () => {
    const id = "0b9f3d1c-6a3e-4b4e-9b8e-2f3c4d5e6f70";
    const ok = (v: object) => orderReviewSchema.safeParse({ orderId: id, ...v }).success;
    expect(ok({ action: "reject" })).toBe(false);
    expect(ok({ action: "reject", reason: "duplicate" })).toBe(false);
    expect(ok({ action: "reject", reason: "not_found" })).toBe(true);
    expect(ok({ action: "reject", reason: "other" })).toBe(false);
    expect(ok({ action: "reject", reason: "other", note: "Amount is 250, not 300" })).toBe(true);
    expect(ok({ action: "reject", reason: "amount_short" })).toBe(false);
    expect(ok({ action: "reject", reason: "amount_short", checkAmount: "200" })).toBe(true);
    expect(ok({ action: "approve" })).toBe(false);
    expect(ok({ action: "approve", checkAmount: "300", checkTail: "ab12" })).toBe(true);
    expect(ok({ action: "approve", checkAmount: "٣٠٠", checkTail: "AB1" })).toBe(false);
    const parsed = orderReviewSchema.parse({ orderId: id, action: "approve", checkAmount: "٣٠٠", checkTail: " ab ١٢" });
    expect(parsed).toMatchObject({ checkAmount: 300, checkTail: "AB12" });
    expect(ok({ action: "cancel", reason: "duplicate" })).toBe(true);
  });

  it("normalises the student's transfer details (Arabic digits, spaces, case)", () => {
    const r = paymentProofSchema.safeParse({ reference: " ab-12 ٣٤ 56cd ", amount: "٣٠٠", payerName: "  أحمد علي ", payerAccount: "" });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ reference: "AB123456CD", amount: 300, payerName: "أحمد علي", payerAccount: null });
    const bad = paymentProofSchema.safeParse({ reference: "12", amount: "abc", payerName: "x" });
    expect(bad.success).toBe(false);
    const codes = Object.fromEntries(bad.error!.issues.map((i) => [String(i.path[0]), i.message]));
    expect(codes).toEqual({ reference: "invalid_reference", amount: "invalid_amount", payerName: "payer_required" });
    expect(paymentProofSchema.safeParse({ reference: "", amount: "300", payerName: "Mona" }).error!.issues[0].message).toBe("reference_required");
  });

  it("lets the scanner name the day and nothing else", () => {
    expect(scanRequestSchema.safeParse({ qr: "x", day: "workshop" }).success).toBe(true);
    expect(scanRequestSchema.safeParse({ reference: "BSL-7KQ4-M2XD" }).success).toBe(true);
    expect(scanRequestSchema.safeParse({ qr: "x", day: "party" }).success).toBe(false);
    expect(scanRequestSchema.safeParse({ qr: "x", eventId: "abc" }).success).toBe(false);
    expect(studentFilterSchema.parse({ day: "nope" }).day).toBeUndefined();
  });
});

describe("emails", () => {
  it("lists both days on one ticket email", () => {
    const m = renderTicketEmail({
      locale: "en",
      kind: "registration_confirmation",
      name: "Mona",
      reference: "BSL-7KQ4-M2XD",
      eventTitle: "Bousla",
      dateText: "Sat 30 Jan",
      venueText: "UH",
      dashboardUrl: "https://bousla.example/sign-in",
      days: [
        { title: "Workshop day", dateText: "Sat 30 Jan", venueText: "University of Hertfordshire", detail: "Engineering", transportText: "Maadi" },
        { title: "Bousla Summit", dateText: "Fri 5 Feb", venueText: "Seven Pillars", transportText: "Own transport" },
      ],
    });
    expect(m.subject).toBe("Your Bousla ticket — BSL-7KQ4-M2XD");
    expect(m.subject).not.toMatch(/free/i);
    for (const s of ["Workshop day", "Bousla Summit", "Engineering", "Maadi", "One QR code for every day"]) expect(m.html).toContain(s);
    expect(m.text).toContain("Faculty: Engineering");
  });

  it("asks for payment, and for a new receipt with the organisers' note", () => {
    const base = {
      locale: "en" as const,
      name: "Mona",
      amountText: "EGP 300",
      orderText: "Workshop day + with bus",
      holdText: "14 Dec, 10:00",
      instapay: "bousla@instapay",
      dashboardUrl: "https://bousla.example/sign-in?next=%2Fdashboard",
    };
    const pending = renderPaymentEmail({ ...base, kind: "payment_pending" });
    expect(pending.subject).toContain("EGP 300");
    expect(pending.html).toContain("bousla@instapay");
    expect(pending.html).toContain("14 Dec, 10:00");
    expect(pending.html).not.toContain("ipn.eg");
    const withLink = renderPaymentEmail({ ...base, kind: "payment_pending", payLink: "https://ipn.eg/S/bousla.tajan/instapay/65XG5c" });
    expect(withLink.html).toContain('href="https://ipn.eg/S/bousla.tajan/instapay/65XG5c"');
    expect(withLink.html).toContain("Pay EGP 300 with InstaPay");
    expect(withLink.text).toContain("Pay EGP 300 with InstaPay: https://ipn.eg/S/bousla.tajan/instapay/65XG5c");
    expect(renderPaymentEmail({ ...base, kind: "payment_pending", payLink: "javascript:alert(1)" }).html).not.toContain("javascript:");
    const short = renderPaymentEmail({
      ...base,
      kind: "payment_rejected",
      reason: "amount_short",
      receivedText: "EGP 200",
      remainingText: "EGP 100",
      payLink: "https://ipn.eg/S/bousla.tajan/instapay/65XG5c",
    });
    expect(short.html).toContain("We received EGP 200 of EGP 300");
    expect(short.html).toContain("Pay EGP 100 with InstaPay");
    const notFound = renderPaymentEmail({ ...base, kind: "payment_rejected", reason: "not_found", reference: "AB12CD34" });
    expect(notFound.text).toContain("reference AB12CD34");
    const rejected = renderPaymentEmail({ ...base, kind: "payment_rejected", note: "<b>Wrong amount</b>" });
    expect(rejected.html).toContain("&lt;b&gt;Wrong amount&lt;/b&gt;");
    expect(rejected.text).toContain("From the organisers: <b>Wrong amount</b>");
    const ar = renderPaymentEmail({ ...base, locale: "ar", kind: "payment_pending" });
    expect(ar.html).toContain('dir="rtl"');
    expect(ar.subject).toContain("بوصلة");
  });
});
