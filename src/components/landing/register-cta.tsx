import { Ticket } from "lucide-react";
import Link from "next/link";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Badge } from "@/components/ui/card";
import { BOOK_HREF, type Locale } from "@/lib/constants";
import { formatDateTime } from "@/lib/format";
import { fmt, type Dictionary } from "@/lib/i18n";
import type { RegistrationState } from "@/lib/services/events";

/** Registration call-to-action that reflects the real registration state. */
export function RegisterCta({
  state,
  t,
  locale,
  label,
  size = "lg",
  variant = "primary",
  href = BOOK_HREF,
}: {
  state: RegistrationState;
  t: Dictionary;
  locale: Locale;
  label?: string;
  size?: ButtonProps["size"];
  variant?: ButtonProps["variant"];
  /** Where the button goes when booking is open (the workshop day unless told otherwise). */
  href?: string;
}) {
  if (state.kind === "sold_out") {
    return (
      <div className="flex flex-col items-start gap-2">
        <Badge tone="revoked" className="px-4 py-1.5 text-base">
          {t.tickets.soldOut}
        </Badge>
        <p className="text-sm opacity-90">{t.tickets.soldOutBody}</p>
      </div>
    );
  }
  if (state.kind === "closed" || state.kind === "not_yet") {
    return (
      <div className="flex flex-col items-start gap-2">
        <Badge tone="cancelled" className="px-4 py-1.5 text-base">
          {state.kind === "not_yet"
            ? fmt(t.tickets.opensAt, { date: formatDateTime(state.opensAt, locale) })
            : t.tickets.closed}
        </Badge>
        <p className="text-sm opacity-90">{t.tickets.closedBody}</p>
      </div>
    );
  }
  // "open" or "unavailable" (backend not configured): the register page
  // explains honestly when registration cannot be completed yet.
  return (
    <Button asChild size={size} variant={variant}>
      <Link href={href} data-register-cta>
        <Ticket aria-hidden />
        {label ?? t.hero.ctaPrimary}
      </Link>
    </Button>
  );
}
