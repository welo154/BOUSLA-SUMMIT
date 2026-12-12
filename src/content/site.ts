/**
 * Editable public-site content that is not managed in the admin dashboard.
 *
 * Source: "BUOSLA SUMMIT 2027 Portfolio" (final readability update, Dec 2026)
 * plus the original Bousla poster. Keep this honest: only list confirmed
 * people, partners and activities.
 */
/**
 * Shown only when the backend is not configured (e.g. local preview).
 * Mirrors the seeded event row: Friday 5 Feb 2027, 2:00–10:00 PM at Seven
 * Pillars International School. Once Supabase is configured, the database
 * row (editable in /admin/settings) is used instead.
 */
export const fallbackEvent = {
  title_en: "Bousla Summit",
  title_ar: "قمة بوصلة",
  starts_at: "2027-02-05T12:00:00.000Z", // 5 Feb 2027, 2:00 PM Africa/Cairo
  ends_at: "2027-02-05T20:00:00.000Z", // 10:00 PM Africa/Cairo
  time_confirmed: true,
  venue_name_en: "Seven Pillars International School",
  venue_name_ar: "مدرسة سفن بيلارز الدولية",
  venue_address_en: "New Administrative Capital, Egypt",
  venue_address_ar: "العاصمة الإدارية الجديدة، مصر",
  map_url: null,
  contact_email: null,
  contact_phone: null,
};

type Bilingual = { en: string; ar: string };

/** Organisers, as named in the portfolio. */
export const organisers = {
  poweredBy: { en: "Tajan Azharian Language School", ar: "مدرسة تاجان الأزهرية للغات" } satisfies Bilingual,
  sponsor: { en: "TAJAN GROUP", ar: "مجموعة تاجان" } satisfies Bilingual,
  instagram: "bousla_educational_summit",
};

export interface Zone {
  icon: "compass" | "mic" | "pencil" | "handshake" | "arrow" | "bolt" | "smile" | "exclaim" | "ticket";
  en: { title: string; body: string };
  ar: { title: string; body: string };
}

/** "Seven ways to explore" — the 7 zones of the summit day. */
export const zones: Zone[] = [
  {
    icon: "compass",
    en: { title: "Discover your path", body: "Explore your interests, strengths and possible future directions." },
    ar: { title: "اكتشف طريقك", body: "استكشف اهتماماتك ونقاط قوتك والاتجاهات الممكنة لمستقبلك." },
  },
  {
    icon: "handshake",
    en: { title: "Universities", body: "Meet universities and discover academic programmes and study options." },
    ar: { title: "الجامعات", body: "قابل الجامعات واكتشف البرامج الأكاديمية وخيارات الدراسة." },
  },
  {
    icon: "pencil",
    en: { title: "College Lab", body: "Get a closer look at college life, faculties and learning experiences." },
    ar: { title: "معمل الكليات", body: "نظرة أقرب على الحياة الجامعية والكليات وتجارب التعلّم." },
  },
  {
    icon: "exclaim",
    en: { title: "Academic consultations", body: "Get guidance and answers to your academic pathway questions." },
    ar: { title: "استشارات أكاديمية", body: "احصل على توجيه وإجابات لأسئلتك عن مسارك الأكاديمي." },
  },
  {
    icon: "arrow",
    en: { title: "Scholarships & opportunities", body: "Learn about scholarships, funding options and opportunities." },
    ar: { title: "المنح والفرص", body: "تعرّف على المنح وخيارات التمويل والفرص المتاحة." },
  },
  {
    icon: "smile",
    en: { title: "Activities, food & market", body: "Enjoy interactive activities, food and the market." },
    ar: { title: "أنشطة وطعام وسوق", body: "استمتع بالأنشطة التفاعلية والطعام والسوق." },
  },
  {
    icon: "mic",
    en: { title: "Experience Square — main stage", body: "Join the main-stage programme of talks and panel discussions." },
    ar: { title: "ساحة التجربة — المسرح الرئيسي", body: "شارك في برنامج المسرح الرئيسي من كلمات وحلقات نقاش." },
  },
];

/** Headline numbers for the programme strip. */
export const programmeStats: { value: string; label: Bilingual }[] = [
  { value: "2", label: { en: "Days", ar: "يومان" } },
  { value: "7", label: { en: "Zones", ar: "مناطق" } },
  { value: "7–8", label: { en: "Expected talks", ar: "كلمات متوقعة" } },
  { value: "2", label: { en: "Panel discussions", ar: "حلقات نقاش" } },
];

export interface ProgrammeDay {
  label: Bilingual;
  /** ISO date (Cairo) used for localised formatting. */
  date: string;
  venue: Bilingual;
  title: Bilingual;
  body: Bilingual;
  /** Shown as-is (already localised); null = not announced. */
  time: Bilingual | null;
}

