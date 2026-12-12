import Link from "next/link";
import type { Day } from "@/lib/constants";
import type { Dictionary } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Switches an admin page between the workshop day and the summit (?day=). */
export function DayTabs({
  t,
  path,
  current,
  available,
  params = {},
}: {
  t: Dictionary;
  path: string;
  current: Day;
  available: Day[];
  /** Other query params to keep (filters are reset on purpose). */
  params?: Record<string, string>;
}) {
  if (available.length < 2) return null;
  return (
    <nav aria-label={t.admin.dayTabs} className="flex flex-wrap gap-2" data-testid="day-tabs">
      {available.map((d) => (
        <Link
          key={d}
          href={`${path}?${new URLSearchParams({ ...params, day: d }).toString()}`}
          aria-current={d === current ? "page" : undefined}
          className={cn(
            "inline-flex min-h-10 items-center rounded-xl border-2 border-ink px-4 font-display text-sm font-bold uppercase tracking-wide",
            d === current ? "bg-violet text-white" : "bg-white hover:bg-blush-50",
          )}
        >
          {t.days[d]}
        </Link>
      ))}
    </nav>
  );
}
