import { z } from "zod";
import {
  ATTENDEE_TYPES,
  BOOKING_SCHOOL_YEARS,
  CERTIFICATE_TYPES,
  DAYS,
  EDUCATION_LEVELS,
  GOVERNORATE_CODES,
  HEARD_FROM,
  ORDER_STATUSES,
  PARENT_INTERESTS,
  PARENT_RELATIONS,
  SCHOOL_YEARS,
  TICKET_STATUSES,
  workshopAllows,
} from "./constants";
import { promoCodeInputSchema } from "./promo";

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
      /** School promo code (optional). */
      promoCode: promoCodeInputSchema,
      // Read again here (validated above) so the grade/workshop check runs on the first submit.
      schoolYear: z.string().optional().catch(undefined),
    })
    .superRefine((v, ctx) => {
      const want = { summit: v.wantSummit && o.summitOpen, workshop: v.wantWorkshop && o.workshopOpen };
      if (!want.summit && !want.workshop) ctx.addIssue({ code: "custom", path: ["wantWorkshop"], message: "day_required" });
      if (want.workshop && !workshopAllows(v.schoolYear))
        ctx.addIssue({ code: "custom", path: ["wantWorkshop"], message: "workshop_grade" });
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

/* ---------------------------------------------------------------------------
 * Parents (summit only, with or without the bus)
 * ------------------------------------------------------------------------- */
const optionalEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.literal(""), z.enum(values)])
    .nullish()
    .transform((v) => (v ? v : null));

/** A parent's own details (also what they can edit later, minus the child email). */
export const parentFieldsSchema = z.object({
  fullName: trimmed(2, 120),
  phone: phoneSchema.refine((v) => v !== null, "required"),
  governorate: z.enum(GOVERNORATE_CODES, "required"),
  relation: z.enum(PARENT_RELATIONS, "required"),
  childName: trimmed(2, 120),
  childSchool: optionalText(160).refine((v) => v === null || v.length >= 2, "too_short"),
  childGrade: optionalEnum(SCHOOL_YEARS),
  occupation: optionalText(120).refine((v) => v === null || v.length >= 2, "too_short"),
  educationLevel: optionalEnum(EDUCATION_LEVELS),
  heardFrom: optionalEnum(HEARD_FROM),
  interests: z
    .array(z.enum(PARENT_INTERESTS))
    .max(PARENT_INTERESTS.length)
    .nullish()
    .transform((v) => [...new Set(v ?? [])]),
  marketingOptIn: z.boolean().default(false),
});
export type ParentFieldsData = z.output<typeof parentFieldsSchema>;

export function parentBookingSchemaFor(o: Pick<BookingOptions, "summitOpen" | "summitTransport">) {
  const about = parentFieldsSchema.extend({
    privacyAck: z.literal(true, "privacy_required"),
  });
  const choices = z
    .object({
      summitBus: yesNo.optional().catch(undefined),
      summitPointId: optionalUuid("transport_point_required"),
    })
    .superRefine((v, ctx) => {
      if (!o.summitOpen) ctx.addIssue({ code: "custom", path: ["wantSummit"], message: "day_required" });
      if (o.summitTransport) {
        if (!v.summitBus) ctx.addIssue({ code: "custom", path: ["summitBus"], message: "transport_required" });
        else if (v.summitBus === "yes" && !v.summitPointId)
          ctx.addIssue({ code: "custom", path: ["summitPointId"], message: "transport_point_required" });
      }
    });
  return z.intersection(about, choices);
}
export type ParentBookingData = z.output<ReturnType<typeof parentBookingSchemaFor>>;
export type BookingData = z.output<ReturnType<typeof bookingSchemaFor>>;

/* ---------------------------------------------------------------------------
 * Staff (free workshop ticket with a staff promo code; only the bus is paid)
 * ------------------------------------------------------------------------- */
/** What an admin can edit on a staff ticket holder. */
export const staffFieldsSchema = z.object({
  email: emailSchema,
  fullName: trimmed(2, 120),
  phone: phoneSchema,
});
export type StaffFieldsData = z.output<typeof staffFieldsSchema>;