/** "Two days. One direction." */
export const programmeDays: ProgrammeDay[] = [
  {
    label: { en: "Day 01", ar: "اليوم الأول" },
    date: "2027-01-30T07:30:00.000Z",
    venue: { en: "University of Hertfordshire (UH)", ar: "جامعة هيرتفوردشاير (UH)" },
    title: { en: "Workshops & College Lab", ar: "ورش العمل ومعمل الكليات" },
    body: {
      en: "Pick one of 7 faculties at the University of Hertfordshire and spend the day touring its specialisations. Grades 10–12.",
      ar: "اختر كلية من ٧ كليات في جامعة هيرتفوردشاير وتجوّل بين تخصصاتها طوال اليوم. للصفوف من العاشر إلى الثاني عشر.",
    },
    time: { en: "9:30 AM – 3:30 PM", ar: "9:30 ص – 3:30 م" },
  },
  {
    label: { en: "Day 02", ar: "اليوم الثاني" },
    date: "2027-02-05T12:00:00.000Z",
    venue: { en: "Seven Pillars International School", ar: "مدرسة سفن بيلارز الدولية" },
    title: { en: "The Bousla Summit", ar: "قمة بوصلة" },
    body: {
      en: "The main event, bringing together students, universities, professionals, speakers and interactive experiences.",
      ar: "الفعالية الرئيسية، تجمع الطلاب والجامعات والمتخصصين والمتحدثين وتجارب تفاعلية.",
    },
    time: { en: "2:00 PM – 10:00 PM", ar: "2:00 م – 10:00 م" },
  },
];

export interface Speaker {
  name: Bilingual;
  role: Bilingual;
  photo: string; // path under /public
}

/** Confirmed speakers & guests (portfolio p.7). Hidden when empty. */
export const speakers: Speaker[] = [
  {
    name: { en: "Abdallah Abu-Sheikh", ar: "عبد الله أبو الشيخ" },
    role: { en: "Entrepreneur · Founder of MAL", ar: "رائد أعمال · مؤسس «مال»" },
    photo: "/speakers/abdallah-abu-sheikh.jpg",
  },
  {
    name: { en: "Dr. Abdelrahman Abdelmonem", ar: "د. عبد الرحمن عبد المنعم" },
    role: { en: "Content creator · Podcast host", ar: "صانع محتوى · مقدّم بودكاست" },
    photo: "/speakers/abdelrahman-abdelmonem.jpg",
  },
  {
    name: { en: "Raghda Moataz", ar: "رغدة معتز" },
    role: { en: "Founder & Design Director · Mutlaq Studio", ar: "مؤسسة ومديرة التصميم · استوديو مطلق" },
    photo: "/speakers/raghda-moataz.jpg",
  },
  {
    name: { en: "Ahmed Shahin", ar: "أحمد شاهين" },
    role: { en: "Business, Agile & Career Coach · Leadership Performance", ar: "مدرب أعمال وأجايل ومسار مهني · أداء القيادة" },
    photo: "/speakers/ahmed-shahin.jpg",
  },
  {
    name: { en: "Mohamed Baseet", ar: "محمد بسيط" },
    role: { en: "Senior Brand Designer · Founder of Brandat Camp", ar: "مصمم هويات أول · مؤسس براندات كامب" },
    photo: "/speakers/mohamed-baseet.jpg",
  },
];

export interface Partner {
  name: string;
  role: Bilingual;
  /** Logo under /public, or null to show the name as a wordmark. */
  logo: string | null;
}

/** Partners & university (portfolio p.7). */
export const partners: Partner[] = [
  { name: "MAL", role: { en: "Financial platform", ar: "منصة مالية" }, logo: "/partners/mal.png" },
  { name: "DGtizers", role: { en: "Digital creativity", ar: "إبداع رقمي" }, logo: "/partners/dgtizers.png" },
  { name: "Studio Nazar", role: { en: "Creative design", ar: "تصميم إبداعي" }, logo: "/partners/studio-nazar.png" },
  { name: "Integration", role: { en: "Delivery partner", ar: "شريك التوصيل" }, logo: "/partners/integration.png" },
  { name: "University of Hertfordshire", role: { en: "University partner", ar: "الشريك الجامعي" }, logo: null },
];

/**
 * Workshop-day faculties shown on the landing page when the backend isn't
 * configured. Mirrors the seeded rows; once Supabase is set up the live list
 * from /admin/faculties is used instead.
 */
export const workshopFacultiesFallback: { name: Bilingual; specialisations: number }[] = [
  { name: { en: "Engineering", ar: "الهندسة" }, specialisations: 3 },
  { name: { en: "Computer Science", ar: "علوم الحاسب" }, specialisations: 2 },
  { name: { en: "Business", ar: "إدارة الأعمال" }, specialisations: 6 },
  { name: { en: "Life & Medical Sciences", ar: "علوم الحياة والعلوم الطبية" }, specialisations: 4 },
  { name: { en: "Health (Physiotherapy)", ar: "الصحة (العلاج الطبيعي)" }, specialisations: 1 },
  { name: { en: "Humanities (Mass Communication)", ar: "العلوم الإنسانية (الإعلام)" }, specialisations: 1 },
  { name: { en: "Creative Arts", ar: "الفنون الإبداعية" }, specialisations: 4 },
];
