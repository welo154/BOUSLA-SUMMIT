export const LOCALES = ["en", "ar"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_COOKIE = "bousla_locale";
export const EVENT_TIME_ZONE = "Africa/Cairo";

export const SCHOOL_YEARS = ["grade_9", "grade_10", "grade_11", "grade_12", "other"] as const;
export type SchoolYear = (typeof SCHOOL_YEARS)[number];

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

export const TICKET_STATUSES = ["active", "checked_in", "cancelled", "revoked"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/** Seconds a student must wait between confirmation email resends. */
export const RESEND_COOLDOWN_SECONDS = 120;
export const ADMIN_RESEND_COOLDOWN_SECONDS = 30;