/** The staff form. The email is checked separately, as in the other forms. */
export function staffBookingSchemaFor(transportOffered: boolean) {
  // Separate objects, so one missing answer doesn't hide the bus error.
  const answers = z.object({
    /** The staff code: required, it's what lets them register. */
    promoCode: promoCodeInputSchema.refine((v): v is string => v !== null, "required"),
    privacyAck: z.literal(true, "privacy_required"),
    /** Optional for staff. */
    facultyId: optionalUuid("faculty_unavailable"),
  });
  const bus = z
    .object({
      workshopBus: yesNo.optional().catch(undefined),
      workshopPointId: optionalUuid("transport_point_required"),
    })
    .superRefine((v, ctx) => {
      if (!transportOffered) return;
      if (!v.workshopBus) ctx.addIssue({ code: "custom", path: ["workshopBus"], message: "transport_required" });
      else if (v.workshopBus === "yes" && !v.workshopPointId)
        ctx.addIssue({ code: "custom", path: ["workshopPointId"], message: "transport_point_required" });
    });
  return z.intersection(staffFieldsSchema.omit({ email: true }), z.intersection(answers, bus));
}
export type StaffBookingData = z.output<ReturnType<typeof staffBookingSchemaFor>>;

/** Maps a validated booking to what the database receives for one day. */
export function dayChoice(data: BookingData, day: "summit" | "workshop", transportOffered: boolean) {
  const bus = day === "summit" ? data.summitBus : data.workshopBus;
  const point = day === "summit" ? data.summitPointId : data.workshopPointId;
  if (!transportOffered || !bus) return { bus: null as boolean | null, pointId: null as string | null };
  return { bus: bus === "yes", pointId: bus === "yes" ? point : null };
}

export const receiptNoteSchema = z
  .string()
  .trim()
  .max(200, "too_long")
  .nullish()
  .transform((v) => (v ? v : null));

export const orderReviewSchema = z
  .object({
    orderId: z.uuid(),
    action: z.enum(["approve", "reject", "cancel"]),
    note: z.string().trim().max(300, "too_long").optional(),
  })
  .refine((v) => v.action !== "reject" || (v.note && v.note.length > 0), { path: ["note"], message: "note_required" });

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
  /** Seats at this point (null = no limit). */
  seat_limit: z
    .union([z.literal(""), z.coerce.number().int("invalid_number").min(1, "invalid_number").max(10000, "invalid_number")])
    .nullish()
    .transform((v) => (v === "" || v === undefined || v === null ? null : v)),
});
export type TransportPointInput = z.output<typeof transportPointSchema>;

/** Admin list filter: yes / no / unanswered, or one pickup point's id. */
export const TRANSPORT_FILTERS = ["yes", "no", "none"] as const;

export const studentFilterSchema = z.object({
  day: z.enum(DAYS).optional().catch(undefined),
  q: z.string().trim().max(100).optional().catch(undefined),
  status: z.enum(TICKET_STATUSES).optional().catch(undefined),
  year: z.enum(SCHOOL_YEARS).optional().catch(undefined),
  type: z.enum(ATTENDEE_TYPES).optional().catch(undefined),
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
  role: z.enum(["staff", "admin", "approver"]),
  grant: z.boolean(),
});

/** A team member's whole set of permissions ([] removes them from the team). */
export const staffAccessSchema = z.object({
  email: emailSchema,
  permissions: z.array(z.enum(["staff", "approver", "admin"])).max(3),
  /** Buses they moderate, at most one per day; left out = unchanged. */
  busIds: z.array(z.uuid()).max(2).optional(),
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

/* ---------------------------------------------------------------------------
 * Admin: students and parents managed by hand
 * ------------------------------------------------------------------------- */

/** An admin edits a student's details, email included. */
export const adminStudentEditSchema = profileUpdateSchema.extend({ email: emailSchema });
/** An admin edits a parent's details, email included. */
export const adminParentEditSchema = parentFieldsSchema.extend({ email: emailSchema });

/** An admin edits a staff ticket holder's details. */
export const adminStaffEditSchema = staffFieldsSchema;

/** Adding someone by hand: "paid" issues the ticket now, "later" sends the InstaPay payment email. */
export const adminPaymentChoiceSchema = z.enum(["paid", "later"]).catch("paid");
