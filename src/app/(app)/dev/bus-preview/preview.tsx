"use client";

import { useState } from "react";
import { BusModerator, type BusModeratorActions } from "@/components/staff/bus-moderator";
import type { TrackerActions } from "@/components/staff/tracker-app-setup";
import { sampleBoard } from "@/lib/bus-sample";
import type { BusView } from "@/lib/bus-tracking";
import type { Locale } from "@/lib/constants";
import type { Dictionary } from "@/lib/i18n";

/** In-memory stand-in for the moderator's server actions. */
export function BusModeratorPreview({ t, locale, dayLabel }: { t: Dictionary; locale: Locale; dayLabel: string }) {
  const [bus, setBus] = useState<BusView>(() => {
    const b = sampleBoard().buses[0];
    return {
      ...b,
      source: null,
      trackerLinkedAt: null,
      stops: b.stops.map((s, i) => ({ ...s, reachedAt: i === 0 ? s.reachedAt : null })),
    };
  });
  const actions: BusModeratorActions = {
    ping: async () => {
      (window as unknown as { __busPings?: number }).__busPings = ((window as unknown as { __busPings?: number }).__busPings ?? 0) + 1;
      return { outcome: "ok" };
    },
    stop: async (input) => {
      const { pointId, reached } = input as { pointId: string; reached: boolean };
      setBus((b) => ({
        ...b,
        stops: b.stops.map((s) => (s.pointId === pointId ? { ...s, reachedAt: reached ? new Date().toISOString() : null } : s)),
      }));
      return { outcome: "updated" };
    },
    finish: async (input) => {
      const { finished } = input as { finished: boolean };
      setBus((b) => ({ ...b, tripFinishedAt: finished ? new Date().toISOString() : null }));
      return { outcome: "updated" };
    },
  };
  const trackerActions: TrackerActions = {
    create: async () => {
      setBus((b) => ({ ...b, trackerLinkedAt: new Date().toISOString() }));
      return { outcome: "updated", token: "busPreviewToken_0123456789abcdef", serverUrl: `${window.location.origin}/api/track` };
    },
    revoke: async () => {
      setBus((b) => ({ ...b, trackerLinkedAt: null }));
      return { outcome: "updated" };
    },
  };
  return <BusModerator t={t} locale={locale} bus={bus} dayLabel={dayLabel} actions={actions} trackerActions={trackerActions} />;
}
