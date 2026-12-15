import { z } from "zod";
import {
  BOOKING_SCHOOL_YEARS,
  CERTIFICATE_TYPES,
  DAYS,
  GOVERNORATE_CODES,
  ORDER_STATUSES,
  PAYMENT_REASONS,
  SCHOOL_YEARS,
  TICKET_STATUSES,
} from "./constants";

/**
 * Shared schemas. Used client-side for friendly inline validation and
 * server-side as the source of truth. Error messages are i18n keys.
 */
const trimmed = (min: number, max: number) =>
  z
    .string()
    .transform((s) => s.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(min, "too_short").max(max, "too_long"));

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, "too_long")
    .nullish()
    .transform((v) => (v ? v : null));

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
  // nullish: the client form submits already-parsed values (empty → null), and
  // the server action parses them again, so null must stay valid.
  .nullish()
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
  .nullish()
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
  .nullish()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(v), "invalid_time");

/* ---------------------------------------------------------------------------
 * Booking (workshop day and/or summit, paid via InstaPay)
 * ------------------------------------------------------------------------- */
const yesNo = z.enum(["yes", "no"], "transport_required");
const optionalUuid = (message: string) =>
  z
    .union([z.literal(""), z.uuid(message)], message)
    .nullish()
    .transform((v) => (v ? v : null));

export interface BookingOptions {
  /** Days that can be booked right now (open, not sold out, not already held). */
  summitOpen: boolean;
  workshopOpen: boolean;
  /** Days that ask the bus question (have active pickup points). */
  summitTransport: boolean;
  workshopTransport: boolean;
  /** The workshop asks for a faculty. */
  faculties: boolean;
}

export function bookingSchemaFor(o: BookingOptions) {
  const about = profileFieldsSchema.extend({
    schoolYear: z.enum(BOOKING_SCHOOL_YEARS, "grade_not_allowed"),
    certificateType: z.enum(CERTIFICATE_TYPES, "required"),
    privacyAck: z.literal(true, "privacy_required"),
  });
  // Parsed separately so the day / bus / faculty checks run (and show) even
  // while "about you" still has errors: one submit shows every problem.
  const choices = z
    .object({
      wantSummit: z.boolean().default(false),
      wantWorkshop: z.boolean().default(false),
      summitBus: yesNo.optional().catch(undefined),
      summitPointId: optionalUuid("transport_point_required"),
      workshopBus: yesNo.optional().catch(undefined),
      workshopPointId: optionalUuid("transport_point_required"),
      facultyId: optionalUuid("faculty_required"),
    })
    .superRefine((v, ctx) => {
      const want = { summit: v.wantSummit && o.summitOpen, workshop: v.wantWorkshop && o.workshopOpen };
      if (!want.summit && !want.workshop) ctx.addIssue({ code: "custom", path: ["wantWorkshop"], message: "day_required" });
      if (want.summit && o.summitTransport) {
        if (!v.summitBus) ctx.addIssue({ code: "custom", path: ["summitBus"], message: "transport_required" });
        else if (v.summitBus === "yes" && !v.summitPointId)
          ctx.addIssue({ code: "custom", path: ["summitPointId"], message: "transport_point_required" });
      }
      if (want.workshop && o.workshopTransport) {
        if (!v.workshopBus) ctx.addIssue({ code: "custom", path: ["workshopBus"], message: "transport_required" });
        else if (v.workshopBus === "yes" && !v.workshopPointId)
          ctx.addIssue({ code: "custom", path: ["workshopPointId"], message: "transport_point_required" });
      }
      if (want.workshop && o.faculties && !v.facultyId)
        ctx.addIssue({ code: "custom", path: ["facultyId"], message: "faculty_required" });
    });
  return z.intersection(about, choices);
}

export type BookingInput = z.input<ReturnType<typeof bookingSchemaFor>>;
export type BookingData = z.output<ReturnType<typeof bookingSchemaFor>>;

