"use client";

import { RefreshCw, WifiOff } from "lucide-react";
import { useSyncExternalStore } from "react";
import { TicketCard } from "@/components/student/ticket-card";
import { Button } from "@/components/ui/button";
import type { Locale } from "@/lib/constants";
import { fmt, type Dictionary } from "@/lib/i18n";
import { loadOfflineTicket, OFFLINE_TICKET_KEY, type OfflineTicket } from "@/lib/pwa/offline-ticket";

let cachedRaw: string | null | undefined;
let cachedTicket: OfflineTicket | null = null;
function snapshot(): OfflineTicket | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(OFFLINE_TICKET_KEY);
  } catch {}
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedTicket = loadOfflineTicket();
  }
  return cachedTicket;
}
function subscribe(cb: () => void) {
  window.addEventListener("storage", cb);
  return () => window.removeEventListener("storage", cb);
}

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

export function OfflineTicketView({ t, locale }: { t: Dictionary; locale: Locale }) {
  const ticket = useSyncExternalStore(subscribe, snapshot, () => undefined);
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => false);
  if (ticket === undefined) return null;

  const savedAt = ticket
    ? new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-GB", { dateStyle: "medium", timeStyle: "short" }).format(
        new Date(ticket.savedAt),
      )
    : "";

  return (
    <div className="space-y-8">
      <div
        role="status"
        className="flex items-start gap-3 rounded-[var(--radius-card)] border-brand bg-white p-5 shadow-brutal-sm"
        data-testid="offline-banner"
      >
        <WifiOff aria-hidden className="mt-0.5 size-7 shrink-0 text-violet" />
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-3xl font-bold uppercase leading-none">{t.pwa.offlineTitle}</h1>
          <p className="mt-2 text-ink/80">{ticket ? t.pwa.offlineBody : t.pwa.offlineNoTicket}</p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Button type="button" size="sm" variant="outline" onClick={() => window.location.reload()}>
              <RefreshCw aria-hidden />
              {t.pwa.retry}
            </Button>
            {online ? (
              <Button asChild size="sm" variant="dark">
                <a href="/dashboard">{t.pwa.goToTicket}</a>
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {ticket ? (
        <section aria-label={t.dashboard.yourTicket} data-testid="offline-ticket">
          <TicketCard
            t={t}
            holderName={ticket.holderName}
            reference={ticket.reference}
            status="active"
            qrSvg={ticket.qrSvg}
            eventTitle={ticket.eventTitle}
            dateText={ticket.dateText}
            venueText={ticket.venueText}
            transportText={ticket.transportText}
          />
          <p className="mt-4 text-center text-sm text-ink/70">{fmt(t.pwa.savedAt, { time: savedAt })}</p>
          <p className="mx-auto mt-3 max-w-md rounded-xl border-2 border-dashed border-ink bg-warning-bg/60 p-3 text-center text-sm">
            {t.dashboard.screenshotNote}
          </p>
        </section>
      ) : null}
    </div>
  );
}
