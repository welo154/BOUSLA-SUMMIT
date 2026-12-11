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

export const passwordSignInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "required").max(200, "too_long"),
  next: z.string().max(200).optional(),
});

/** Staff/admin password. Supabase caps bcrypt input at 72 bytes. */
export const newPasswordSchema = z
  .object({
    password: z.string().min(10, "password_too_short").max(72, "too_long"),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "password_mismatch" });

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

/* ---------------------------------------------------------------------------
 * Transportation
 * ------------------------------------------------------------------------- */
const needsTransportSchema = z.enum(["yes", "no"], "transport_required");
const transportPointIdSchema = z
  .union([z.literal(""), z.uuid("transport_point_required")], "transport_point_required")
  .optional()
  .transform((v) => (v ? v : null));

/**
 * "Yes" needs a pickup point. Runs even while other fields are still invalid
 * (`when`), so the student sees every missing answer on the first submit.
 */
const hasPointIfYes = (v: { needsTransport?: unknown; transportPointId?: unknown }) =>
  !(v.needsTransport === "yes" && !v.transportPointId);
const pointIfYesParams = () => ({
  path: ["transportPointId"],
  message: "transport_point_required",
  when: (payload: { value: unknown }) => typeof payload.value === "object" && payload.value !== null,
});

/** Maps the form answer to the database shape (null = not asked). */
export function toTransportChoice(v: { needsTransport?: "yes" | "no"; transportPointId: string | null }) {
  if (!v.needsTransport) return { needsTransport: null, transportPointId: null };
  const needs = v.needsTransport === "yes";
  return { needsTransport: needs, transportPointId: needs ? v.transportPointId : null };
}

/**
 * Registration form schema. The transport question is required only when the
 * event currently offers at least one pickup point.
 */
export function registrationSchemaFor(transportOffered: boolean) {
  return profileFieldsSchema
    .extend({
      privacyAck: z.literal(true, "privacy_required"),
      needsTransport: transportOffered ? needsTransportSchema : needsTransportSchema.optional().catch(undefined),
      transportPointId: transportPointIdSchema,
    })
    .refine(hasPointIfYes, pointIfYesParams());
}

export const registrationSchema = registrationSchemaFor(false);

export type RegistrationInput = z.input<ReturnType<typeof registrationSchemaFor>>;
export type RegistrationData = z.output<ReturnType<typeof registrationSchemaFor>>;

/** Student (or admin) changing the transport answer after registering. */
export const transportChoiceSchema = z
  .object({ needsTransport: needsTransportSchema, transportPointId: transportPointIdSchema })
  .refine(hasPointIfYes, pointIfYesParams());

export const adminTransportChoiceSchema = z
  .object({ registrationId: z.uuid(), needsTransport: needsTransportSchema, transportPointId: transportPointIdSchema })
  .refine(hasPointIfYes, pointIfYesParams());

/** HH:MM (24h, Cairo wall clock) or empty. */
const pickupTimeSchema = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(v), "invalid_time");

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

export const transportPointSchema = z.object({
  id: z.uuid().optional(),
  name_en: trimmed(2, 120),
  name_ar: trimmed(2, 120),
  details_en: optionalText(300),
  details_ar: optionalText(300),
  pickup_time: pickupTimeSchema,
  sort_order: z.coerce.number().int("invalid_number").min(0, "invalid_number").max(10000, "invalid_number"),
  is_active: z.boolean(),
});
export type TransportPointInput = z.output<typeof transportPointSchema>;

/** Admin list filter: yes / no / unanswered, or one pickup point's id. */
export const TRANSPORT_FILTERS = ["yes", "no", "none"] as const;

export const studentFilterSchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  status: z.enum(TICKET_STATUSES).optional().catch(undefined),
  year: z.enum(SCHOOL_YEARS).optional().catch(undefined),
  gov: z.enum(GOVERNORATE_CODES).optional().catch(undefined),
  checkin: z.enum(["yes", "no"]).optional().catch(undefined),
  transport: z.union([z.enum(TRANSPORT_FILTERS), z.uuid()]).optional().catch(undefined),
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