/** Maps a validated booking to what the database receives for one day. */
export function dayChoice(data: BookingData, day: "summit" | "workshop", transportOffered: boolean) {
  const bus = day === "summit" ? data.summitBus : data.workshopBus;
  const point = day === "summit" ? data.summitPointId : data.workshopPointId;
  if (!transportOffered || !bus) return { bus: null as boolean | null, pointId: null as string | null };
  return { bus: bus === "yes", pointId: bus === "yes" ? point : null };
}

/** Arabic-Indic and Persian digits typed on Arabic keyboards, as ASCII digits. */
export function asciiDigits(v: string): string {
  return v.replace(/[٠-٩۰-۹]/g, (d) => String((d.charCodeAt(0) & 0xf) % 10));
}

/** InstaPay reference number: letters and digits, spaces and dashes ignored, upper-cased. */
export const instapayReferenceSchema = z
  .string("reference_required")
  .transform((v) => asciiDigits(v).replace(/[\s-]/g, "").toUpperCase())
  .pipe(z.string().min(1, "reference_required").regex(/^[A-Z0-9]{6,30}$/, "invalid_reference"));

/** Transfer details the student types next to the screenshot. */
export const paymentProofSchema = z.object({
  reference: instapayReferenceSchema,
  amount: z
    .string("invalid_amount")
    .transform((v) => asciiDigits(v).replace(/[\s,٬]/g, ""))
    .pipe(z.string().regex(/^[0-9]{1,6}$/, "invalid_amount"))
    .transform(Number)
    .pipe(z.number().int().min(1, "invalid_amount").max(100000, "invalid_amount")),
  payerName: z.string("payer_required").trim().min(2, "payer_required").max(120, "too_long"),
  payerAccount: z
    .string()
    .trim()
    .max(120, "too_long")
    .nullish()
    .transform((v) => (v ? asciiDigits(v) : null)),
});
export type PaymentProof = z.output<typeof paymentProofSchema>;

const checkAmount = z.coerce.number("invalid_amount").int("invalid_amount").min(0, "invalid_amount").max(100000, "invalid_amount");

export const orderReviewSchema = z
  .object({
    orderId: z.uuid(),
    action: z.enum(["approve", "reject", "cancel"]),
    reason: z.enum(PAYMENT_REASONS).optional(),
    note: z.string().trim().max(300, "too_long").optional(),
    /** Amount the reviewer saw in the account (approve), or what arrived ("amount_short"). */
    checkAmount: z.preprocess((v) => (v === "" || v === null ? undefined : typeof v === "string" ? asciiDigits(v) : v), checkAmount.optional()),
    /** Last 4 characters of the reference as shown in the account (approve). */
    checkTail: z
      .string()
      .transform((v) => asciiDigits(v).replace(/\s/g, "").toUpperCase())
      .optional(),
  })
  .superRefine((v, ctx) => {
    if (v.action === "approve") {
      if (v.checkAmount === undefined) ctx.addIssue({ code: "custom", path: ["checkAmount"], message: "check_amount_required" });
      if (v.checkTail && !/^[A-Z0-9]{4}$/.test(v.checkTail)) ctx.addIssue({ code: "custom", path: ["checkTail"], message: "check_tail_invalid" });
    }
    if (v.action === "reject") {
      if (!v.reason || v.reason === "duplicate") ctx.addIssue({ code: "custom", path: ["reason"], message: "reason_required" });
      else if (v.reason === "other" && !v.note) ctx.addIssue({ code: "custom", path: ["note"], message: "note_required" });
      else if (v.reason === "amount_short" && v.checkAmount === undefined)
        ctx.addIssue({ code: "custom", path: ["checkAmount"], message: "check_amount_required" });
    }
  });

export const orderFilterSchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  status: z.enum(ORDER_STATUSES).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10000).catch(1).default(1),
});
export type OrderFilters = z.output<typeof orderFilterSchema>;

const price = z.coerce.number().int("invalid_number").min(0, "invalid_number").max(100000, "invalid_number");
export const packagePricesSchema = z.record(z.string().regex(/^[a-z_]{3,40}$/), price);

