"use client";

import { AlertTriangle, Check, Clock, Copy, ExternalLink, HelpCircle, Hourglass, ImageUp, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Alert, Card } from "@/components/ui/card";
import { Field, FieldError, Input } from "@/components/ui/form-controls";
import { RECEIPT_MAX_BYTES, type Locale, type OrderStatus, type PaymentReason } from "@/lib/constants";
import { fmt, type Dictionary } from "@/lib/i18n";
import { formatEgp } from "@/lib/pricing";
import { cn } from "@/lib/utils";
import { asciiDigits } from "@/lib/validation";

export interface PaymentPanelProps {
  t: Dictionary;
  locale: Locale;
  amount: number;
  status: Extract<OrderStatus, "awaiting_payment" | "in_review">;
  /** What the order covers, e.g. "Workshop day + bus · Bousla Summit". */
  orderText: string;
  holdExpiresAt: string | null;
  holdText: string | null;
  receiptSentText: string | null;
  reviewNote: string | null;
  /** Why the organisers sent the payment back (shown with what to do). */
  reviewReason?: PaymentReason | null;
  /** What arrived, for a short payment. */
  verifiedAmount?: number | null;
  /** Transfer details the student gave last time (prefilled when correcting). */
  sent?: { reference: string | null; amount: number | null; payerName: string | null; payerAccount: string | null };
  instapay: {
    address: string | null;
    accountName: string | null;
    phone: string | null;
    note: string | null;
    /** InstaPay "pay me" link (opens the app on a phone). */
    link?: string | null;
    /** QR code of the link as SVG markup, for paying from a computer. */
    linkQrSvg?: string | null;
  };
}

/** Shrinks big photos to a light JPEG before upload; returns the original when it can't. */
async function prepareImage(file: File): Promise<Blob> {
  if (file.size < 600_000 && file.type !== "image/heic") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

function useCountdown(iso: string | null) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!iso) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- start the clock on the client only
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [iso]);
  if (!iso || now === null) return null;
  return Math.max(0, Date.parse(iso) - now);
}

function formatLeft(ms: number, locale: Locale) {
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  if (locale === "ar") return h > 0 ? `${h} س ${m} د` : `${m} د`;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function CopyButton({ value, t }: { value: string; t: Dictionary }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          /* clipboard blocked: the value is visible to copy by hand */
        }
      }}
    >
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      <span aria-live="polite">{copied ? t.payment.copied : t.payment.copy}</span>
    </Button>
  );
}

/** A sketch of the InstaPay success screen showing where the reference number is (no real branding). */
function ReferenceGuide({ t, amountText }: { t: Dictionary; amountText: string }) {
  const g = t.payment.guide;
  const row = (label: string, value: string, highlight = false) => (
    <div
      className={cn(
        "flex items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-xs",
        highlight ? "border-2 border-dashed border-violet bg-amber/60 font-bold" : "text-ink/70",
      )}
    >
      <span>{label}</span>
      <span className="ltr-iso font-mono">{value}</span>
    </div>
  );
  return (
    <details className="group mt-2 rounded-xl border-2 border-ink/30 bg-blush-50 px-3 py-2" data-testid="reference-guide">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-plum">
        <HelpCircle aria-hidden className="size-4" />
        {t.payment.guideTitle}
      </summary>
      <figure className="mt-3 flex flex-col items-center gap-2 pb-1">
        <div aria-hidden className="w-56 rounded-[1.6rem] border-[3px] border-ink bg-white p-3 shadow-brutal-sm">
          <div className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-ink/20" />
          <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-success/15 text-success">
            <Check className="size-6" />
          </div>
          <p className="mt-1.5 text-center text-sm font-bold">{g.success}</p>
          <p className="ltr-iso mb-2 text-center font-display text-xl font-bold">{amountText}</p>
          <div className="space-y-1">
            {row(g.to, "•••@instapay")}
            {row(g.reference, "AB12C3456789", true)}
            {row(g.date, "15/12 10:42")}
          </div>
        </div>
        <figcaption className="max-w-xs text-center text-xs text-ink/70">{g.caption}</figcaption>
      </figure>
    </details>
  );
}

