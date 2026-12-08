import type { ReactNode } from "react";
import { Sticker, type StickerIcon } from "@/components/brand/stickers";
import { cn } from "@/lib/utils";

/** Centered outlined panel for auth/registration pages. */
export function AuthPanel({
  title,
  intro,
  children,
  sticker = "ticket",
  wide = false,
}: {
  title: ReactNode;
  intro?: ReactNode;
  children: ReactNode;
  sticker?: StickerIcon;
  wide?: boolean;
}) {
  return (
    <div className={cn("mx-auto px-4 py-12 sm:py-16", wide ? "max-w-2xl" : "max-w-lg")}>
      <div data-reveal="tilt" className="group relative rounded-[var(--radius-card)] border-brand bg-white p-6 shadow-brutal-lg sm:p-9">
        <Sticker icon={sticker} className="absolute -end-5 -top-9 w-20 sm:w-24" rotate={12} float delay={350} wiggle />
        <h1 className="pe-14 font-display text-4xl font-bold uppercase leading-none sm:text-5xl">{title}</h1>
        {intro ? <div className="mt-3 text-ink/80">{intro}</div> : null}
        <div className="mt-7">{children}</div>
      </div>
    </div>
  );
}
