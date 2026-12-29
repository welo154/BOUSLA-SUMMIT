import { notFound } from "next/navigation";
import { DeleteStudent, StudentDetailsCard } from "@/components/admin/student-manage";
import type { AdminAddResult } from "@/app/actions/admin";
import { StaffTicketForm } from "@/components/admin/staff-ticket-form";
import { StaffBusPriceForm } from "@/components/admin/payments-manager";
import { AudienceTabs } from "@/components/student/audience-tabs";
import { BookingForm, type BookingDay } from "@/components/student/booking-form";
import { Alert, Card } from "@/components/ui/card";
import { GOVERNORATES, SCHOOL_YEAR_LABELS } from "@/lib/constants";
import { getI18n } from "@/lib/i18n/server";
import { NOTHING } from "@/lib/pricing";
import { SAMPLE_FACULTIES, SAMPLE_PACKAGES, SAMPLE_POINTS } from "../samples";

/**
 * DEVELOPMENT-ONLY harness for the admin student tools, with sample data and
 * no authentication. 404 in production.
 *   ?view=add            the "Add a student or parent" form (?as=parent|staff, ?result=done|later|registered)
 *   ?view=detail         a student's details card with Edit and Delete (?as=parent|staff)
 *   ?view=staff-price    the staff bus price on the payments page
 */
export default async function AdminStudentsPreviewPage(props: PageProps<"/dev/admin-students-preview">) {
  if (process.env.NODE_ENV === "production") notFound();
  const { view, as, result } = await props.searchParams;
  const parent = as === "parent";
  const staff = as === "staff";
  const { locale, t } = await getI18n();
  const ar = locale === "ar";

  if (view === "staff-price") {
    return (
      <div className="mx-auto max-w-5xl px-4 py-6">
        <StaffBusPriceForm t={t} price={50} />
      </div>
    );
  }

  if (view === "detail") {
    const c = t.admin.columns;
    const row = (label: string, value: React.ReactNode) => (
      <div className="grid grid-cols-[minmax(0,9rem)_1fr] gap-3 border-b border-ink/10 py-2.5 last:border-0">
        <dt className="text-sm font-semibold text-ink/70">{label}</dt>
        <dd className="min-w-0">{value}</dd>
      </div>
    );
    return (
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-6">
        <Alert tone="warning">Development preview — student page tools only, saving does nothing.</Alert>
        <h2 className="font-display text-3xl font-bold uppercase">{parent ? "Hoda Mostafa" : "Mona Adel"}</h2>
        <div className="grid gap-6 lg:grid-cols-2">
          <StudentDetailsCard
            t={t}
            locale={locale}
            title={t.admin.detail.registration}
            registrationId="00000000-0000-4000-8000-0000000000aa"
            audience={staff ? "staff" : parent ? "parent" : "student"}
            preview={{ ok: true, emailChanged: true, ticketEmailQueued: true }}
            initial={
              parent
                ? { email: "hoda@example.com", fullName: "Hoda Mostafa", phone: "01012345678", governorate: "cairo", relation: "mother", childName: "Mona Adel", interests: [], marketingOptIn: false }
                : { email: "mona@example.com", fullName: "Mona Adel", schoolName: "Seven Pillars", schoolYear: "grade_11", certificateType: "igcse", governorate: "cairo", phone: "01012345678", marketingOptIn: true }
            }
          >
            <dl>
              {row(c.email, <span className="ltr-iso">{parent ? "hoda@example.com" : "mona@example.com"}</span>)}
              {row(c.school, parent ? "—" : "Seven Pillars")}
              {row(c.year, parent ? "—" : SCHOOL_YEAR_LABELS.grade_11[locale])}
              {row(c.governorate, GOVERNORATES.cairo?.[locale])}
            </dl>
          </StudentDetailsCard>
          <Card className="p-5 shadow-brutal-sm">
            <h3 className="font-display text-xl font-bold uppercase">{t.admin.detail.ticket}</h3>
          </Card>
        </div>
        <DeleteStudent
          t={t}
          registrationId="00000000-0000-4000-8000-0000000000aa"
          name={parent ? "Hoda Mostafa" : "Mona Adel"}
          email={parent ? "hoda@example.com" : "mona@example.com"}
          audience={staff ? "staff" : parent ? "parent" : "student"}
          backHref="/dev/admin-students-preview?view=detail"
          preview
        />
      </div>
    );
  }

  const days: BookingDay[] = [
    { day: "workshop", title: t.days.workshop, dateText: ar ? "السبت 30 يناير" : "Sat 30 Jan", venueText: "University of Hertfordshire", bookable: true, unavailable: null, points: SAMPLE_POINTS },
    { day: "summit", title: t.days.summit, dateText: ar ? "الجمعة 5 فبراير" : "Fri 5 Feb", venueText: t.common.tba, bookable: true, unavailable: null, points: SAMPLE_POINTS },
  ];
  const a = t.admin.add;
  const previewResult: AdminAddResult | undefined =
    result === "done" || result === "later"
              ? { ok: true, orderStatus: result === "done" ? "paid" : "awaiting_payment", signedIn: false, email: "mona@example.com", registrationId: "00000000-0000-4000-8000-0000000000aa" }
              : result === "registered"
                ? { ok: false, formError: "email_registered", email: "mona@example.com", registrationId: "00000000-0000-4000-8000-0000000000aa" }
                : undefined;
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6">
      <Alert tone="warning">Development preview — sample data, submitting does nothing.</Alert>
      <div>
        <h2 className="font-display text-3xl font-bold uppercase">{staff ? t.staffTicket.title : a.title}</h2>
        <p className="mt-2 max-w-2xl text-ink/80">{staff ? t.staffTicket.intro : a.intro}</p>
      </div>
      <Card className="p-5 shadow-brutal-sm sm:p-8">
        <AudienceTabs t={t} audience={staff ? "staff" : parent ? "parent" : "student"} base="/dev/admin-students-preview" labels={{ student: a.tabStudent, parent: a.tabParent, staff: t.staffTicket.badge, nav: a.tabsLabel }} />
        {staff ? (
          <StaffTicketForm
            t={t}
            locale={locale}
            day={days[0]}
            faculties={SAMPLE_FACULTIES}
            busPrice={50}
            holdHours={48}
            teamEmails={["omar@example.com", "salma@example.com"]}
            previewResult={previewResult}
          />
        ) : (
        <BookingForm
          key={parent ? "parent" : "student"}
          t={t}
          locale={locale}
          days={days}
          faculties={SAMPLE_FACULTIES}
          packages={SAMPLE_PACKAGES}
          held={NOTHING}
          holdHours={48}
          audience={parent ? "parent" : "student"}
          mode="admin"
          options={{ summitOpen: true, workshopOpen: true, summitTransport: true, workshopTransport: true, faculties: true }}
          previewResult={previewResult}
        />
        )}
      </Card>
    </div>
  );
}
