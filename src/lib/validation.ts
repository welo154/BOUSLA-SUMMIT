import { z } from "zod";
import { GOVERNORATE_CODES, SCHOOL_YEARS, TICKET_STATUSES } from "./constants";

/**
 * Shared schemas. Used client-side for friendly inline validation and
 * server-side as the source of truth. Error messages are i18n keys.
 */
const trimmed = (min: number, max: number) =>
  z
    .string()
    .transform((s) => s.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(min, "too_short").max(max, "too_long"));

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "too_long")
  .pipe(z.email("invalid_email"));

export const signInSchema = z.object({
  email: emailSchema,
  next: z.string().max(200).optional(),
});

export const otpSchema = z.object({
  email: emailSchema,
  code: z
    .string()
    .trim()
    .regex(/^[0-9]{6,8}$/, "invalid_code"),
  next: z.string().max(200).optional(),
});

/** Egyptian/international phone: digits with optional leading +, 8–15 digits. */
export const phoneSchema = z
  .string()
  .transform((s) => s.replace(/[\s()-]/g, ""))
  .pipe(z.union([z.literal(""), z.string().regex(/^\+?[0-9]{8,15}$/, "invalid_phone")]))
  .optional()
  .transform((v) => (v ? v : null));

export const profileFieldsSchema = z.object({
  fullName: trimmed(2, 120),
  schoolName: trimmed(2, 160),
  schoolYear: z.enum(SCHOOL_YEARS, "required"),
  governorate: z.enum(GOVERNORATE_CODES, "required"),
  phone: phoneSchema,
  marketingOptIn: z.boolean().default(false),
});

export const registrationSchema = profileFieldsSchema.extend({
  privacyAck: z.literal(true, "privacy_required"),
});

export type RegistrationInput = z.input<typeof registrationSchema>;
export type RegistrationData = z.output<typeof registrationSchema>;

export const profileUpdateSchema = profileFieldsSchema;
export type ProfileUpdateData = z.output<typeof profileUpdateSchema>;

/** Scanner → server. Exactly one of qr (raw decoded text) or reference. */
export const scanRequestSchema = z.union([
  z.object({ qr: z.string().min(1).max(200) }).strict(),
  z.object({ reference: z.string().min(4).max(20) }).strict(),
]);
export type ScanRequest = z.infer<typeof scanRequestSchema>;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, "too_long")
    .optional()
    .transform((v) => (v ? v : null));

const isoOrNull = z
  .string()
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || !Number.isNaN(Date.parse(v)), "invalid_date");

export const eventSettingsSchema = z
  .object({
    title_en: trimmed(1, 120),
    title_ar: trimmed(1, 120),
    description_en: optionalText(2000),
    description_ar: optionalText(2000),
    starts_at: isoOrNull,
    ends_at: isoOrNull,
    time_confirmed: z.boolean(),
    venue_name_en: optionalText(160),
    venue_name_ar: optionalText(160),
    venue_address_en: optionalText(300),
    venue_address_ar: optionalText(300),
    map_url: optionalText(600).refine((v) => v === null || /^https:\/\/[^\s]+$/.test(v), "invalid_url"),
    capacity: z.coerce.number().int("invalid_number").min(0, "invalid_number").max(100000, "invalid_number"),
    registration_open: z.boolean(),
    registration_opens_at: isoOrNull,
    registration_closes_at: isoOrNull,
    checkin_opens_at: isoOrNull,
    checkin_closes_at: isoOrNull,
    contact_email: optionalText(254).refine((v) => v === null || z.email().safeParse(v).success, "invalid_email"),
    contact_phone: optionalText(20).refine((v) => v === null || /^\+?[0-9 ]{6,20}$/.test(v), "invalid_phone"),
  })
  .superRefine((v, ctx) => {
    const after = (a: string | null, b: string | null) => !a || !b || Date.parse(b) > Date.parse(a);
    if (!after(v.starts_at, v.ends_at)) ctx.addIssue({ code: "custom", path: ["ends_at"], message: "end_before_start" });
    if (!after(v.registration_opens_at, v.registration_closes_at))
      ctx.addIssue({ code: "custom", path: ["registration_closes_at"], message: "end_before_start" });
    if (!after(v.checkin_opens_at, v.checkin_closes_at))
      ctx.addIssue({ code: "custom", path: ["checkin_closes_at"], message: "end_before_start" });
  });
export type EventSettings = z.output<typeof eventSettingsSchema>;

export const studentFilterSchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  status: z.enum(TICKET_STATUSES).optional().catch(undefined),
  year: z.enum(SCHOOL_YEARS).optional().catch(undefined),
  gov: z.enum(GOVERNORATE_CODES).optional().catch(undefined),
  checkin: z.enum(["yes", "no"]).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10000).catch(1).default(1),
});
export type StudentFilters = z.output<typeof studentFilterSchema>;

export const ticketActionSchema = z.object({
  ticketId: z.uuid(),
  action: z.enum(["revoke", "cancel", "reactivate"]),
  reason: z.string().trim().max(300).optional(),
});

export const roleChangeSchema = z.object({
  email: emailSchema,
  role: z.enum(["staff", "admin"]),
  grant: z.boolean(),
});
