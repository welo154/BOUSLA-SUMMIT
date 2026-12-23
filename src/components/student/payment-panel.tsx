"use client";

import { AlertTriangle, Check, Clock, Copy, ExternalLink, Hourglass, ImageUp, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Alert, Card } from "@/components/ui/card";
import { FieldError } from "@/components/ui/form-controls";
import { RECEIPT_MAX_BYTES, type Locale, type OrderStatus } from "@/lib/constants";
import { fmt, type Dictionary } from "@/lib/i18n";
import { formatEgp } from "@/lib/pricing";
import { cn } from "@/lib/utils";

export interface PaymentPanelProps {
  t: Dictionary;
  locale: Locale;
  amount: number;
  /** What a school promo code took off (0 = none). */
  discount?: number;
  status: Extract<OrderStatus, "awaiting_payment" | "in_review">;
  /** What the order covers, e.g. "Workshop day + bus · Bousla Summit". */
  orderText: string;
  holdExpiresAt: string | null;
  holdText: string | null;
  receiptSentText: string | null;
  reviewNote: string | null;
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

/** Longest side of an uploaded receipt, in pixels: InstaPay's text stays sharp. */
const RECEIPT_MAX_SIDE = 1600;
/** Below this a file is uploaded as it is. */
const RECEIPT_KEEP_BYTES = 250_000;
/** Aim for about this size; a second, softer pass runs above it. */
const RECEIPT_TARGET_BYTES = 450_000;

/**
 * Shrinks a receipt screenshot or photo to a light JPEG before upload (a
 * phone screenshot goes from 1–3 MB to a few hundred KB), so storage holds
 * many more receipts. Returns the original when it can't, or when the
 * original is already smaller.
 */
async function prepareImage(file: File): Promise<Blob> {
  if (file.size < RECEIPT_KEEP_BYTES && file.type !== "image/heic") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, RECEIPT_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d")!;
    // White under transparent PNG areas (JPEG has no transparency).
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const encode = (quality: number) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    let blob = await encode(0.75);
    if (blob && blob.size > RECEIPT_TARGET_BYTES) blob = (await encode(0.6)) ?? blob;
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

/** "Complete your payment": InstaPay details, seat-hold countdown and receipt upload. */
export function PaymentPanel(p: PaymentPanelProps) {
  const { t, locale } = p;
  const router = useRouter();
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const left = useCountdown(p.status === "awaiting_payment" ? p.holdExpiresAt : null);
  const amountText = formatEgp(p.amount, locale);

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- object URL lifecycle follows the chosen file
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const upload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError(t.payment.invalidFile);
      fileRef.current?.focus();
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
      const res = await fetch("/api/receipts", { method: "POST", body });
      const data = (await res.json().catch(() => ({}))) as { outcome?: string };
      if (data.outcome === "submitted") {
        setFile(null);
        setReplacing(false);
        router.refresh();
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

  const showUpload = p.status === "awaiting_payment" || replacing;

  return (
    <Card className="border-violet p-6 sm:p-7" data-testid="payment-panel">
      {p.status === "in_review" && !replacing ? (
        <div className="flex items-start gap-3">
          <Hourglass aria-hidden className="mt-1 size-7 shrink-0 text-violet" />
          <div>
            <h2 className="font-display text-2xl font-bold uppercase">{t.payment.inReviewTitle}</h2>
            <p className="mt-1 text-ink/80">{t.payment.inReviewBody}</p>
            {p.receiptSentText ? <p className="mt-2 text-sm text-ink/70">{fmt(t.payment.receiptSent, { time: p.receiptSentText })}</p> : null}
            <p className="mt-3 text-sm">
              {t.payment.orderFor}: <span className="font-semibold">{p.orderText}</span> ·{" "}
              <span className="ltr-iso font-semibold">{amountText}</span>
            </p>
            <Button type="button" variant="ghost" size="sm" className="mt-3 -ms-3" onClick={() => setReplacing(true)}>
              <ImageUp aria-hidden />
              {t.payment.replace}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <h2 className="font-display text-3xl font-bold uppercase">
            {p.reviewNote && p.status === "awaiting_payment" ? t.payment.rejectedTitle : t.payment.title}
          </h2>
          {p.reviewNote && p.status === "awaiting_payment" ? (
            <Alert tone="warning" className="mt-3">
              {fmt(t.payment.rejectedNote, { note: p.reviewNote })}
            </Alert>
          ) : null}

          <div className="mt-4 flex flex-wrap items-end justify-between gap-4 rounded-2xl border-2 border-ink bg-blush-50 p-4">
            <div>
              <p className="font-display text-xs uppercase tracking-[0.2em] text-plum">{t.payment.amount}</p>
              <p className="ltr-iso font-display text-4xl font-bold tabular-nums" data-testid="payment-amount">
                {amountText}
              </p>
              <p className="text-sm text-ink/75">{p.orderText}</p>
              {p.discount ? (
                <p className="text-sm font-semibold text-violet" data-testid="payment-discount">
                  {fmt(t.payment.discountNote, { amount: formatEgp(p.discount, locale) })}
                </p>
              ) : null}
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
                    {fmt(t.payment.payNow, { amount: amountText })}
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
                <span className="pt-0.5">{fmt(step, { amount: amountText })}</span>
              </li>
            ))}
          </ol>
          {p.instapay.note ? <p className="mt-3 text-sm text-ink/80" dir="auto">{p.instapay.note}</p> : null}
        </>
      )}

      {showUpload ? (
        <form onSubmit={upload} className="mt-6 space-y-4 border-t-2 border-dashed border-ink pt-5" noValidate>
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
