import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { InstallAppCard } from "@/components/pwa/install-app";
import { DashboardTicketSection } from "@/components/student/dashboard-view";
import { PaymentPanel } from "@/components/student/payment-panel";
import { Alert } from "@/components/ui/card";
import { formatEventDate } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { fmt } from "@/lib/i18n";

/**
 * DEVELOPMENT-ONLY fixture used by Playwright to test the ticket layout, PNG
 * export and print styles without a Supabase backend. Returns 404 in
 * production builds. The QR encodes a fixed, non-functional sample value.
 */
const PAY_LINK = "https://ipn.eg/S/bousla.tajan/instapay/65XG5c";

export default async function TicketPreviewPage(props: PageProps<"/dev/ticket-preview">) {
  if (process.env.NODE_ENV === "production") notFound();
  const { locale, t } = await getI18n();
  const { name, variant } = await props.searchParams;
  const ar = locale === "ar";
  // ?variant=two-days : paid workshop + summit on one QR; ?variant=pending : waiting for payment.
  // Far enough ahead that the countdown never reaches zero in tests.
  const holdUntil = "2099-01-01T00:00:00.000Z";
  const twoDays = variant === "two-days" || variant === "pending";
  const pending = variant === "pending";
  // ?variant=parent : a parent's summit ticket.
  const parent = variant === "parent";
  // ?variant=staff : a staff member's free workshop ticket.
  const staff = variant === "staff";
  const workshopDate = formatEventDate("2027-01-30T07:30:00.000Z", locale, true) ?? "";
  const summitDate = formatEventDate("2027-02-05T12:00:00.000Z", locale, true) ?? "";
  const days = twoDays
    ? [
        {
          key: "workshop",
          title: t.days.workshop,
          dateText: workshopDate,
          venueText: ar ? "جامعة هيرتفوردشاير" : "University of Hertfordshire",
          detail: `${t.dashboard.faculty}: ${ar ? "الهندسة" : "Engineering"}`,
          transportText: ar ? "المعادي" : "Maadi",
          note: pending ? t.dashboard.dayPending : null,
        },
        {
          key: "summit",
          title: t.days.summit,
          dateText: summitDate,
          venueText: t.common.tba,
          transportText: t.transport.ownTransport,
          note: pending ? t.dashboard.dayPending : null,
        },
      ]
    : null;
  const payload = "BSL1:DEVPREVIEW-not-a-real-ticket-xxxxxxxxxx";
  const opts = { errorCorrectionLevel: "M" as const, margin: 2, color: { dark: "#1a0066", light: "#ffffff" } };
  const qr = {
    svg: await QRCode.toString(payload, { ...opts, type: "svg" }),
    pngDataUrl: await QRCode.toDataURL(payload, { ...opts, width: 720 }),
  };
  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <Alert tone="warning" className="no-print mb-8">
        Development preview — sample data, not a real ticket.
      </Alert>
      <DashboardTicketSection
        t={t}
        holderName={typeof name === "string" ? name : parent ? (ar ? "هدى علي" : "Hoda Ali") : ar ? "منى أحمد عبد الرحمن" : "Mona Ahmed"}
        reference="BSL-7KQ4-M2XD"
        parentOf={parent ? fmt(t.parent.parentOf, { name: ar ? "منى أحمد" : "Mona Ahmed" }) : null}
        staff={staff}
        status={pending ? "pending_payment" : "active"}
        qr={pending ? null : qr}
        days={days}
        sideTop={
          pending ? (
            <PaymentPanel
              t={t}
              locale={locale}
              amount={350}
              status="awaiting_payment"
              orderText={`${t.days.workshop} + ${t.payment.withBus} · ${t.days.summit}`}
              holdExpiresAt={holdUntil}
              holdText="14 Dec, 10:00"
              receiptSentText={null}
              reviewNote={null}
              instapay={{
                address: "bousla@instapay",
                accountName: "Bousla Events",
                phone: null,
                note: null,
                link: PAY_LINK,
                linkQrSvg: await QRCode.toString(PAY_LINK, { type: "svg", margin: 1, color: { dark: "#1a0066", light: "#ffffff" } }),
              }}
            />
          ) : null
        }
        eventTitle={staff ? t.days.workshop : twoDays ? t.days.both : locale === "ar" ? "قمة بوصلة" : "Bousla Summit"}
        dateText={formatEventDate("2027-02-04T22:00:00.000Z", locale, false) ?? ""}
        venueText={t.common.tba}
        checkedInText={null}
        transportText={locale === "ar" ? "مدينة نصر · 7:30 ص" : "Nasr City · 7:30 am"}
        canResend={false}
        places={[
          ...(twoDays
            ? [
                {
                  key: "workshop",
                  title: fmt(t.dashboard.venueFor, { day: t.days.workshop }),
                  venueText: ar ? "جامعة هيرتفوردشاير" : "University of Hertfordshire",
                  address: null,
                  links: { map: "https://www.google.com/maps/search/?api=1&query=UH", directions: "https://www.google.com/maps/dir/?api=1&destination=UH" },
                },
              ]
            : []),
          { key: "summit", title: fmt(t.dashboard.venueFor, { day: t.days.summit }), venueText: t.common.tba, address: t.venue.mapTba, links: null },
        ]}
      />
      <InstallAppCard t={t.pwa} className="mt-12 max-w-2xl" />
    </div>
  );
}
