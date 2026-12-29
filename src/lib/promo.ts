import { z } from "zod";

/*
 * School promo codes: shared by the booking form (preview of the discount)
 * and the admin screen. The database (book_tickets) is the source of truth.
 */

export type DiscountKind = "percent" | "amount";
export type PromoKind = "discount" | "staff";

export interface PromoDiscount {
  code: string;
  kind: DiscountKind;
  value: number;
}

/** Same shape the database accepts: A–Z, 0–9 and dashes, 4–40 characters. */
export const PROMO_CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{2,38}[A-Z0-9]$/;

/** Upper-case without spaces: "nile 2027" → "NILE2027" (mirrors private.normalize_promo_code). */
export function normalizePromoCode(input: string | null | undefined): string {
  return (input ?? "").replace(/\s+/g, "").toUpperCase();
}

/** Where staff register; with a code it is filled in for them. */
export function staffRegisterHref(code?: string): string {
  const c = normalizePromoCode(code);
  // Not "code": the proxy sends any ?code= to the sign-in callback.
  return `/register?as=staff${c ? `&promo=${encodeURIComponent(c)}` : ""}`;
}

/** What a discount takes off an amount, never more than the amount (mirrors private.promo_discount). */
export function promoDiscount(kind: DiscountKind, value: number, amount: number): number {
  const base = Math.max(amount, 0);
  const off = kind === "percent" ? Math.round((base * Math.min(Math.max(value, 0), 100)) / 100) : Math.max(value, 0);
  return Math.min(base, off);
}

// No 0/O, 1/I/L: codes are read off paper and typed on phones.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** One random code like "NILE-7KQ4-XM9P" (8 random characters ≈ 40 bits). */
export function generatePromoCode(prefix = ""): string {
  const bytes = new Uint32Array(8);
  globalThis.crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]);
  const body = `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
  const p = normalizePromoCode(prefix).replace(/[^A-Z0-9]/g, "").slice(0, 20);
  return p ? `${p}-${body}` : body;
}

/** `count` distinct codes. */
export function generatePromoCodes(count: number, prefix = ""): string[] {
  const out = new Set<string>();
  while (out.size < count) out.add(generatePromoCode(prefix));
  return [...out];
}

export const MAX_CODES_PER_LIST = 1000;

/** What the student types in the booking form ("" = no code). */
export const promoCodeInputSchema = z
  .string()
  .max(60, "promo_invalid")
  .nullish()
  .transform((v) => normalizePromoCode(v))
  .refine((v) => v === "" || PROMO_CODE_PATTERN.test(v), "promo_invalid")
  .transform((v) => (v ? v : null));

const intField = (min: number, max: number) =>
  z.coerce.number("invalid_number").int("invalid_number").min(min, "invalid_number").max(max, "invalid_number");

/** A list of codes, as the admin form sends it. */
export const promoBatchSchema = z
  .object({
    name: z.string().trim().min(2, "too_short").max(120, "too_long"),
    discount_kind: z.enum(["percent", "amount"], "required"),
    discount_value: intField(1, 100000),
    uses_per_code: intField(1, 10000),
    /** Cairo local date-time from <input type="datetime-local">, or "". */
    expires_at: z.string().trim().max(40).optional().default(""),
    is_active: z.boolean().default(true),
    /** "discount": students and schools. "staff": free workshop, only the bus is paid. */
    kind: z.enum(["discount", "staff"]).default("discount"),
    /** Staff codes only: what the bus costs with this code. */
    bus_price_egp: z.union([z.string(), z.number()]).nullish().transform((v) => String(v ?? "").trim()),
  })
  .refine((v) => v.discount_kind !== "percent" || v.discount_value <= 100, {
    path: ["discount_value"],
    message: "percent_max",
  })
  .refine((v) => v.kind !== "staff" || (/^[0-9]{1,6}$/.test(v.bus_price_egp) && Number(v.bus_price_egp) <= 100000), {
    path: ["bus_price_egp"],
    message: "invalid_number",
  })
  .transform((v) => ({ ...v, bus_price_egp: v.kind === "staff" ? Number(v.bus_price_egp) : null }));
export type PromoBatchInput = z.output<typeof promoBatchSchema>;

/** How the new list gets its codes. */
export const promoCodesSourceSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("generate"),
    count: intField(1, MAX_CODES_PER_LIST),
    prefix: z
      .string()
      .trim()
      .max(20, "too_long")
      .optional()
      .default("")
      .refine((v) => /^[A-Za-z0-9]*$/.test(v), "promo_prefix"),
  }),
  z.object({
    mode: z.literal("custom"),
    /** One code per line (or separated by commas / spaces). */
    codes: z
      .string()
      .max(60000, "too_long")
      .transform((v) => [...new Set(v.split(/[\s,;]+/).map(normalizePromoCode).filter(Boolean))])
      .refine((v) => v.length > 0, "required")
      .refine((v) => v.length <= MAX_CODES_PER_LIST, "promo_too_many")
      .refine((v) => v.every((c) => PROMO_CODE_PATTERN.test(c)), "promo_code_format"),
  }),
]);
export type PromoCodesSource = z.output<typeof promoCodesSourceSchema>;

export function describeDiscount(kind: DiscountKind, value: number, fmtEgp: (n: number) => string, freeLabel: string): string {
  if (kind === "percent") return value >= 100 ? freeLabel : `${value}%`;
  return fmtEgp(value);
}
