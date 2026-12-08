"use client";

import { Download, MailPlus, Printer } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { resendTicketEmailAction, type ResendActionResult } from "@/app/actions/student";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/card";
import { fmt, type Dictionary } from "@/lib/i18n";

export interface TicketImageData {
  pngDataUrl: string;
  holderName: string;
  reference: string;
  eventTitle: string;
  dateText: string;
  venueText: string;
  /** e.g. "Pickup: Nasr City · 7:30 am"; omitted when not set. */
  transportText?: string | null;
  studentPassLabel: string;
  referenceLabel: string;
  note: string;
}

function cssFamily(variable: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(variable).trim() || "sans-serif";
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/**
 * Renders a branded ticket PNG in the browser (canvas shapes Arabic names and
 * mixed-direction text correctly). Uses the same QR the page shows; the
 * ticket is not reissued.
 */
export async function renderTicketPng(d: TicketImageData): Promise<Blob> {
  await document.fonts.ready;
  const W = 1080;
  const H = 1620;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const display = `${cssFamily("--font-oswald")}, ${cssFamily("--font-banzeen")}, sans-serif`;
  const ink = "#1a0066";

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#ff7eff");
  bg.addColorStop(0.3, "#ae41ce");
  bg.addColorStop(0.62, "#5b069f");
  bg.addColorStop(1, "#270099");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Card with offset shadow.
  ctx.fillStyle = ink;
  roundRect(ctx, 76, 76, 940, 1480, 44);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  roundRect(ctx, 60, 60, 940, 1480, 44);
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = ink;
  ctx.stroke();

  // Header band.
  ctx.save();
  roundRect(ctx, 64, 64, 932, 270, 40);
  ctx.clip();
  const band = ctx.createLinearGradient(0, 64, 0, 334);
  band.addColorStop(0, "#ff7eff");
  band.addColorStop(1, "#5b069f");
  ctx.fillStyle = band;
  ctx.fillRect(64, 64, 932, 270);
  ctx.restore();
  ctx.beginPath();
  ctx.moveTo(64, 334);
  ctx.lineTo(996, 334);
  ctx.stroke();

  const logo = await loadImage("/brand/bousla-logo-pink.svg");
  ctx.drawImage(logo, 110, 105, 370, 189);
  ctx.fillStyle = "#fff3ff";
  ctx.textAlign = "right";
  ctx.font = `500 30px ${display}`;
  ctx.fillText(d.studentPassLabel.toUpperCase(), 950, 180);
  ctx.fillStyle = "#ffbcff";
  ctx.font = `700 46px ${display}`;
  ctx.fillText(d.eventTitle.toUpperCase(), 950, 240);

  // QR (white quiet zone kept).
  const qr = await loadImage(d.pngDataUrl);
  ctx.lineWidth = 6;
  roundRect(ctx, 220, 390, 640, 640, 28);
  ctx.fillStyle = "#fff";
  ctx.fill();
  ctx.stroke();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(qr, 240, 410, 600, 600);

  // Holder name (auto direction for Arabic).
  ctx.textAlign = "center";
  ctx.fillStyle = ink;
  const rtl = /[؀-ۿ]/.test(d.holderName);
  ctx.direction = rtl ? "rtl" : "ltr";
  let size = 72;
  ctx.font = `700 ${size}px ${display}`;
  while (ctx.measureText(d.holderName).width > 860 && size > 36) {
    size -= 4;
    ctx.font = `700 ${size}px ${display}`;
  }
  ctx.fillText(rtl ? d.holderName : d.holderName.toUpperCase(), W / 2, 1120);
  ctx.direction = "ltr";

  ctx.fillStyle = "#4e0884";
  ctx.font = `500 28px ${display}`;
  ctx.fillText(d.referenceLabel.toUpperCase(), W / 2, 1180);
  ctx.fillStyle = ink;
  ctx.font = `700 60px ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace`;
  ctx.fillText(d.reference, W / 2, 1248);

  // Perforation.
  ctx.setLineDash([22, 16]);
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(110, 1310);
  ctx.lineTo(950, 1310);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.font = `600 38px ${display}`;
  ctx.direction = /[؀-ۿ]/.test(d.dateText + d.venueText) ? "rtl" : "ltr";
  ctx.fillText(d.dateText, W / 2, 1380);
  ctx.fillText(d.venueText, W / 2, 1436);
  if (d.transportText) {
    ctx.font = `600 32px ${display}`;
    ctx.direction = /[؀-ۿ]/.test(d.transportText) ? "rtl" : "ltr";
    ctx.fillText(d.transportText, W / 2, 1488);
  }
  ctx.direction = "ltr";
  ctx.fillStyle = "#4e0884";
  ctx.font = `400 26px ${display}`;
  ctx.direction = /[؀-ۿ]/.test(d.note) ? "rtl" : "ltr";
  ctx.fillText(d.note, W / 2, d.transportText ? 1528 : 1500);

  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/png"));
}

export function TicketActions({ t, image, canResend }: { t: Dictionary; image: TicketImageData | null; canResend: boolean }) {
  const [busy, setBusy] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const [resendPending, startResend] = useTransition();
  const [resend, setResend] = useState<ResendActionResult | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(id);
  }, [cooldown]);

  async function download() {
    if (!image) return;
    setBusy(true);
    setDownloadError(false);
    try {
      const blob = await renderTicketPng(image);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `bousla-ticket-${image.reference}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch {
      setDownloadError(true);
    } finally {
      setBusy(false);
    }
  }

  function onResend() {
    startResend(async () => {
      try {
        const r = await resendTicketEmailAction();
        setResend(r);
        if (r.outcome === "cooldown") setCooldown(r.retryAfterSeconds);
        if (r.outcome === "queued") setCooldown(120);
      } catch {
        setResend({ outcome: "error" });
      }
    });
  }

  const resendMessage = (() => {
    if (!resend) return null;
    switch (resend.outcome) {
      case "queued":
        return resend.emailConfigured
          ? { tone: "success" as const, text: t.dashboard.resendQueued }
          : { tone: "warning" as const, text: t.dashboard.emailNotConfigured };
      case "cooldown":
        return { tone: "warning" as const, text: fmt(t.dashboard.resendCooldown, { seconds: Math.max(cooldown, 1) }) };
      case "rate_limited":
        return { tone: "warning" as const, text: t.common.rateLimited };
      default:
        return { tone: "danger" as const, text: t.common.genericError };
    }
  })();

  return (
    <div className="no-print mx-auto mt-8 w-full max-w-md space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Button onClick={download} disabled={!image || busy} variant="primary" data-testid="download-png">
          <Download aria-hidden />
          {busy ? t.common.loading : t.dashboard.download}
        </Button>
        <Button onClick={() => window.print()} variant="outline" data-testid="print-ticket">
          <Printer aria-hidden />
          {t.dashboard.print}
        </Button>
      </div>
      {canResend ? (
        <Button onClick={onResend} disabled={resendPending || cooldown > 0} variant="outline" className="w-full">
          <MailPlus aria-hidden />
          {resendPending ? t.dashboard.resending : t.dashboard.resend}
          {cooldown > 0 ? <span className="ltr-iso tabular-nums">({cooldown}s)</span> : null}
        </Button>
      ) : null}
      {downloadError ? (
        <Alert tone="danger" live>
          {t.common.genericError}
        </Alert>
      ) : null}
      {resendMessage ? (
        <Alert tone={resendMessage.tone} live>
          {resendMessage.text}
        </Alert>
      ) : null}
    </div>
  );
}
