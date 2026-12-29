import type { Dictionary } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** "Staff" pill for people on a free staff workshop ticket. */
export function StaffBadge({ t, className }: { t: Dictionary; className?: string }) {
  return (
    <span
      className={cn(
        "inline-block rounded-full border-2 border-ink bg-ink px-3 py-0.5 font-display text-xs font-bold uppercase tracking-widest text-blush [print-color-adjust:exact]",
        className,
      )}
    >
      {t.staffTicket.badge}
    </span>
  );
}
