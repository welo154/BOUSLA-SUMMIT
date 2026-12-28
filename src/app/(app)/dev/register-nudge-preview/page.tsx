import { notFound } from "next/navigation";
import { RegisterNudge } from "@/components/site/register-nudge";
import { Alert } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";

/**
 * DEVELOPMENT-ONLY harness for the "register now" reminder, used by Playwright
 * without a Supabase backend. `?remaining=&capacity=` set the sample seat
 * counts; leave them out to see the no-count wording. `?day=summit` shows the
 * summit version. 404 in production.
 */
export default async function RegisterNudgePreviewPage(props: PageProps<"/dev/register-nudge-preview">) {
  if (process.env.NODE_ENV === "production") notFound();
  const { locale, t } = await getI18n();
  const search = await props.searchParams;
  const remaining = Number(search.remaining);
  const capacity = Number(search.capacity);
  const seats = remaining > 0 && capacity > 0 ? { remaining, capacity } : null;
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <Alert tone="warning" className="mb-8">
        Development preview — sample seat numbers.
      </Alert>
      {/* Tall filler so scrolling can arm the reminder. */}
      <div className="space-y-6">
        {Array.from({ length: 12 }, (_, i) => (
          <div key={i} className="h-40 rounded-card border-[3px] border-dashed border-ink/20" />
        ))}
      </div>
      <RegisterNudge data={{ day: search.day === "summit" ? "summit" : "workshop", seats }} t={{ nudge: t.nudge }} locale={locale} preview />
    </div>
  );
}
