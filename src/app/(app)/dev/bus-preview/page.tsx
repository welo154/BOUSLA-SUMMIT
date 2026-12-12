import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";
import { BusModeratorPreview } from "./preview";

/**
 * DEVELOPMENT-ONLY harness: the bus moderator page with a sample bus and
 * in-memory actions (no backend). The real page requires the bus's
 * moderator. 404 in production.
 */
export default async function BusPreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();
  const { locale, t } = await getI18n();
  return (
    <div className="px-4 py-6">
      <Alert tone="warning" className="mx-auto mb-5 max-w-lg">
        Development preview — bus moderator page with a sample bus.
      </Alert>
      <BusModeratorPreview t={t} locale={locale} dayLabel={t.days.summit} />
    </div>
  );
}
