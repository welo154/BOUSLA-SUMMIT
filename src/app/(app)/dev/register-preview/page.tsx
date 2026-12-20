import { notFound } from "next/navigation";
import { AudienceTabs } from "@/components/student/audience-tabs";
import { BookingForm, type BookingDay, type FacultyOption, type PickupOption } from "@/components/student/booking-form";
import { NOTHING, type TicketPackage } from "@/lib/pricing";
import { AuthPanel } from "@/components/site/page-shell";
import { Alert } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";

/**
 * DEVELOPMENT-ONLY fixture used by Playwright to test the booking form
 * (days, faculty, buses, price summary) without a Supabase backend. Submitting
 * fails safely because no backend is configured. 404 in production.
 */
const SAMPLE_POINTS: PickupOption[] = [
  ["First Settlement", "التجمع الأول"],
  ["Fifth Settlement", "التجمع الخامس"],
  ["Madinaty", "مدينتي"],
  ["El Shorouk", "الشروق"],
  ["El Obour", "العبور"],
  ["Nasr City", "مدينة نصر"],
  ["Heliopolis", "مصر الجديدة"],
  ["Maadi", "المعادي"],
].map(([name_en, name_ar], i) => ({
  id: `00000000-0000-4000-8000-00000000000${i + 1}`,
  name_en,
  name_ar,
  details_en: name_en === "Nasr City" ? "In front of City Stars, Gate 1" : null,
  details_ar: name_en === "Nasr City" ? "أمام سيتي ستارز، بوابة 1" : null,
  pickup_time: name_en === "Nasr City" ? "07:30:00" : null,
  // Seat limits: Maadi is full, Heliopolis nearly.
  seatsLeft: name_en === "Maadi" ? 0 : name_en === "Heliopolis" ? 3 : null,
}));

const SAMPLE_PACKAGES: TicketPackage[] = (
  [
    ["summit", 1, 0, 0, 0, 100],
    ["summit_bus", 1, 1, 0, 0, 150],
    ["workshop", 0, 0, 1, 0, 250],
    ["workshop_bus", 0, 0, 1, 1, 300],
    ["both", 1, 0, 1, 0, 300],
    ["both_summit_bus", 1, 1, 1, 0, 350],
    ["both_workshop_bus", 1, 0, 1, 1, 350],
    ["both_buses", 1, 1, 1, 1, 400],
  ] as const
).map(([code, s, sb, w, wb, price_egp]) => ({
  code,
  includes_summit: !!s,
  summit_bus: !!sb,
  includes_workshop: !!w,
  workshop_bus: !!wb,
  price_egp,
}));

const SAMPLE_FACULTIES: FacultyOption[] = [
  ["Engineering", ["Mechatronics", "Civil Engineering"], 12],
  ["Computer Science", ["Software Engineering", "AI & Robotics"], null],
  ["Business", ["Marketing", "Finance"], 0],
].map(([name, specialisations, seatsLeft], i) => ({
  id: `00000000-0000-4000-9000-00000000000${i + 1}`,
  name: name as string,
  description: null,
  specialisations: specialisations as string[],
  seatsLeft: seatsLeft as number | null,
}));

export default async function RegisterPreviewPage(props: PageProps<"/dev/register-preview">) {
  if (process.env.NODE_ENV === "production") notFound();
  const { day, signed_in, result, shot, as } = await props.searchParams;
  const parent = as === "parent";
  // Default: a visitor with no session (email field shown). ?signed_in=1: a signed-in student.
  const guest = signed_in !== "1";
  const { locale, t } = await getI18n();
  const ar = locale === "ar";
  const days: BookingDay[] = [
    {
      day: "workshop",
      title: t.days.workshop,
      dateText: ar ? "السبت 30 يناير" : "Sat 30 Jan",
      venueText: ar ? "جامعة هيرتفوردشاير" : "University of Hertfordshire",
      bookable: true,
      unavailable: null,
      points: SAMPLE_POINTS,
    },
    {
      day: "summit",
      title: t.days.summit,
      dateText: ar ? "الجمعة 5 فبراير" : "Fri 5 Feb",
      venueText: "Seven Pillars International School",
      bookable: true,
      unavailable: null,
      points: SAMPLE_POINTS,
    },
  ];
  return (
    <AuthPanel
      wide
      title={parent ? t.parent.title : t.booking.title}
      intro={guest ? (parent ? t.parent.introGuest : t.booking.introGuest) : undefined}
      sticker="pencil"
    >
      {guest ? (
        <AudienceTabs t={t} audience={parent ? "parent" : "student"} base="/dev/register-preview" preselect={typeof day === "string" ? day : undefined} />
      ) : null}
      {result || shot ? null : (
        <Alert tone="warning" className="mb-6">
          Development preview — sample data, submitting does nothing.
        </Alert>
      )}
      <BookingForm
        key={parent ? "parent" : "student"}
        t={t}
        locale={locale}
        days={days}
        faculties={SAMPLE_FACULTIES}
        packages={SAMPLE_PACKAGES}
        held={NOTHING}
        holdHours={48}
        preselect={day === "workshop" || day === "summit" ? day : undefined}
        guest={guest}
        audience={parent ? "parent" : "student"}
        previewResult={
          result === "done" || result === "done_pay"
            ? { ok: true, orderStatus: result === "done" ? "paid" : "awaiting_payment", signedIn: false, email: "mona@example.com" }
            : result === "registered"
              ? { ok: false, formError: "email_registered", email: "mona@example.com" }
              : undefined
        }
        options={{ summitOpen: true, workshopOpen: true, summitTransport: true, workshopTransport: true, faculties: true }}
        previewPromoCodes={[
          { code: "NILE-FREE-2027", kind: "percent", value: 100 },
          { code: "NILE-HALF", kind: "percent", value: 50 },
          { code: "SAVE-50", kind: "amount", value: 50 },
        ]}
      />
    </AuthPanel>
  );
}
