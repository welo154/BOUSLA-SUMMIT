import { notFound } from "next/navigation";
import { AudienceTabs } from "@/components/student/audience-tabs";
import { BookingForm, type BookingDay } from "@/components/student/booking-form";
import { StaffCodeLink } from "@/components/student/staff-code-link";
import { StaffRegisterForm } from "@/components/student/staff-register-form";
import { SAMPLE_FACULTIES, SAMPLE_PACKAGES, SAMPLE_POINTS } from "../samples";
import { NOTHING } from "@/lib/pricing";
import { AuthPanel } from "@/components/site/page-shell";
import { Alert } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";

/**
 * DEVELOPMENT-ONLY fixture used by Playwright to test the booking form
 * (days, faculty, buses, price summary) without a Supabase backend. Submitting
 * fails safely because no backend is configured. 404 in production.
 */
export default async function RegisterPreviewPage(props: PageProps<"/dev/register-preview">) {
  if (process.env.NODE_ENV === "production") notFound();
  const { day, signed_in, result, shot, as, promo } = await props.searchParams;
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
      venueText: t.common.tba,
      bookable: true,
      unavailable: null,
      points: SAMPLE_POINTS,
    },
  ];
  if (as === "staff") {
    return (
      <AuthPanel wide title={t.staffTicket.title} intro={t.staffTicket.intro} sticker="pencil">
        <StaffRegisterForm
          t={t}
          locale={locale}
          day={days[0]}
          faculties={SAMPLE_FACULTIES}
          holdHours={48}
          guest={guest}
          initialCode={typeof promo === "string" ? promo : ""}
          previewCodes={{ "STAFF-50": 50, "STAFF-FREE": 0 }}
          previewResult={
            result === "done" || result === "done_pay"
              ? { ok: true, orderStatus: result === "done" ? "paid" : "awaiting_payment", signedIn: false, email: "omar@example.com" }
              : result === "used_up"
                ? { ok: false, formError: "promo", fieldErrors: { promoCode: "promo_used_up" } }
                : undefined
          }
        />
      </AuthPanel>
    );
  }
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
      <StaffCodeLink t={t} href="/dev/register-preview?as=staff" />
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
