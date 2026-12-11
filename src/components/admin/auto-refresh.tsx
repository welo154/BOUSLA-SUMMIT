"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore, useTransition } from "react";
import { fmt } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "bousla_admin_autorefresh";
const INTERVAL_MS = 30_000;
const CHANGE_EVENT = "bousla-autorefresh-change";

// The admin's choice lives in localStorage so it survives reloads.
function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}
const readAuto = () => window.localStorage.getItem(STORAGE_KEY) === "1";

/**
 * Re-fetches the server-rendered overview on demand or every 30 s while the
 * tab is visible, so the numbers stay live on event day without a reload.
 */
export function AutoRefresh({
  labels,
  renderedAt,
  timeText,
}: {
  labels: { autoRefresh: string; refresh: string; updatedAt: string };
  renderedAt: string;
  timeText: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const auto = useSyncExternalStore(subscribe, readAuto, () => false);

  useEffect(() => {
    if (!auto) return;
    const tick = () => {
      if (document.visibilityState === "visible") startTransition(() => router.refresh());
    };
    const id = window.setInterval(tick, INTERVAL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [auto, router]);

  const toggle = () => {
    window.localStorage.setItem(STORAGE_KEY, auto ? "0" : "1");
    window.dispatchEvent(new Event(CHANGE_EVENT));
  };

  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <span className="text-ink/70" aria-live="polite" data-rendered-at={renderedAt}>
        {fmt(labels.updatedAt, { time: timeText })}
      </span>
      <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 font-semibold">
        <input
          type="checkbox"
          role="switch"
          checked={auto}
          onChange={toggle}
          className="size-5 accent-[var(--color-ink)]"
        />
        {labels.autoRefresh}
      </label>
      <button
        type="button"
        onClick={() => startTransition(() => router.refresh())}
        className="inline-flex min-h-10 items-center gap-2 rounded-full border-2 border-ink bg-white px-4 font-display font-semibold uppercase tracking-wide hover:bg-blush-50 disabled:opacity-60"
        disabled={pending}
      >
        <RefreshCw aria-hidden className={cn("size-4", pending && "motion-safe:animate-spin")} />
        {labels.refresh}
      </button>
    </div>
  );
}
