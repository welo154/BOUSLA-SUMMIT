import { Sticker } from "@/components/brand/stickers";
import { getI18n } from "@/lib/i18n/server";
import { cn } from "@/lib/utils";

/**
 * Route-level loading state (used by the loading.tsx files). It is
 * prefetched with the page's layout, so a click shows this immediately
 * while the server renders the page, instead of the old page sitting
 * there with no feedback.
 */
export async function PageLoading({ variant = "page" }: { variant?: "page" | "panel" }) {
  const { t } = await getI18n();
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "anim-fade-in mx-auto flex w-full max-w-3xl flex-col items-center px-4",
        variant === "page" ? "min-h-[60vh] justify-center py-16" : "py-12",
      )}
    >
      <Sticker icon="compass" className="loading-compass size-20" />
      <p className="mt-5 font-display text-lg font-semibold uppercase tracking-widest text-ink/80">{t.common.loading}</p>
      <div aria-hidden className="mt-8 w-full space-y-3">
        <div className="skeleton h-6 w-2/3" />
        <div className="skeleton h-4 w-full" />
        <div className="skeleton h-4 w-5/6" />
        <div className="skeleton mt-6 h-28 w-full" />
      </div>
    </div>
  );
}
