"use client";

import { Check, ExternalLink, ImageOff, RotateCcw, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  reviewOrderAction,
  savePaymentSettingsAction,
  savePricesAction,
  saveStaffBusPriceAction,
  type AdminActionState,
} from "@/app/actions/admin";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field, Input, Textarea } from "@/components/ui/form-controls";
import type { Locale, OrderStatus } from "@/lib/constants";
import { fmt, type Dictionary } from "@/lib/i18n";
import { formatEgp, PACKAGE_ORDER, type TicketPackage } from "@/lib/pricing";
import { outcomeMessage } from "./ticket-controls";

export interface ReviewOrder {
  id: string;
  status: OrderStatus;
  amount: number;
  /** School promo code used, with what it took off. */
  promo?: { code: string; discount: number } | null;
  daysText: string;
  fullName: string;
  email: string;
  phone: string | null;
  school: string;
  reference: string | null;
  bookedText: string;
  holdText: string | null;
  receiptText: string | null;
  hasReceipt: boolean;
  payerNote: string | null;
  reviewNote: string | null;
}

const STATUS_TONE: Record<OrderStatus, "active" | "pending_payment" | "neutral" | "revoked" | "cancelled"> = {
  awaiting_payment: "pending_payment",
  in_review: "neutral",
  paid: "active",
  expired: "cancelled",
  cancelled: "cancelled",
};

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<AdminActionState>({ outcome: null });
  const run = (fn: () => Promise<AdminActionState>, onDone?: (r: AdminActionState) => void) =>
    start(async () => {
      try {
        const r = await fn();
        setState(r);
        onDone?.(r);
        router.refresh();
      } catch {
        setState({ outcome: "error" });
      }
    });
  return { pending, state, setState, run };
}

