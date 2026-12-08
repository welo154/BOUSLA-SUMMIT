/**
 * Editable public-site content that is not managed in the admin dashboard.
 *
 * Keep this honest: only list confirmed activities. Items here come from the
 * supplied Bousla poster and speaker cards (7 zones; speakers and
 * instructors). Leave `speakers` empty until people are confirmed — the
 * section is hidden when empty.
 */
/**
 * Shown only when the backend is not configured (e.g. local preview).
 * Mirrors the seeded event row, which comes from the supplied poster
 * (Friday 5 Feb 2027, Seven Pillars International School). Once Supabase is
 * configured, the database row (editable in /admin/settings) is used instead.
 */
export const fallbackEvent = {
  title_en: "Bousla Summit",
  title_ar: "قمة بوصلة",
  starts_at: "2027-02-04T22:00:00.000Z", // 5 Feb 2027, 00:00 Africa/Cairo
  time_confirmed: false,
  venue_name_en: "Seven Pillars International School",
  venue_name_ar: "مدرسة سفن بيلارز الدولية",
  venue_address_en: "New Administrative Capital, Egypt",
  venue_address_ar: "العاصمة الإدارية الجديدة، مصر",
  map_url: null,
  contact_email: null,
  contact_phone: null,
};

export interface Highlight {
  icon: "compass" | "mic" | "pencil" | "handshake" | "arrow" | "bolt";
  en: { title: string; body: string };
  ar: { title: string; body: string };
}

export const highlights: Highlight[] = [
  {
    icon: "compass",
    en: { title: "7 zones to explore", body: "Move between themed zones and find the path that fits you." },
    ar: { title: "٧ مناطق للاستكشاف", body: "تنقّل بين مناطق متنوعة واكتشف الطريق الذي يناسبك." },
  },
  {
    icon: "mic",
    en: { title: "Talks from speakers", body: "Hear first-hand from people who have walked different paths." },
    ar: { title: "كلمات من متحدثين", body: "استمع مباشرة لأشخاص سلكوا مسارات مختلفة." },
  },
  {
    icon: "pencil",
    en: { title: "Hands-on sessions", body: "Instructor-led sessions to try ideas out, not just hear about them." },
    ar: { title: "جلسات تطبيقية", body: "جلسات مع مدربين لتجربة الأفكار عمليًا، لا الاستماع عنها فقط." },
  },
  {
    icon: "handshake",
    en: { title: "Real conversations", body: "Ask about universities, majors and careers — and get straight answers." },
    ar: { title: "حوارات حقيقية", body: "اسأل عن الجامعات والتخصصات والمهن واحصل على إجابات واضحة." },
  },
];

export interface Speaker {
  nameEn: string;
  nameAr: string;
  role: "speaker" | "instructor";
  photo: string; // path under /public
}

/** Add confirmed speakers here (with photo permission). Hidden when empty. */
export const speakers: Speaker[] = [];
