"use client";

import { Languages } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { setLocaleAction } from "@/app/actions/locale";
import type { Locale } from "@/lib/constants";
import { cn } from "@/lib/utils";

export function LanguageSwitch({
  locale,
  label,
  ariaLabel,
  className,
}: {
  locale: Locale;
  label: string;
  ariaLabel: string;
  className?: string;
}) {
  const pathname = usePathname();
  const search = useSearchParams();
  const returnTo = `${pathname}${search.size ? `?${search.toString()}` : ""}`;
  const target: Locale = locale === "ar" ? "en" : "ar";
  return (
    <form action={setLocaleAction} className={className}>
      <input type="hidden" name="locale" value={target} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <button
        type="submit"
        aria-label={ariaLabel}
        lang={target}
        className={cn(
          "inline-flex min-h-11 items-center gap-2 rounded-full border-brand bg-white px-4 font-display text-base font-semibold shadow-brutal-sm transition-transform motion-safe:hover:-translate-y-0.5 active:translate-y-0.5 active:shadow-none",
          target === "ar" ? "font-arabic" : "",
        )}
      >
        <Languages aria-hidden className="size-5" />
        {label}
      </button>
    </form>
  );
}
