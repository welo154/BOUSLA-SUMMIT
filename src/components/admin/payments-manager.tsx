"use client";

import { AlertTriangle, Check, ExternalLink, ImageOff, RotateCcw, SearchCheck, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  reviewOrderAction,
  savePaymentSettingsAction,
  savePricesAction,
  type AdminActionState,
} from "@/app/actions/admin";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/form-controls";
import { PAYMENT_REASONS, type Locale, type OrderStatus, type PaymentReason } from "@/lib/constants";
import { fmt, type Dictionary } from "@/lib/i18n";
import { formatEgp, PACKAGE_ORDER, type TicketPackage } from "@/lib/pricing";
import { cn } from "@/lib/utils";
import { outcomeMessage } from "./ticket-controls";

export interface ReviewOrder {
  id: string;
  status: OrderStatus;
  amount: number;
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
  /** Transfer details the student typed (null before the 15 Dec upgrade). */
  instapayReference?: string | null;
  paidAmount?: number | null;
  payerName?: string | null;
  payerAccount?: string | null;
  reviewReason?: PaymentReason | null;
  /** Found on an earlier transfer of a short payment (top-up). */
  topUpReceived?: number | null;
  warnings?: string[];
  history?: { id: string; text: string; current: boolean }[];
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

/**
 * One booking with its receipt, the student's transfer details, warnings and
 * the approve (reviewer types what the account shows) / send back (reason) /
 * cancel controls.
 */
export function OrderReviewCard({ t, locale, order, holdHours }: { t: Dictionary; locale: Locale; order: ReviewOrder; holdHours: number }) {
  const { pending, state, setState, run } = useRun();
  const [mode, setMode] = useState<"idle" | "approve" | "reject">("idle");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState<PaymentReason | "">("");
  const [checkAmount, setCheckAmount] = useState("");
  const [checkTail, setCheckTail] = useState("");
  const p = t.admin.paymentsPage;
  const v = t.validation as Record<string, string>;
  const open = order.status === "awaiting_payment" || order.status === "in_review";
  const receiptUrl = `/api/admin/receipts/${order.id}`;
  const hasRef = Boolean(order.instapayReference);
  const fe = state.outcome === "invalid" ? (state.fieldErrors ?? {}) : {};
  const err = (k: string) => (fe[k] ? (v[fe[k]] ?? t.common.genericError) : undefined);
  const message =
    state.outcome === "approved"
      ? { tone: "success" as const, text: p.approved }
      : state.outcome === "rejected"
        ? { tone: "success" as const, text: fmt(p.rejected, { hours: holdHours }) }
        : state.outcome === "cancelled"
          ? { tone: "success" as const, text: p.cancelled }
          : state.outcome === "invalid"
            ? null
            : outcomeMessage(t, state);
  const reset = (m: typeof mode) => {
    setMode(m);
    setState({ outcome: null });
  };
  const done = (r: AdminActionState) => {
    if (r.outcome === "approved" || r.outcome === "rejected" || r.outcome === "cancelled") {
      setMode("idle");
      setNote("");
      setReason("");
      setCheckAmount("");
      setCheckTail("");
    }
  };
  const id = (k: string) => `${k}-${order.id}`;
  const rows: [string, string, boolean?][] = [
    ...(order.instapayReference ? ([[p.instapayReference, order.instapayReference, true]] as [string, string, boolean][]) : []),
    ...(order.paidAmount != null ? ([[p.paidAmount, formatEgp(order.paidAmount, locale)]] as [string, string][]) : []),
    ...(order.payerName ? ([[p.payer, order.payerName]] as [string, string][]) : []),
    ...(order.payerAccount ? ([[p.payerAccount, order.payerAccount]] as [string, string][]) : []),
    ...(order.payerNote ? ([[p.paidFrom, order.payerNote]] as [string, string][]) : []),
  ];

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
          </dl>

          {rows.length ? (
            <div className="rounded-xl border-2 border-dashed border-ink/30 p-3" data-testid="order-transfer">
              <p className="font-display text-xs uppercase tracking-[0.2em] text-plum">{p.transfer}</p>
              <dl className="mt-1.5 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
                {rows.map(([k, val, mono]) => (
                  <div key={k} className="min-w-0">
                    <dt className="font-semibold text-ink/60">{k}</dt>
                    <dd className={cn("break-all", mono ? "ltr-iso font-mono text-lg font-bold tracking-wider" : "")} dir="auto">
                      {val}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}

          {order.warnings?.length ? (
            <ul className="space-y-1.5" data-testid="order-warnings">
              {order.warnings.map((w) => (
                <li key={w} className="flex items-start gap-2 rounded-lg bg-warning-bg px-3 py-2 text-sm font-semibold text-warning">
                  <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {w}
                </li>
              ))}
            </ul>
          ) : null}

          {order.holdText && open ? <p className="text-sm text-ink/70">{fmt(p.holdUntil, { time: order.holdText })}</p> : null}
          {order.reviewReason && order.reviewReason !== "duplicate" ? (
            <p className="text-sm text-ink/70">{fmt(p.sentBackFor, { reason: p.reasons[order.reviewReason] })}</p>
          ) : null}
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
          {order.history && order.history.length > 1 ? (
            <details className="mt-2 text-sm" data-testid="order-history">
              <summary className="cursor-pointer font-semibold text-plum">{fmt(p.history, { count: order.history.length })}</summary>
              <ul className="mt-1 space-y-1">
                {order.history.map((h) => (
                  <li key={h.id}>
                    <a
                      href={`${receiptUrl}?r=${h.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline-offset-4 hover:underline"
                    >
                      {h.text}
                    </a>
                    {h.current ? <span className="ms-1 text-xs text-ink/60">({p.historyCurrent})</span> : null}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      </div>
      {message ? (
        <Alert tone={message.tone} live className="mt-4">
          {message.text}
        </Alert>
      ) : null}
      {open ? (
        <div className="mt-4 space-y-3 border-t-2 border-dashed border-ink/20 pt-4">
          {mode === "approve" ? (
            <form
              className="space-y-3 rounded-xl border-2 border-success/50 bg-success-bg/40 p-4"
              data-testid="approve-form"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                run(
                  () =>
                    reviewOrderAction({
                      orderId: order.id,
                      action: "approve",
                      checkAmount,
                      checkTail: hasRef ? checkTail : undefined,
                      note: note || undefined,
                    }),
                  done,
                );
              }}
            >
              <div>
                <p className="flex items-center gap-2 font-display text-base font-bold uppercase">
                  <SearchCheck aria-hidden className="size-5" />
                  {p.checkTitle}
                </p>
                <p className="text-sm text-ink/75">{p.checkIntro}</p>
              </div>
              {order.topUpReceived ? (
                <p className="text-sm font-semibold">
                  {fmt(p.warnings.topUp, { received: formatEgp(order.topUpReceived, locale) })}
                </p>
              ) : null}
              <div className="grid gap-3 sm:grid-cols-2">
                <Field id={id("check-amount")} label={p.checkAmount} error={err("checkAmount")}>
                  <Input
                    id={id("check-amount")}
                    value={checkAmount}
                    onChange={(e) => setCheckAmount(e.target.value)}
                    inputMode="numeric"
                    autoComplete="off"
                    dir="ltr"
                    className="ltr-iso shadow-none"
                    data-testid="check-amount"
                  />
                </Field>
                {hasRef ? (
                  <Field id={id("check-tail")} label={p.checkTail} error={err("checkTail")}>
                    <Input
                      id={id("check-tail")}
                      value={checkTail}
                      onChange={(e) => setCheckTail(e.target.value)}
                      maxLength={6}
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      dir="ltr"
                      className="ltr-iso font-mono uppercase tracking-widest shadow-none"
                      data-testid="check-tail"
                    />
                  </Field>
                ) : null}
              </div>
              {!hasRef ? (
                <Field id={id("check-note")} label={p.checkNote} error={err("note")}>
                  <Textarea
                    id={id("check-note")}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={p.checkNotePlaceholder}
                    maxLength={300}
                    rows={2}
                    className="shadow-none"
                  />
                </Field>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" variant="success" disabled={pending} data-testid="approve-submit">
                  <Check aria-hidden />
                  {fmt(p.approveAmount, { amount: formatEgp(order.amount, locale) })}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => reset("idle")}>
                  {t.common.cancel}
                </Button>
              </div>
            </form>
          ) : null}

          {mode === "reject" ? (
            <form
              className="space-y-3 rounded-xl border-2 border-ink/30 p-4"
              data-testid="reject-form"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                if (reason === "duplicate") {
                  run(() => reviewOrderAction({ orderId: order.id, action: "cancel", reason, note: note || undefined }), done);
                  return;
                }
                run(
                  () =>
                    reviewOrderAction({
                      orderId: order.id,
                      action: "reject",
                      reason: reason || undefined,
                      note: note || undefined,
                      checkAmount: reason === "amount_short" ? checkAmount : undefined,
                    }),
                  done,
                );
              }}
            >
              <Field id={id("reason")} label={p.reason} error={err("reason")}>
                <Select
                  id={id("reason")}
                  value={reason}
                  onChange={(e) => setReason(e.target.value as PaymentReason | "")}
                  className="shadow-none"
                  data-testid="reject-reason"
                >
                  <option value="">{p.reasonPick}</option>
                  {PAYMENT_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {p.reasons[r]}
                    </option>
                  ))}
                </Select>
              </Field>
              {reason === "amount_short" ? (
                <Field id={id("received")} label={p.receivedAmount} error={err("checkAmount")}>
                  <Input
                    id={id("received")}
                    value={checkAmount}
                    onChange={(e) => setCheckAmount(e.target.value)}
                    inputMode="numeric"
                    dir="ltr"
                    className="ltr-iso shadow-none"
                    data-testid="reject-received"
                  />
                </Field>
              ) : null}
              <Field id={id("note")} label={reason === "other" ? p.note : p.noteOptional} error={err("note")}>
                <Textarea
                  id={id("note")}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={p.notePlaceholder}
                  maxLength={300}
                  rows={2}
                  className="shadow-none"
                />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="submit"
                  size="sm"
                  variant={reason === "duplicate" ? "danger" : "dark"}
                  disabled={pending || !reason}
                  data-testid="reject-submit"
                >
                  {reason === "duplicate" ? <X aria-hidden /> : <RotateCcw aria-hidden />}
                  {reason === "duplicate" ? p.cancelOrder : p.reject}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => reset("idle")}>
                  {t.common.cancel}
                </Button>
              </div>
            </form>
          ) : null}

          {mode === "idle" ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="success" disabled={pending} onClick={() => reset("approve")} data-testid="approve-order">
                <SearchCheck aria-hidden />
                {p.approve}
              </Button>
              {order.status === "in_review" ? (
                <Button size="sm" variant="outline" disabled={pending} onClick={() => reset("reject")} data-testid="reject-order">
                  <RotateCcw aria-hidden />
                  {p.reject}
                </Button>
              ) : null}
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
            </div>
          ) : null}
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