type ProofField = "reference" | "amount" | "payerName" | "payerAccount";

/** "Complete your payment": InstaPay details, seat-hold countdown and receipt upload. */
export function PaymentPanel(p: PaymentPanelProps) {
  const { t, locale } = p;
  const router = useRouter();
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const reason = p.status === "awaiting_payment" ? (p.reviewReason ?? null) : null;
  const sentBack = p.status === "awaiting_payment" && (reason !== null || Boolean(p.reviewNote));
  const short = reason === "amount_short" && p.verifiedAmount != null && p.verifiedAmount < p.amount;
  // What is still due: the rest of a short payment, or the whole amount.
  const due = short ? p.amount - p.verifiedAmount! : p.amount;
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<ProofField, string>>(() => ({
    // A top-up is a new transfer with its own reference.
    reference: short ? "" : (p.sent?.reference ?? ""),
    amount: String(short ? due : (p.sent?.amount ?? p.amount)),
    payerName: p.sent?.payerName ?? "",
    payerAccount: p.sent?.payerAccount ?? "",
  }));
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ProofField, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const left = useCountdown(p.status === "awaiting_payment" ? p.holdExpiresAt : null);
  const amountText = formatEgp(p.amount, locale);
  const dueText = formatEgp(due, locale);
  const v = t.validation as Record<string, string>;

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- object URL lifecycle follows the chosen file
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const set = (k: ProofField) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setFields((f) => ({ ...f, [k]: e.target.value }));
    setFieldErrors((fe) => ({ ...fe, [k]: undefined }));
  };

  // Checked here for quick feedback; the server checks again.
  const localErrors = (): Partial<Record<ProofField, string>> => {
    const out: Partial<Record<ProofField, string>> = {};
    const ref = asciiDigits(fields.reference).replace(/[\s-]/g, "");
    if (!ref) out.reference = "reference_required";
    else if (!/^[A-Za-z0-9]{6,30}$/.test(ref)) out.reference = "invalid_reference";
    const amt = asciiDigits(fields.amount).replace(/[\s,٬]/g, "");
    if (!/^[0-9]{1,6}$/.test(amt) || Number(amt) < 1 || Number(amt) > 100000) out.amount = "invalid_amount";
    if (fields.payerName.trim().length < 2) out.payerName = "payer_required";
    return out;
  };
  const amountTyped = Number(asciiDigits(fields.amount).replace(/[\s,٬]/g, ""));
  const amountLow = Number.isFinite(amountTyped) && amountTyped > 0 && amountTyped < due;

  const upload = async (e: React.FormEvent) => {
    e.preventDefault();
    const fe = localErrors();
    setFieldErrors(fe);
    if (!file) {
      setError(t.payment.invalidFile);
      fileRef.current?.focus();
      return;
    }
    if (Object.keys(fe).length) {
      setError(null);
      document.getElementById(`${id}-${Object.keys(fe)[0]}`)?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const blob = await prepareImage(file);
      if (blob.size > RECEIPT_MAX_BYTES) {
        setError(t.payment.tooLarge);
        return;
      }
      const body = new FormData();
      body.set("file", blob, "receipt");
      body.set("reference", fields.reference);
      body.set("amount", fields.amount);
      body.set("payerName", fields.payerName.trim());
      if (fields.payerAccount.trim()) body.set("payerAccount", fields.payerAccount.trim());
      const res = await fetch("/api/receipts", { method: "POST", body });
      const data = (await res.json().catch(() => ({}))) as { outcome?: string; fieldErrors?: Partial<Record<ProofField, string>> };
      if (data.outcome === "submitted") {
        setFile(null);
        setReplacing(false);
        router.refresh();
        return;
      }
      if (data.outcome === "invalid" && data.fieldErrors) {
        setFieldErrors(data.fieldErrors);
        setError(t.payment.fixDetails);
        return;
      }
      if (data.outcome === "reference_used") {
        setFieldErrors({ reference: "reference_used" });
        document.getElementById(`${id}-reference`)?.focus();
        return;
      }
      setError(
        data.outcome === "too_large"
          ? t.payment.tooLarge
          : data.outcome === "invalid_file"
            ? t.payment.invalidFile
            : data.outcome === "expired"
              ? t.payment.expired
              : data.outcome === "rate_limited"
                ? t.common.rateLimited
                : t.payment.failed,
      );
      if (data.outcome === "expired") router.refresh();
    } catch {
      setError(t.payment.failed);
    } finally {
      setBusy(false);
    }
  };

  const errorFor = (k: ProofField) => {
    const code = fieldErrors[k];
    if (!code) return undefined;
    return code === "reference_used" ? t.payment.referenceUsed : (v[code] ?? t.common.genericError);
  };

  const showUpload = p.status === "awaiting_payment" || replacing;
  const sentRows: [string, string][] = p.sent
    ? ([
        [t.payment.referenceLabel, p.sent.reference ?? ""],
        [t.payment.amountPaidLabel, p.sent.amount != null ? formatEgp(p.sent.amount, locale) : ""],
        [t.payment.payerLabel, p.sent.payerName ?? ""],
      ].filter(([, val]) => val) as [string, string][])
    : [];

  return (
    <Card className="border-violet p-6 sm:p-7" data-testid="payment-panel">
      {p.status === "in_review" && !replacing ? (
        <div className="flex items-start gap-3">
          <Hourglass aria-hidden className="mt-1 size-7 shrink-0 text-violet" />
          <div className="min-w-0">
            <h2 className="font-display text-2xl font-bold uppercase">{t.payment.inReviewTitle}</h2>
            <p className="mt-1 text-ink/80">{t.payment.inReviewBody}</p>
            {p.receiptSentText ? <p className="mt-2 text-sm text-ink/70">{fmt(t.payment.receiptSent, { time: p.receiptSentText })}</p> : null}
            <p className="mt-3 text-sm">
              {t.payment.orderFor}: <span className="font-semibold">{p.orderText}</span> ·{" "}
              <span className="ltr-iso font-semibold">{amountText}</span>
            </p>
            {sentRows.length ? (
              <div className="mt-3 rounded-xl border-2 border-dashed border-ink/30 p-3" data-testid="payment-sent">
                <p className="font-display text-xs uppercase tracking-[0.2em] text-plum">{t.payment.youSent}</p>
                <dl className="mt-1 space-y-1 text-sm">
                  {sentRows.map(([k, val]) => (
                    <div key={k} className="flex flex-wrap justify-between gap-x-3">
                      <dt className="text-ink/70">{k}</dt>
                      <dd className="ltr-iso break-all font-semibold" dir="auto">
                        {val}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            ) : null}
            <Button type="button" variant="ghost" size="sm" className="mt-3 -ms-3" onClick={() => setReplacing(true)}>
              <ImageUp aria-hidden />
              {t.payment.replace}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <h2 className="font-display text-3xl font-bold uppercase" data-testid="payment-title">
            {sentBack ? t.payment.reasonTitles[reason && reason !== "duplicate" ? reason : "other"] : t.payment.title}
          </h2>
          {sentBack ? (
            <div className="mt-3" data-testid="payment-reason">
              <Alert tone="warning">
              {reason && reason !== "duplicate" && reason !== "other" && (reason !== "amount_short" || short) ? (
                <p>
                  {fmt(t.payment.reasons[reason], {
                    reference: p.sent?.reference ?? "",
                    amount: amountText,
                    received: short ? formatEgp(p.verifiedAmount!, locale) : "",
                    remaining: dueText,
                  })}
                </p>
              ) : null}
              {p.reviewNote ? <p className={cn(reason && reason !== "other" && "mt-1")}>{fmt(t.payment.rejectedNote, { note: p.reviewNote })}</p> : null}
              {!p.reviewNote && (!reason || reason === "other" || reason === "duplicate") ? <p>{t.payment.reasons.other}</p> : null}
              </Alert>
            </div>
          ) : null}

          <div className="mt-4 flex flex-wrap items-end justify-between gap-4 rounded-2xl border-2 border-ink bg-blush-50 p-4">
            <div>
              <p className="font-display text-xs uppercase tracking-[0.2em] text-plum">{t.payment.amount}</p>
              <p className="ltr-iso font-display text-4xl font-bold tabular-nums" data-testid="payment-amount">
                {dueText}
              </p>
              <p className="text-sm text-ink/75">{p.orderText}</p>
            </div>
            {p.holdText ? (
              <p className={cn("flex items-center gap-2 text-sm font-semibold", left !== null && left < 6 * 3_600_000 && "text-danger")}>
                <Clock aria-hidden className="size-4" />
                <span>
                  {left !== null ? fmt(t.payment.holdLeft, { time: formatLeft(left, locale) }) : null}
                  <span className="block font-normal text-ink/70">{p.holdText}</span>
                </span>
              </p>
            ) : null}
          </div>

          {p.instapay.link ? (
            <div className="mt-4 flex flex-wrap items-center gap-4 rounded-2xl border-2 border-ink bg-white p-4" data-testid="instapay-link">
              <div className="min-w-0 flex-1 basis-56">
                <Button asChild size="lg" className="w-full sm:w-auto">
                  <a href={p.instapay.link} target="_blank" rel="noopener noreferrer">
                    <ExternalLink aria-hidden />
                    {fmt(short ? t.payment.payRemaining : t.payment.payNow, { amount: dueText })}
                  </a>
                </Button>
                <p className="mt-2 text-sm text-ink/75">{t.payment.payNowHint}</p>
              </div>
              {p.instapay.linkQrSvg ? (
                <figure className="hidden items-center gap-3 sm:flex">
                  <div
                    className="size-28 shrink-0 overflow-hidden rounded-xl border-2 border-ink [&>svg]:size-full"
                    role="img"
                    aria-label={t.payment.scanToPay}
                    dangerouslySetInnerHTML={{ __html: p.instapay.linkQrSvg }}
                  />
                  <figcaption className="max-w-40 text-xs text-ink/75">{t.payment.scanToPay}</figcaption>
                </figure>
              ) : null}
            </div>
          ) : null}

          {p.instapay.address ? (
            <dl className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <dt className="font-display text-xs uppercase tracking-[0.2em] text-plum">
                    {p.instapay.link ? t.payment.orSendTo : t.payment.sendTo}
                  </dt>
                  <dd className="ltr-iso break-all font-mono text-xl font-bold" data-testid="instapay-address">
                    {p.instapay.address}
                  </dd>
                </div>
                <CopyButton value={p.instapay.address} t={t} />
              </div>
              {p.instapay.accountName ? (
                <div>
                  <dt className="font-display text-xs uppercase tracking-[0.2em] text-plum">{t.payment.accountName}</dt>
                  <dd className="font-semibold" dir="auto">
                    {p.instapay.accountName}
                  </dd>
                </div>
              ) : null}
            </dl>
          ) : p.instapay.link ? null : (
            <Alert tone="info" className="mt-4">
              {t.payment.detailsSoon}
            </Alert>
          )}

          <ol className="mt-5 space-y-2.5">
            {t.payment.steps.map((step, i) => (
              <li key={step} className="flex gap-3">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-blush font-display text-sm font-bold">
                  {i + 1}
                </span>
                <span className="pt-0.5">{fmt(step, { amount: dueText })}</span>
              </li>
            ))}
          </ol>
          {p.instapay.note ? <p className="mt-3 text-sm text-ink/80" dir="auto">{p.instapay.note}</p> : null}
        </>
      )}

      {showUpload ? (
        <form onSubmit={upload} className="mt-6 space-y-4 border-t-2 border-dashed border-ink pt-5" noValidate data-testid="receipt-form">
          <div>
            <p className="font-display text-base font-medium uppercase tracking-wide" id={`${id}-label`}>
              {t.payment.uploadLabel}
            </p>
            <p className="text-sm text-ink/70" id={`${id}-hint`}>
              {t.payment.uploadHint}
            </p>
            <input
              ref={fileRef}
              id={`${id}-file`}
              type="file"
              accept="image/*"
              className="sr-only"
              aria-labelledby={`${id}-label`}
              aria-describedby={error ? `${id}-error` : `${id}-hint`}
              onChange={(e) => {
                setError(null);
                setFile(e.target.files?.[0] ?? null);
              }}
              data-testid="receipt-input"
            />
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button type="button" variant="outline" onClick={() => fileRef.current?.click()}>
                <ImageUp aria-hidden />
                {file ? t.payment.changeFile : t.payment.chooseFile}
              </Button>
              {file ? <span className="min-w-0 truncate text-sm text-ink/70">{file.name}</span> : null}
            </div>
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
              <img src={preview} alt="" className="mt-3 max-h-64 rounded-xl border-2 border-ink object-contain" />
            ) : null}
            <FieldError id={`${id}-error`} message={error ?? undefined} />
          </div>

          <fieldset className="space-y-4">
            <legend className="font-display text-base font-medium uppercase tracking-wide">{t.payment.detailsTitle}</legend>
            <p className="-mt-2 text-sm text-ink/70">{t.payment.detailsIntro}</p>
            <div>
              <Field id={`${id}-reference`} label={t.payment.referenceLabel} hint={t.payment.referenceHint} error={errorFor("reference")}>
                <Input
                  id={`${id}-reference`}
                  value={fields.reference}
                  onChange={set("reference")}
                  maxLength={40}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  dir="ltr"
                  className="ltr-iso font-mono uppercase tracking-wider"
                  aria-invalid={Boolean(fieldErrors.reference)}
                  aria-describedby={fieldErrors.reference ? `${id}-reference-error` : `${id}-reference-hint`}
                  data-testid="receipt-reference"
                />
              </Field>
              <ReferenceGuide t={t} amountText={dueText} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                id={`${id}-amount`}
                label={t.payment.amountPaidLabel}
                error={errorFor("amount")}
              >
                <Input
                  id={`${id}-amount`}
                  value={fields.amount}
                  onChange={set("amount")}
                  inputMode="numeric"
                  maxLength={8}
                  dir="ltr"
                  className="ltr-iso tabular-nums"
                  aria-invalid={Boolean(fieldErrors.amount)}
                  aria-describedby={fieldErrors.amount ? `${id}-amount-error` : amountLow ? `${id}-amount-low` : undefined}
                  data-testid="receipt-amount"
                />
              </Field>
              <Field id={`${id}-payerName`} label={t.payment.payerLabel} hint={t.payment.payerHint} error={errorFor("payerName")}>
                <Input
                  id={`${id}-payerName`}
                  value={fields.payerName}
                  onChange={set("payerName")}
                  maxLength={120}
                  autoComplete="name"
                  dir="auto"
                  aria-invalid={Boolean(fieldErrors.payerName)}
                  aria-describedby={fieldErrors.payerName ? `${id}-payerName-error` : `${id}-payerName-hint`}
                  data-testid="receipt-payer"
                />
              </Field>
            </div>
            {amountLow && !fieldErrors.amount ? (
              <p id={`${id}-amount-low`} className="-mt-2 flex items-start gap-1.5 text-sm font-semibold text-warning" role="status">
                <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
                {fmt(t.payment.amountLow, { amount: dueText })}
              </p>
            ) : null}
            <Field id={`${id}-payerAccount`} label={t.payment.payerAccountLabel} hint={t.payment.payerAccountHint} error={errorFor("payerAccount")}>
              <Input
                id={`${id}-payerAccount`}
                value={fields.payerAccount}
                onChange={set("payerAccount")}
                maxLength={120}
                dir="ltr"
                className="ltr-iso"
                aria-describedby={`${id}-payerAccount-hint`}
              />
            </Field>
          </fieldset>

          <div className="flex flex-wrap gap-3">
            <Button type="submit" variant="dark" disabled={busy} data-testid="receipt-submit">
              <Upload aria-hidden />
              {busy ? t.payment.uploading : t.payment.upload}
            </Button>
            {replacing ? (
              <Button type="button" variant="ghost" onClick={() => setReplacing(false)}>
                {t.common.cancel}
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}

      {p.status === "awaiting_payment" && left === 0 ? (
        <Alert tone="danger" className="mt-4">
          <AlertTriangle aria-hidden className="me-1 inline size-4" />
          {t.payment.expired}
        </Alert>
      ) : null}
    </Card>
  );
}