/** One booking with its receipt and the approve / send back / cancel controls. */
export function OrderReviewCard({
  t,
  locale,
  order,
  holdHours,
  canCancel = true,
}: {
  t: Dictionary;
  locale: Locale;
  order: ReviewOrder;
  holdHours: number;
  /** Cancelling a booking is for admins; payment approvers only approve or send back. */
  canCancel?: boolean;
}) {
  const { pending, state, run } = useRun();
  const [note, setNote] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const p = t.admin.paymentsPage;
  const open = order.status === "awaiting_payment" || order.status === "in_review";
  const receiptUrl = `/api/admin/receipts/${order.id}`;

  const message =
    state.outcome === "approved"
      ? { tone: "success" as const, text: p.approved }
      : state.outcome === "rejected"
        ? { tone: "success" as const, text: fmt(p.rejected, { hours: holdHours }) }
        : state.outcome === "cancelled"
          ? { tone: "success" as const, text: p.cancelled }
          : state.outcome === "invalid" && state.fieldErrors?.note
            ? { tone: "danger" as const, text: (t.validation as Record<string, string>)[state.fieldErrors.note] ?? t.common.genericError }
            : outcomeMessage(t, state);

  return (
    <Card className="p-5 shadow-brutal-sm" data-testid="order-card">
      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_14rem]">
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-display text-xl font-bold uppercase" dir="auto">
              {order.fullName}
            </p>
            <Badge tone={STATUS_TONE[order.status]}>{t.payment.statuses[order.status]}</Badge>
          </div>
          <p className="ltr-iso text-sm text-ink/70">
            {order.email}
            {order.phone ? ` · ${order.phone}` : ""}
          </p>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
            <div>
              <dt className="font-semibold text-ink/60">{p.amount}</dt>
              <dd className="ltr-iso font-display text-2xl font-bold">{formatEgp(order.amount, locale)}</dd>
              {order.promo ? (
                <dd className="text-xs font-semibold text-violet" data-testid="order-promo">
                  <span dir="ltr">{fmt(p.promoUsed, { code: order.promo.code, amount: formatEgp(order.promo.discount, locale) })}</span>
                </dd>
              ) : null}
            </div>
            <div className="col-span-2">
              <dt className="font-semibold text-ink/60">{p.days}</dt>
              <dd>{order.daysText}</dd>
            </div>
            <div>
              <dt className="font-semibold text-ink/60">{p.booked}</dt>
              <dd>{order.bookedText}</dd>
            </div>
            {order.reference ? (
              <div>
                <dt className="font-semibold text-ink/60">{t.admin.columns.reference}</dt>
                <dd className="ltr-iso font-mono">{order.reference}</dd>
              </div>
            ) : null}
            <div>
              <dt className="font-semibold text-ink/60">{t.admin.columns.school}</dt>
              <dd dir="auto">{order.school}</dd>
            </div>
            {order.payerNote ? (
              <div className="col-span-2 sm:col-span-3">
                <dt className="font-semibold text-ink/60">{p.paidFrom}</dt>
                <dd dir="auto">{order.payerNote}</dd>
              </div>
            ) : null}
          </dl>
          {order.holdText && open ? <p className="text-sm text-ink/70">{fmt(p.holdUntil, { time: order.holdText })}</p> : null}
          {order.reviewNote ? <p className="text-sm text-ink/70">{fmt(p.previousNote, { note: order.reviewNote })}</p> : null}
        </div>

        <div>
          <p className="mb-1 text-sm font-semibold text-ink/60">{p.receipt}</p>
          {order.hasReceipt ? (
            <a href={receiptUrl} target="_blank" rel="noopener noreferrer" className="group block">
              {/* eslint-disable-next-line @next/next/no-img-element -- private image streamed from our own API */}
              <img
                src={receiptUrl}
                alt={p.receipt}
                loading="lazy"
                className="max-h-64 w-full rounded-xl border-2 border-ink bg-blush-50 object-contain"
              />
              <span className="mt-1 inline-flex items-center gap-1 text-sm underline-offset-4 group-hover:underline">
                <ExternalLink aria-hidden className="size-4" />
                {p.openReceipt}
              </span>
              {order.receiptText ? <span className="block text-xs text-ink/60">{order.receiptText}</span> : null}
            </a>
          ) : (
            <p className="flex h-28 items-center justify-center gap-2 rounded-xl border-2 border-dashed border-ink/40 text-sm text-ink/60">
              <ImageOff aria-hidden className="size-5" />
              {p.noReceipt}
            </p>
          )}
        </div>
      </div>

      {message ? (
        <Alert tone={message.tone} live className="mt-4">
          {message.text}
        </Alert>
      ) : null}

      {open ? (
        <div className="mt-4 space-y-3 border-t-2 border-dashed border-ink/20 pt-4">
          {rejecting ? (
            <Field id={`note-${order.id}`} label={p.note}>
              <Textarea
                id={`note-${order.id}`}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={p.notePlaceholder}
                maxLength={300}
                rows={2}
                className="shadow-none"
              />
            </Field>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {!rejecting ? (
              <ConfirmDialog
                trigger={
                  <Button size="sm" variant="success" disabled={pending} data-testid="approve-order">
                    <Check aria-hidden />
                    {p.approve}
                  </Button>
                }
                title={fmt(p.confirmApprove, { amount: formatEgp(order.amount, locale) })}
                description={`${order.fullName} · ${order.daysText}`}
                confirmLabel={p.approve}
                cancelLabel={t.common.cancel}
                onConfirm={() => run(() => reviewOrderAction({ orderId: order.id, action: "approve" }))}
              />
            ) : null}
            {rejecting ? (
              <>
                <Button
                  size="sm"
                  variant="dark"
                  disabled={pending || note.trim().length === 0}
                  onClick={() =>
                    run(
                      () => reviewOrderAction({ orderId: order.id, action: "reject", note }),
                      (r) => {
                        if (r.outcome === "rejected") {
                          setRejecting(false);
                          setNote("");
                        }
                      },
                    )
                  }
                >
                  <RotateCcw aria-hidden />
                  {p.reject}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setRejecting(false)}>
                  {t.common.cancel}
                </Button>
              </>
            ) : (
              <Button size="sm" variant="outline" disabled={pending} onClick={() => setRejecting(true)}>
                <RotateCcw aria-hidden />
                {p.reject}
              </Button>
            )}
            {canCancel ? (
              <ConfirmDialog
                trigger={
                  <Button size="sm" variant="outline" disabled={pending}>
                    <X aria-hidden />
                    {p.cancelOrder}
                  </Button>
                }
                title={p.confirmCancel}
                description={`${order.fullName} · ${order.daysText}`}
                confirmLabel={p.cancelOrder}
                cancelLabel={t.common.cancel}
                tone="danger"
                onConfirm={() => run(() => reviewOrderAction({ orderId: order.id, action: "cancel" }))}
              />
            ) : null}
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function errorText(t: Dictionary, key: string | undefined) {
  return key ? ((t.validation as Record<string, string>)[key] ?? key) : undefined;
}

/** InstaPay details shown to students on the payment panel. */
export function PaymentSettingsForm({
  t,
  initial,
}: {
  t: Dictionary;
  initial: {
    instapay_address: string;
    account_name: string;
    phone: string;
    notes_en: string;
    notes_ar: string;
    hold_hours: string;
    payment_link: string;
  };
}) {
  const { pending, state, run } = useRun();
  const [v, setV] = useState(initial);
  const p = t.admin.paymentsPage;
  const fields = ["instapay_address", "payment_link", "account_name", "phone", "notes_en", "notes_ar", "hold_hours"] as const;
  const message = state.outcome === "updated" ? { tone: "success" as const, text: p.saved } : state.outcome === "invalid" ? null : outcomeMessage(t, state);
  return (
    <Card className="p-5 shadow-brutal-sm">
      <h2 className="mb-4 font-display text-2xl font-bold uppercase">{p.settingsTitle}</h2>
      <form
        className="grid gap-4 sm:grid-cols-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          run(() => savePaymentSettingsAction(v));
        }}
      >
        {fields.map((k) => (
          <Field key={k} id={`pay-${k}`} label={p[k]} error={errorText(t, state.fieldErrors?.[k])}>
            {k.startsWith("notes") ? (
              <Textarea
                id={`pay-${k}`}
                value={v[k]}
                onChange={(e) => setV({ ...v, [k]: e.target.value })}
                rows={2}
                maxLength={500}
                dir={k === "notes_ar" ? "rtl" : "ltr"}
                className="shadow-none"
              />
            ) : (
              <Input
                id={`pay-${k}`}
                value={v[k]}
                onChange={(e) => setV({ ...v, [k]: e.target.value })}
                inputMode={k === "hold_hours" || k === "phone" ? "numeric" : k === "payment_link" ? "url" : undefined}
                type={k === "payment_link" ? "url" : "text"}
                dir="ltr"
                className="shadow-none"
              />
            )}
          </Field>
        ))}
        <div className="sm:col-span-2 space-y-3">
          {message ? (
            <Alert tone={message.tone} live>
              {message.text}
            </Alert>
          ) : null}
          <Button type="submit" variant="dark" disabled={pending}>
            {pending ? t.common.saving : p.saveSettings}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** What staff pay for the workshop bus (their workshop ticket is free). */
export function StaffBusPriceForm({ t, price }: { t: Dictionary; price: number }) {
  const { pending, state, run } = useRun();
  const p = t.admin.paymentsPage;
  const [v, setV] = useState(String(price));
  const invalid = state.outcome === "invalid";
  const message = state.outcome === "updated" ? { tone: "success" as const, text: p.saved } : invalid ? null : outcomeMessage(t, state);
  return (
    <Card className="p-5 shadow-brutal-sm" data-testid="staff-bus-price">
      <h2 className="font-display text-2xl font-bold uppercase">{p.staffTitle}</h2>
      <p className="mb-4 mt-1 text-sm text-ink/70">{p.staffIntro}</p>
      <form
        className="space-y-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          run(() => saveStaffBusPriceAction(v));
        }}
      >
        <Field id="staff-bus-price" label={p.staffBus} error={invalid ? t.validation.invalid_number : undefined} className="max-w-xs">
          <Input
            id="staff-bus-price"
            value={v}
            onChange={(e) => setV(e.target.value)}
            inputMode="numeric"
            dir="ltr"
            className="shadow-none"
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? "staff-bus-price-error" : undefined}
          />
        </Field>
        {message ? (
          <Alert tone={message.tone} live>
            {message.text}
          </Alert>
        ) : null}
        <Button type="submit" variant="dark" disabled={pending}>
          {pending ? t.common.saving : p.staffSave}
        </Button>
      </form>
    </Card>
  );
}

/** The price matrix. Students adding a day later pay the difference. */
export function PricesForm({ t, locale, packages }: { t: Dictionary; locale: Locale; packages: TicketPackage[] }) {
  const { pending, state, run } = useRun();
  const p = t.admin.paymentsPage;
  const codes = PACKAGE_ORDER.filter((c) => packages.some((x) => x.code === c));
  const [v, setV] = useState<Record<string, string>>(
    Object.fromEntries(codes.map((c) => [c, String(packages.find((x) => x.code === c)?.price_egp ?? "")])),
  );
  const message = state.outcome === "updated" ? { tone: "success" as const, text: p.saved } : state.outcome === "invalid" ? { tone: "danger" as const, text: t.validation.invalid_number } : outcomeMessage(t, state);
  return (
    <Card className="p-5 shadow-brutal-sm">
      <h2 className="font-display text-2xl font-bold uppercase">{p.pricesTitle}</h2>
      <p className="mb-4 mt-1 text-sm text-ink/70">{p.pricesIntro}</p>
      <form
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          run(() => savePricesAction(v));
        }}
      >
        {codes.map((c) => (
          <Field key={c} id={`price-${c}`} label={p.packages[c]}>
            <Input
              id={`price-${c}`}
              value={v[c]}
              onChange={(e) => setV({ ...v, [c]: e.target.value })}
              inputMode="numeric"
              dir="ltr"
              className="shadow-none"
              aria-describedby={`price-${c}-hint`}
            />
            <span id={`price-${c}-hint`} className="sr-only">
              {formatEgp(Number(v[c]) || 0, locale)}
            </span>
          </Field>
        ))}
        <div className="space-y-3 sm:col-span-2 lg:col-span-4">
          {message ? (
            <Alert tone={message.tone} live>
              {message.text}
            </Alert>
          ) : null}
          <Button type="submit" variant="dark" disabled={pending}>
            {pending ? t.common.saving : p.savePrices}
          </Button>
        </div>
      </form>
    </Card>
  );
}
