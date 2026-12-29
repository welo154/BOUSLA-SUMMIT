import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { StaffTicketForm } from "@/components/admin/staff-ticket-form";
import { AudienceTabs } from "@/components/student/audience-tabs";
import { BookingForm } from "@/components/student/booking-form";
import { Alert, Card } from "@/components/ui/card";
import { toBookingDays, toFacultyOptions } from "@/lib/booking-view";
import { getI18n } from "@/lib/i18n/server";
import { requireAdminPage } from "@/lib/services/auth";
import { listStaff } from "@/lib/services/admin";
import { bookingSchemaReady, getPaymentSettings, getStaffBusPrice } from "@/lib/services/booking";
import { getBookingContext } from "@/lib/services/booking-context";

/** Full admins add a student, parent or staff member by hand. */
export default async function AddStudentPage(props: PageProps<"/admin/students/new">) {
  await requireAdminPage();
  const { locale, t } = await getI18n();
  const a = t.admin.add;
  const { as } = await props.searchParams;
  const parent = as === "parent";
  const staff = as === "staff";
  const back = (
    <Link href={staff ? "/admin/students?day=workshop" : "/admin/students"} className="inline-flex min-h-11 items-center gap-2 font-display uppercase tracking-wide underline-offset-4 hover:underline">
      <ArrowLeft aria-hidden className="size-5 rtl:rotate-180" />
      {a.back}
    </Link>
  );
  if (!(await bookingSchemaReady())) {
    return (
      <div className="space-y-6">
        {back}
        <Alert tone="warning">{t.common.notConfigured}</Alert>
      </div>
    );
  }
  const [ctx, settings, staffBusPrice, team] = await Promise.all([
    getBookingContext(null),
    getPaymentSettings(),
    staff ? getStaffBusPrice() : null,
    // Suggestions only: the form works without them.
    staff ? listStaff().catch(() => []) : [],
  ]);
  const days = toBookingDays(ctx, t, locale);
  const workshop = days.find((d) => d.day === "workshop");
  const workshopFull = ctx.days.find((d) => d.day === "workshop")?.state.kind === "sold_out";
  const anyOpen = parent ? ctx.options.summitOpen : ctx.options.summitOpen || ctx.options.workshopOpen;

  return (
    <div className="space-y-6">
      {back}
      <div>
        <h2 className="font-display text-3xl font-bold uppercase">{staff ? t.staffTicket.title : a.title}</h2>
        <p className="mt-2 max-w-2xl text-ink/80">{staff ? t.staffTicket.intro : a.intro}</p>
      </div>
      <Card className="p-5 shadow-brutal-sm sm:p-8">
        <AudienceTabs t={t} audience={staff ? "staff" : parent ? "parent" : "student"} base="/admin/students/new" labels={{ student: a.tabStudent, parent: a.tabParent, staff: t.staffTicket.badge, nav: a.tabsLabel }} />
        {staff ? (
          staffBusPrice === null || !workshop ? (
            <Alert tone="warning">{workshop ? t.staffTicket.schemaMissing : t.common.notConfigured}</Alert>
          ) : (
            <>
              {workshopFull ? (
                <Alert tone="warning" className="mb-8">
                  {t.staffTicket.full}
                </Alert>
              ) : null}
              <StaffTicketForm
                t={t}
                locale={locale}
                day={workshop}
                faculties={toFacultyOptions(ctx, locale)}
                busPrice={staffBusPrice}
                holdHours={settings.hold_hours}
                teamEmails={team.map((m) => m.email).filter((e) => e.includes("@"))}
              />
            </>
          )
        ) : (
          <>
            {anyOpen ? null : (
              <Alert tone="warning" className="mb-8">
                {a.closedNote}
              </Alert>
            )}
            <BookingForm
              key={parent ? "parent" : "student"}
              t={t}
              locale={locale}
              days={days}
              faculties={toFacultyOptions(ctx, locale)}
              packages={ctx.packages}
              held={ctx.heldSelection}
              options={ctx.options}
              holdHours={settings.hold_hours}
              audience={parent ? "parent" : "student"}
              mode="admin"
            />
          </>
        )}
      </Card>
    </div>
  );
}
