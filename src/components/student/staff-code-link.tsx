import { BadgeCheck } from "lucide-react";
import Link from "next/link";
import type { Dictionary } from "@/lib/i18n";
import { staffRegisterHref } from "@/lib/promo";

/** On the register page: "On the Bousla team? Register with your staff code". */
export function StaffCodeLink({ t, href = staffRegisterHref() }: { t: Dictionary; href?: string }) {
  return (
    <p className="-mt-4 mb-8 flex items-center gap-2 text-sm" data-testid="staff-code-link">
      <BadgeCheck aria-hidden className="size-4 shrink-0" />
      <span>
        {t.staffTicket.linkQuestion}{" "}
        <Link href={href} className="font-semibold underline underline-offset-4">
          {t.staffTicket.linkText}
        </Link>
      </span>
    </p>
  );
}
