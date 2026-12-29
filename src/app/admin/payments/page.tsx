import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import Link from "next/link";
import { OrderReviewCard, PaymentSettingsForm, PricesForm, StaffBusPriceForm, type ReviewOrder } from "@/components/admin/payments-manager";
import { Button } from "@/components/ui/button";
import { Alert, Card } from "@/components/ui/card";
import { Input } from "@/components/ui/form-controls";
import { ORDER_STATUSES, type OrderStatus } from "@/lib/constants";
import { formatDateTime } from "@/lib/format";
import { fmt, type Dictionary } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";
import { authorize } from "@/lib/services/auth";
import {
  bookingSchemaReady,
  getPaymentSettings,
  getPaymentStats,
  getStaffBusPrice,
  listOrders,
  listPackages,
  type OrderRow,
} from "@/lib/services/booking";
import { orderFilterSchema } from "@/lib/validation";
import { cn } from "@/lib/utils";

function daysText(o: OrderRow, t: Dictionary) {
  const parts: string[] = [];
  if (o.includes_workshop) parts.push(o.workshop_bus ? `${t.days.workshop} + ${t.payment.withBus}` : t.days.workshop);
  if (o.includes_summit) parts.push(o.summit_bus ? `${t.days.summit} + ${t.payment.withBus}` : t.days.summit);
  return parts.join(" · ");
}

function qs(params: Record<string, string | number | undefined>) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : "";
}

/** Tabs, in the order an organiser works through them. */
const TABS: (OrderStatus | "all")[] = ["in_review", "awaiting_payment", "paid", "expired", "cancelled", "all"];

