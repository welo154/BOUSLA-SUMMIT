import { notFound } from "next/navigation";
import { OrderReviewCard, type ReviewOrder } from "@/components/admin/payments-manager";
import { PaymentPanel, type PaymentPanelProps } from "@/components/student/payment-panel";
import { Alert } from "@/components/ui/card";
import { fmt } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";
import { formatEgp } from "@/lib/pricing";

/**
 * DEVELOPMENT-ONLY harness for the InstaPay payment checks, used by Playwright
 * without a Supabase backend. 404 in production.
 *   ?view=upload     the student's upload form
 *   ?view=review     after uploading (what they sent)
 *   ?view=short      sent back: part of the amount is missing
 *   ?view=not-found  sent back: transfer not found
 *   ?view=admin      review cards (clean, with warnings, uploaded before references)
 */
export default async function PaymentPreviewPage(props: PageProps<"/dev/payment-preview">) {
  if (process.env.NODE_ENV === "production") notFound();
  const { locale, t } = await getI18n();
  const { view } = await props.searchParams;
  const ar = locale === "ar";
  const p = t.admin.paymentsPage;

  if (view === "admin") {
    const base = {
      status: "in_review" as const,
      amount: 350,
      daysText: `${t.days.workshop} + ${t.payment.withBus} · ${t.days.summit}`,
      email: "student@example.com",
      phone: "01012345678",
      school: ar ? "مدرسة النيل" : "Nile School",
      bookedText: "14 Dec, 09:12",
      holdText: null,
      receiptText: fmt(t.payment.receiptSent, { time: "14 Dec, 10:40" }),
      hasReceipt: false,
      payerNote: null,
      reviewNote: null,
    };
    const orders: ReviewOrder[] = [
      {
        ...base,
        id: "0b9f3d1c-6a3e-4b4e-9b8e-2f3c4d5e6f71",
        fullName: ar ? "منى أحمد" : "Mona Ahmed",
        reference: "BSL-7KQ4-M2XD",
        instapayReference: "AB12C3456789",
        paidAmount: 350,
        payerName: ar ? "أحمد عبد الرحمن" : "Ahmed Abdelrahman",
        payerAccount: "ahmed.a@instapay",
        warnings: [],
        history: [],
      },
      {
        ...base,
        id: "0b9f3d1c-6a3e-4b4e-9b8e-2f3c4d5e6f72",
        fullName: ar ? "يوسف خالد" : "Youssef Khaled",
        reference: "BSL-9PLM-3RTA",
        instapayReference: "AB12C3456789",
        paidAmount: 300,
        payerName: ar ? "يوسف خالد" : "Youssef Khaled",
        warnings: [
          fmt(p.warnings.referenceUsed, { count: 1 }),
          fmt(p.warnings.sameImage, { count: 1 }),
          fmt(p.warnings.amountLow, { paid: formatEgp(300, locale), amount: formatEgp(350, locale) }),
        ],
        history: [
          { id: "0b9f3d1c-6a3e-4b4e-9b8e-2f3c4d5e6f81", text: `${fmt(p.historyItem, { time: "14 Dec, 10:40" })} · AB12C3456789`, current: true },
          { id: "0b9f3d1c-6a3e-4b4e-9b8e-2f3c4d5e6f82", text: `${fmt(p.historyItem, { time: "14 Dec, 09:58" })} · XY77001122`, current: false },
        ],
      },
      {
        ...base,
        id: "0b9f3d1c-6a3e-4b4e-9b8e-2f3c4d5e6f73",
        fullName: ar ? "سلمى حسن" : "Salma Hassan",
        reference: "BSL-2WQE-8HJK",
        payerNote: "01198765432",
        warnings: [p.warnings.noReference],
        history: [],
      },
    ];
    return (
      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <Alert tone="warning" className="mb-8">
          Development preview — sample bookings, actions don’t work here.
        </Alert>
        <p className="mb-6 max-w-3xl text-ink/80">{p.intro}</p>
        <ul className="space-y-4">
          {orders.map((o) => (
            <li key={o.id}>
              <OrderReviewCard t={t} locale={locale} order={o} holdHours={48} />
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const panel: PaymentPanelProps = {
    t,
    locale,
    amount: 350,
    status: "awaiting_payment",
    orderText: `${t.days.workshop} + ${t.payment.withBus} · ${t.days.summit}`,
    // 40 hours from now, so the countdown reads like a real hold.
    // eslint-disable-next-line react-hooks/purity -- dev preview: a fresh deadline per request is the point
    holdExpiresAt: new Date(Date.now() + 40 * 3_600_000).toISOString(),
    holdText: "16 Dec, 10:00",
    receiptSentText: null,
    reviewNote: null,
    instapay: { address: "bousla@instapay", accountName: "Bousla Events", phone: null, note: null, link: null, linkQrSvg: null },
  };
  const sent = { reference: "AB12C3456789", amount: 350, payerName: ar ? "أحمد عبد الرحمن" : "Ahmed Abdelrahman", payerAccount: null };
  const props2: PaymentPanelProps =
    view === "review"
      ? { ...panel, status: "in_review", holdExpiresAt: null, holdText: null, receiptSentText: "15 Dec, 10:42", sent }
      : view === "short"
        ? { ...panel, reviewReason: "amount_short", verifiedAmount: 300, sent: { ...sent, amount: 300 } }
        : view === "not-found"
          ? { ...panel, reviewReason: "not_found", sent: { ...sent, reference: "AB12C3456798" } }
          : panel;
  return (
    <div className="mx-auto max-w-xl px-4 py-10 sm:px-6">
      <Alert tone="warning" className="mb-8">
        Development preview — sample booking.
      </Alert>
      <PaymentPanel {...props2} />
    </div>
  );
}
