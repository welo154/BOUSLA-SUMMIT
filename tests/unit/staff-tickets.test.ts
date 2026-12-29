import { describe, expect, it } from "vitest";
import { bookFailure } from "@/lib/booking-outcome";
import { promoBatchSchema, staffRegisterHref } from "@/lib/promo";
import { staffBookingSchemaFor } from "@/lib/validation";

const point = "3f0e8f0e-3b0f-4a53-9f43-2a4a5a0e7b11";
const base = { promoCode: "bousla staff", fullName: "Omar Hassan", phone: "", workshopBus: "no", workshopPointId: "", facultyId: "", privacyAck: true };
const issues = (offered: boolean, v: object) => {
  const r = staffBookingSchemaFor(offered).safeParse({ ...base, ...v });
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}:${i.message}`);
};

describe("staff registration form", () => {
  it("needs the code, a name, the bus answer and the privacy tick", () => {
    expect(staffBookingSchemaFor(true).parse(base).promoCode).toBe("BOUSLASTAFF");
    expect(issues(true, { promoCode: "" })).toEqual(["promoCode:required"]);
    expect(issues(true, { fullName: "" })[0]).toMatch(/^fullName:/);
    expect(issues(true, { privacyAck: false })).toEqual(["privacyAck:privacy_required"]);
  });

  it("asks for a meeting point only with the bus", () => {
    expect(issues(true, { workshopBus: "" })).toEqual(["workshopBus:transport_required"]);
    expect(issues(true, { workshopBus: "yes" })).toEqual(["workshopPointId:transport_point_required"]);
    expect(issues(true, { workshopBus: "yes", workshopPointId: point })).toEqual([]);
    expect(issues(false, { workshopBus: "" })).toEqual([]);
  });
});

describe("staff promo codes", () => {
  const batch = { name: "BOUSLA-STAFF", kind: "staff", discount_kind: "percent", discount_value: "100", uses_per_code: "50" };

  it("need a whole bus price (0 is free, empty is a mistake); school codes never carry one", () => {
    expect(promoBatchSchema.parse({ ...batch, bus_price_egp: " 50 " }).bus_price_egp).toBe(50);
    expect(promoBatchSchema.parse({ ...batch, bus_price_egp: "0" }).bus_price_egp).toBe(0);
    for (const bad of ["", "-5", "49.5", "abc", "100001", undefined]) {
      expect(promoBatchSchema.safeParse({ ...batch, bus_price_egp: bad }).success).toBe(false);
    }
    expect(promoBatchSchema.parse({ ...batch, kind: "discount", bus_price_egp: "50" }).bus_price_egp).toBeNull();
    expect(promoBatchSchema.parse({ ...batch, kind: undefined }).kind).toBe("discount");
  });

  it("the shared link carries the code, and a staff code in the student form is explained", () => {
    expect(staffRegisterHref("bousla-staff")).toBe("/register?as=staff&promo=BOUSLA-STAFF");
    expect(staffRegisterHref()).toBe("/register?as=staff");
    expect(bookFailure({ outcome: "promo_staff_code" })).toEqual({ ok: false, formError: "promo", fieldErrors: { promoCode: "promo_staff_code" } });
  });
});
