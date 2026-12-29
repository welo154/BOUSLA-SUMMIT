export const LOCALES = ["en", "ar"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_COOKIE = "bousla_locale";
export const EVENT_TIME_ZONE = "Africa/Cairo";

export const SCHOOL_YEARS = ["grade_9", "grade_10", "grade_11", "grade_12", "other"] as const;
export type SchoolYear = (typeof SCHOOL_YEARS)[number];

/** Grades students can pick when booking: the summit takes grades 9–12. */
export const BOOKING_SCHOOL_YEARS = ["grade_9", "grade_10", "grade_11", "grade_12"] as const satisfies readonly SchoolYear[];

/** Grades the workshop day takes (grade 9 can come to the summit only). */
export const WORKSHOP_SCHOOL_YEARS = ["grade_10", "grade_11", "grade_12"] as const satisfies readonly SchoolYear[];

export const workshopAllows = (year: string | null | undefined): boolean =>
  !year || (WORKSHOP_SCHOOL_YEARS as readonly string[]).includes(year);

/*
 * Parents attend the summit with (or for) a student. Staff attend the workshop
 * day for free (added by an admin). "staff" is only the kind of ticket: what a
 * team member may do on the site is in user_roles.
 */
export const ATTENDEE_TYPES = ["student", "parent", "staff"] as const;
export type AttendeeType = (typeof ATTENDEE_TYPES)[number];

export const PARENT_RELATIONS = ["father", "mother", "guardian", "other"] as const;
export type ParentRelation = (typeof PARENT_RELATIONS)[number];
export const PARENT_RELATION_LABELS: Record<ParentRelation, { en: string; ar: string }> = {
  father: { en: "Father", ar: "الأب" },
  mother: { en: "Mother", ar: "الأم" },
  guardian: { en: "Guardian", ar: "ولي الأمر" },
  other: { en: "Other relative", ar: "قريب آخر" },
};

export const EDUCATION_LEVELS = ["secondary", "diploma", "bachelor", "postgraduate", "other"] as const;
export type EducationLevel = (typeof EDUCATION_LEVELS)[number];
export const EDUCATION_LEVEL_LABELS: Record<EducationLevel, { en: string; ar: string }> = {
  secondary: { en: "Secondary school", ar: "ثانوي" },
  diploma: { en: "Diploma", ar: "دبلوم" },
  bachelor: { en: "Bachelor’s degree", ar: "بكالوريوس / ليسانس" },
  postgraduate: { en: "Master’s or PhD", ar: "ماجستير أو دكتوراه" },
  other: { en: "Other", ar: "أخرى" },
};

export const HEARD_FROM = ["social_media", "school", "friends_family", "search", "child", "other"] as const;
export type HeardFrom = (typeof HEARD_FROM)[number];
export const HEARD_FROM_LABELS: Record<HeardFrom, { en: string; ar: string }> = {
  social_media: { en: "Social media", ar: "السوشيال ميديا" },
  school: { en: "My child’s school", ar: "مدرسة ابني / ابنتي" },
  friends_family: { en: "Friends or family", ar: "الأصدقاء أو العائلة" },
  search: { en: "Google / web search", ar: "جوجل / البحث على الإنترنت" },
  child: { en: "My child told me", ar: "ابني / ابنتي أخبرني" },
  other: { en: "Other", ar: "أخرى" },
};

export const PARENT_INTERESTS = ["admissions", "fees", "majors", "careers", "study_abroad"] as const;
export type ParentInterest = (typeof PARENT_INTERESTS)[number];
export const PARENT_INTEREST_LABELS: Record<ParentInterest, { en: string; ar: string }> = {
  admissions: { en: "University admissions", ar: "القبول بالجامعات" },
  fees: { en: "Fees and scholarships", ar: "المصاريف والمنح" },
  majors: { en: "Choosing a major", ar: "اختيار التخصص" },
  careers: { en: "Careers and the job market", ar: "المسارات المهنية وسوق العمل" },
  study_abroad: { en: "Studying abroad", ar: "الدراسة بالخارج" },
};

export const CERTIFICATE_TYPES = ["american", "igcse", "ib", "thanaweya_amma", "azhar"] as const;
export type CertificateType = (typeof CERTIFICATE_TYPES)[number];

export const CERTIFICATE_LABELS: Record<CertificateType, { en: string; ar: string }> = {
  american: { en: "American Diploma", ar: "الدبلومة الأمريكية" },
  igcse: { en: "IGCSE / British", ar: "IGCSE / البريطانية" },
  ib: { en: "IB", ar: "البكالوريا الدولية (IB)" },
  thanaweya_amma: { en: "Thanaweya Amma", ar: "الثانوية العامة" },
  azhar: { en: "Azhar", ar: "الأزهرية" },
};

/** The two days. "summit" is the main event (EVENT_SLUG), "workshop" the faculty day. */
export const DAYS = ["workshop", "summit"] as const;
export type Day = (typeof DAYS)[number];

/**
 * Where every "get a ticket" link goes. Workshop tickets are the priority, so
 * the workshop day arrives already picked; the booking form ignores it when
 * the workshop can't be booked, and the summit stays one tap away.
 */
export const BOOK_HREF = "/register?day=workshop";
export const BOOK_SUMMIT_HREF = "/register?day=summit";

export const ORDER_STATUSES = ["awaiting_payment", "in_review", "paid", "expired", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Receipt screenshots: accepted types and the largest upload the server takes. */
export const RECEIPT_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const RECEIPT_MAX_BYTES = 3 * 1024 * 1024;

export const SCHOOL_YEAR_LABELS: Record<SchoolYear, { en: string; ar: string }> = {
  grade_9: { en: "Grade 9 (Prep 3)", ar: "الصف الثالث الإعدادي" },
  grade_10: { en: "Grade 10 (Secondary 1)", ar: "الصف الأول الثانوي" },
  grade_11: { en: "Grade 11 (Secondary 2)", ar: "الصف الثاني الثانوي" },
  grade_12: { en: "Grade 12 (Secondary 3)", ar: "الصف الثالث الثانوي" },
  other: { en: "Other", ar: "أخرى" },
};

/** Egypt's 27 governorates. Codes are stored; labels are displayed. */
export const GOVERNORATES = {
  cairo: { en: "Cairo", ar: "القاهرة" },
  giza: { en: "Giza", ar: "الجيزة" },
  alexandria: { en: "Alexandria", ar: "الإسكندرية" },
  qalyubia: { en: "Qalyubia", ar: "القليوبية" },
  sharqia: { en: "Sharqia", ar: "الشرقية" },
  dakahlia: { en: "Dakahlia", ar: "الدقهلية" },
  gharbia: { en: "Gharbia", ar: "الغربية" },
  monufia: { en: "Monufia", ar: "المنوفية" },
  beheira: { en: "Beheira", ar: "البحيرة" },
  kafr_el_sheikh: { en: "Kafr El Sheikh", ar: "كفر الشيخ" },
  damietta: { en: "Damietta", ar: "دمياط" },
  port_said: { en: "Port Said", ar: "بورسعيد" },
  ismailia: { en: "Ismailia", ar: "الإسماعيلية" },
  suez: { en: "Suez", ar: "السويس" },
  faiyum: { en: "Faiyum", ar: "الفيوم" },
  beni_suef: { en: "Beni Suef", ar: "بني سويف" },
  minya: { en: "Minya", ar: "المنيا" },
  asyut: { en: "Asyut", ar: "أسيوط" },
  sohag: { en: "Sohag", ar: "سوهاج" },
  qena: { en: "Qena", ar: "قنا" },
  luxor: { en: "Luxor", ar: "الأقصر" },
  aswan: { en: "Aswan", ar: "أسوان" },
  red_sea: { en: "Red Sea", ar: "البحر الأحمر" },
  new_valley: { en: "New Valley", ar: "الوادي الجديد" },
  matrouh: { en: "Matrouh", ar: "مطروح" },
  north_sinai: { en: "North Sinai", ar: "شمال سيناء" },
  south_sinai: { en: "South Sinai", ar: "جنوب سيناء" },
} as const satisfies Record<string, { en: string; ar: string }>;

export type Governorate = keyof typeof GOVERNORATES;
export const GOVERNORATE_CODES = Object.keys(GOVERNORATES) as [Governorate, ...Governorate[]];

export const TICKET_STATUSES = ["active", "checked_in", "cancelled", "revoked", "pending_payment"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/** Seconds a student must wait between confirmation email resends. */
export const RESEND_COOLDOWN_SECONDS = 120;
export const ADMIN_RESEND_COOLDOWN_SECONDS = 30;