export default async function PaymentsPage(props: PageProps<"/admin/payments">) {
  // Defence in depth: the admin layout checks too, but pages render alongside it.
  // Payment approvers see the receipts queue; prices and InstaPay details stay admin-only.
  const viewer = await authorize("approver");
  if (!viewer) return null;
  const isAdmin = viewer.isAdmin;
  const { locale, t } = await getI18n();
  const p = t.admin.paymentsPage;
  if (!(await bookingSchemaReady())) return <Alert tone="warning">{p.schemaMissing}</Alert>;

  const raw = await props.searchParams;
  // Receipts to check first; "all" shows every booking.
  const statusParam = typeof raw.status === "string" ? raw.status : "in_review";
  const tab: OrderStatus | "all" = statusParam === "all" || (ORDER_STATUSES as readonly string[]).includes(statusParam) ? (statusParam as OrderStatus | "all") : "in_review";
  const filters = orderFilterSchema.parse({ ...raw, status: tab === "all" ? undefined : tab });

  const [{ rows, total, pages }, stats, settings, packages, staffBusPrice] = await Promise.all([
    listOrders(filters),
    getPaymentStats(),
    getPaymentSettings(),
    listPackages(),
    isAdmin ? getStaffBusPrice() : null,
  ]);

  const orders: ReviewOrder[] = rows.map((o) => ({
    id: o.order_id,
    status: o.status,
    amount: o.amount_egp,
    promo: o.promo_code ? { code: o.promo_code, discount: o.discount_egp ?? 0 } : null,
    daysText: daysText(o, t),
    fullName: o.full_name,
    email: o.email,
    phone: o.phone,
    // Parents and staff have no school: label them instead.
    school: o.attendee_type === "parent" ? t.parent.badge : o.attendee_type === "staff" ? t.staffTicket.badge : (o.school_name ?? "—"),
    reference: o.reference,
    bookedText: formatDateTime(o.created_at, locale),
    holdText: o.hold_expires_at ? formatDateTime(o.hold_expires_at, locale) : null,
    receiptText: o.receipt_uploaded_at ? fmt(t.payment.receiptSent, { time: formatDateTime(o.receipt_uploaded_at, locale) }) : null,
    hasReceipt: Boolean(o.receipt_path),
    payerNote: o.payer_note,
    reviewNote: o.review_note,
  }));
  const count = (s: OrderStatus | "all") =>
    !stats ? null : s === "in_review" ? stats.in_review : s === "awaiting_payment" ? stats.awaiting_payment : s === "paid" ? stats.paid : null;

  return (
    <div className="space-y-8">
      <p className="max-w-3xl text-ink/80">{p.intro}</p>

      <nav aria-label={t.admin.payments} className="flex flex-wrap gap-2">
        {TABS.map((s) => {
          const n = count(s);
          return (
            <Link
              key={s}
              href={`/admin/payments${qs({ status: s === "in_review" ? undefined : s, q: filters.q })}`}
              aria-current={s === tab ? "page" : undefined}
              className={cn(
                "inline-flex min-h-10 items-center gap-2 rounded-xl border-2 border-ink px-4 font-display text-sm font-bold uppercase tracking-wide",
                s === tab ? "bg-ink text-blush" : "bg-white hover:bg-blush-50",
              )}
            >
              {s === "all" ? p.all : t.payment.statuses[s]}
              {n !== null ? <span className="ltr-iso rounded-full bg-amber px-2 text-ink tabular-nums">{n}</span> : null}
            </Link>
          );
        })}
      </nav>

      <form method="get" role="search" className="flex flex-wrap gap-2">
        {tab !== "in_review" ? <input type="hidden" name="status" value={tab} /> : null}
        <label className="relative block min-w-0 flex-1">
          <span className="sr-only">{p.search}</span>
          <Search aria-hidden className="pointer-events-none absolute start-3 top-3.5 size-5 text-ink/50" />
          <Input name="q" defaultValue={filters.q} placeholder={p.search} className="ps-10 shadow-none" />
        </label>
        <Button type="submit" variant="dark">
          {t.admin.apply}
        </Button>
      </form>

      {orders.length === 0 ? (
        <Card className="p-8 text-center shadow-brutal-sm">
          <p className="font-display text-xl uppercase">{p.empty}</p>
        </Card>
      ) : (
        <ul className="space-y-4" aria-label={fmt(t.admin.total, { count: total })}>
          {orders.map((o) => (
            <li key={o.id}>
              <OrderReviewCard t={t} locale={locale} order={o} holdHours={settings.hold_hours} canCancel={isAdmin} />
            </li>
          ))}
        </ul>
      )}

      {pages > 1 ? (
        <nav aria-label="Pagination" className="flex items-center justify-between gap-3">
          {filters.page > 1 ? (
            <Button asChild size="sm" variant="outline">
              <Link href={`/admin/payments${qs({ status: tab === "in_review" ? undefined : tab, q: filters.q, page: filters.page - 1 })}`} rel="prev">
                <ChevronLeft aria-hidden className="rtl:rotate-180" />
                {t.admin.prev}
              </Link>
            </Button>
          ) : (
            <span />
          )}
          <span className="text-sm">{fmt(t.admin.page, { page: filters.page, pages })}</span>
          {filters.page < pages ? (
            <Button asChild size="sm" variant="outline">
              <Link href={`/admin/payments${qs({ status: tab === "in_review" ? undefined : tab, q: filters.q, page: filters.page + 1 })}`} rel="next">
                {t.admin.next}
                <ChevronRight aria-hidden className="rtl:rotate-180" />
              </Link>
            </Button>
          ) : (
            <span />
          )}
        </nav>
      ) : null}

      {isAdmin ? (
        <>
      <PaymentSettingsForm
        t={t}
        initial={{
          instapay_address: settings.instapay_address ?? "",
          account_name: settings.account_name ?? "",
          phone: settings.phone ?? "",
          notes_en: settings.notes_en ?? "",
          notes_ar: settings.notes_ar ?? "",
          hold_hours: String(settings.hold_hours),
          payment_link: settings.payment_link ?? "",
        }}
      />
      <PricesForm t={t} locale={locale} packages={packages} />
      {staffBusPrice !== null ? <StaffBusPriceForm t={t} price={staffBusPrice} /> : null}
        </>
      ) : null}
    </div>
  );
}
