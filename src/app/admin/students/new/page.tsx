import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { AudienceTabs } from "@/components/student/audience-tabs";
import { BookingForm } from "@/components/student/booking-form";
import { Alert, Card } from "@/components/ui/card";
import { toBookingDays, toFacultyOptions } from "@/lib/booking-view";
import { getI18n } from "@/lib/i18n/server";
import { requireAdminPage } from "@/lib/services/auth";
import { bookingSchemaReady, getPaymentSettings } from "@/lib/services/booking";
import { getBookingContext } from "@/lib/services/booking-context";

/** Full admins add a student or parent by hand (same checks as the public form). */
export default async function AddStudentPage(props: PageProps<"/admin/students/new">) {
  await requireAdminPage();
  const { locale, t } = await getI18n();
  const a = t.admin.add;
  const parent = (await props.searchParams).as === "parent";
  const back = (
    <Link href="/admin/students" className="inline-flex min-h-11 items-center gap-2 font-display uppercase tracking-wide underline-offset-4 hover:underline">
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
  const [ctx, settings] = await Promise.all([getBookingContext(null), getPaymentSettings()]);
  const anyOpen = parent ? ctx.options.summitOpen : ctx.options.summitOpen || ctx.options.workshopOpen;

  return (
    <div className="space-y-6">
      {back}
      <div>
        <h2 className="font-display text-3xl font-bold uppercase">{a.title}</h2>
        <p className="mt-2 max-w-2xl text-ink/80">{a.intro}</p>
      </div>
      <Card className="p-5 shadow-brutal-sm sm:p-8">
        <AudienceTabs t={t} audience={parent ? "parent" : "student"} base="/admin/students/new" labels={{ student: a.tabStudent, parent: a.tabParent, nav: a.tabsLabel }} />
        {anyOpen ? null : (
          <Alert tone="warning" className="mb-8">
            {a.closedNote}
          </Alert>
        )}
        <BookingForm
          key={parent ? "parent" : "student"}
          t={t}
          locale={locale}
          days={toBookingDays(ctx, t, locale)}
          faculties={toFacultyOptions(ctx, locale)}
          packages={ctx.packages}
          held={ctx.heldSelection}
          options={ctx.options}
          holdHours={settings.hold_hours}
          audience={parent ? "parent" : "student"}
          mode="admin"
        />
      </Card>
    </div>
  );
}