export const paymentSettingsSchema = z.object({
  instapay_address: optionalText(120),
  account_name: optionalText(120),
  phone: optionalText(20).refine((v) => v === null || /^\+?[0-9 ]{6,20}$/.test(v), "invalid_phone"),
  notes_en: optionalText(500),
  notes_ar: optionalText(500),
  hold_hours: z.coerce.number().int("invalid_number").min(1, "invalid_number").max(336, "invalid_number"),
  /** InstaPay "pay me" link, e.g. https://ipn.eg/S/name/instapay/abc123. */
  payment_link: optionalText(300).refine((v) => v === null || /^https:\/\/[^\s]+$/.test(v), "invalid_url"),
});
export type PaymentSettingsInput = z.output<typeof paymentSettingsSchema>;

export const facultySchema = z.object({
  id: z.uuid().optional(),
  name_en: trimmed(2, 120),
  name_ar: trimmed(2, 120),
  description_en: optionalText(400),
  description_ar: optionalText(400),
  specialisations_en: optionalText(1000),
  specialisations_ar: optionalText(1000),
  capacity: z
    .union([z.literal(""), z.coerce.number().int("invalid_number").min(0, "invalid_number").max(100000, "invalid_number")])
    .optional()
    .transform((v) => (v === "" || v === undefined ? null : v)),
  sort_order: z.coerce.number().int("invalid_number").min(0, "invalid_number").max(10000, "invalid_number"),
  is_active: z.boolean(),
});
export type FacultyInput = z.output<typeof facultySchema>;

export const profileUpdateSchema = profileFieldsSchema.extend({
  certificateType: z
    .union([z.literal(""), z.enum(CERTIFICATE_TYPES)])
    .nullish()
    .transform((v) => (v ? v : null)),
});
export type ProfileUpdateData = z.output<typeof profileUpdateSchema>;

/**
 * Scanner → server. Exactly one of qr (raw decoded text) or reference.
 * `day` picks which day's event the scan is for (defaults to the summit).
 */
const scanDay = z.enum(DAYS).optional();
export const scanRequestSchema = z.union([
  z.object({ qr: z.string().min(1).max(200), day: scanDay }).strict(),
  z.object({ reference: z.string().min(4).max(20), day: scanDay }).strict(),
]);
export type ScanRequest = z.infer<typeof scanRequestSchema>;

const isoOrNull = z
  .string()
  .nullish()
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
  day: z.enum(DAYS).optional().catch(undefined),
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

/* ---------------------------------------------------------------------------
 * Live bus tracking
 * ------------------------------------------------------------------------- */

/** Admin: create/edit a bus and its ordered route (checkpoint ids). */
export const busSchema = z.object({
  id: z.uuid().optional(),
  name: trimmed(1, 60),
  plate: optionalText(30),
  sort_order: z.coerce.number().int("invalid_number").min(0, "invalid_number").max(10000, "invalid_number"),
  moderator_email: z.union([z.literal(""), emailSchema]).nullish().transform((v) => (v ? v : null)),
  stops: z.array(z.uuid()).max(50).refine((ids) => new Set(ids).size === ids.length, "invalid"),
});
export type BusInput = z.output<typeof busSchema>;

const latSchema = z.number().finite().min(-90).max(90);
const lngSchema = z.number().finite().min(-180).max(180);

/** Moderator phone: one location update. */
export const busPingSchema = z.object({
  busId: z.uuid(),
  lat: latSchema,
  lng: lngSchema,
  accuracy: z.number().finite().min(0).max(100_000).nullable().catch(null),
  heading: z.number().finite().min(0).max(360).nullable().catch(null),
  speed: z.number().finite().min(0).max(100).nullable().catch(null),
  battery: z.number().int().min(0).max(100).nullable().catch(null),
});

/** Moderator phone: checkpoint reached (or undo). */
export const busStopSchema = z.object({
  busId: z.uuid(),
  pointId: z.uuid(),
  reached: z.boolean(),
  lat: latSchema.nullable().optional(),
  lng: lngSchema.nullable().optional(),
});

export const busFinishSchema = z.object({ busId: z.uuid(), finished: z.boolean() });

/** Admin: map position of a checkpoint (both null clears it). */
export const pointLocationSchema = z
  .object({ pointId: z.uuid(), lat: latSchema.nullable(), lng: lngSchema.nullable() })
  .refine((v) => (v.lat === null) === (v.lng === null), "invalid");
