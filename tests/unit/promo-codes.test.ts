import { describe, expect, it } from "vitest";
import {
  generatePromoCode,
  generatePromoCodes,
  normalizePromoCode,
  promoBatchSchema,
  promoCodeInputSchema,
  promoCodesSourceSchema,
  promoDiscount,
  PROMO_CODE_PATTERN,
} from "@/lib/promo";
import { bookingSchemaFor } from "@/lib/validation";

describe("promo discount", () => {
  it("mirrors the database: percent rounds, fixed amounts cap at the price", () => {
    expect(promoDiscount("percent", 100, 300)).toBe(300);
    expect(promoDiscount("percent", 50, 250)).toBe(125);
    expect(promoDiscount("percent", 33, 100)).toBe(33);
    expect(promoDiscount("amount", 50, 100)).toBe(50);
    expect(promoDiscount("amount", 1000, 100)).toBe(100);
    expect(promoDiscount("amount", 50, 0)).toBe(0);
  });
});

describe("promo codes", () => {
  it("normalizes what students type", () => {
    expect(normalizePromoCode(" nile-7kq4 xm9p ")).toBe("NILE-7KQ4XM9P");
    expect(promoCodeInputSchema.parse("")).toBeNull();
    expect(promoCodeInputSchema.parse(undefined)).toBeNull();
    expect(promoCodeInputSchema.parse("nile-2027")).toBe("NILE-2027");
    expect(promoCodeInputSchema.safeParse("bad code!").success).toBe(false);
  });

  it("generates readable unique codes with an optional prefix", () => {
    const one = generatePromoCode("Nile");
    expect(one).toMatch(/^NILE-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(PROMO_CODE_PATTERN.test(one)).toBe(true);
    const many = generatePromoCodes(300);
    expect(new Set(many).size).toBe(300);
    expect(many.every((c) => PROMO_CODE_PATTERN.test(c))).toBe(true);
  });

  it("validates a new list", () => {
    const base = { name: "Nile School", discount_kind: "percent", discount_value: "100", uses_per_code: "1" };
    expect(promoBatchSchema.safeParse(base).success).toBe(true);
    expect(promoBatchSchema.safeParse({ ...base, discount_value: "120" }).success).toBe(false);
    expect(promoBatchSchema.safeParse({ ...base, discount_kind: "amount", discount_value: "120" }).success).toBe(true);
    expect(promoBatchSchema.safeParse({ ...base, uses_per_code: "0" }).success).toBe(false);
    expect(promoCodesSourceSchema.parse({ mode: "custom", codes: "abcd-1\nABCD-1, efgh2" })).toEqual({
      mode: "custom",
      codes: ["ABCD-1", "EFGH2"],
    });
    expect(promoCodesSourceSchema.safeParse({ mode: "custom", codes: "ok12\n!!" }).success).toBe(false);
    expect(promoCodesSourceSchema.safeParse({ mode: "generate", count: "1001" }).success).toBe(false);
    expect(promoCodesSourceSchema.safeParse({ mode: "generate", count: "20", prefix: "ni-le" }).success).toBe(false);
  });

  it("the booking form carries the code (optional)", () => {
    const schema = bookingSchemaFor({ summitOpen: true, workshopOpen: false, summitTransport: false, workshopTransport: false, faculties: false });
    const input = {
      fullName: "Test Student",
      schoolName: "Nile School",
      schoolYear: "grade_11",
      certificateType: "igcse",
      governorate: "cairo",
      phone: "",
      privacyAck: true,
      wantSummit: true,
    };
    expect(schema.parse({ ...input, promoCode: " nile-2027 " }).promoCode).toBe("NILE-2027");
    expect(schema.parse(input).promoCode).toBeNull();
    const bad = schema.safeParse({ ...input, promoCode: "??" });
    expect(bad.success).toBe(false);
  });
});
