import { notFound } from "next/navigation";
import { BusLiveBoard } from "@/components/admin/bus-live-board";
import { Alert } from "@/components/ui/card";
import { sampleBoard } from "@/lib/bus-sample";
import { getI18n } from "@/lib/i18n/server";

/**
 * DEVELOPMENT-ONLY harness: the admin live bus map with sample buses (no
 * polling, no backend). The real page and API require an admin. 404 in production.
 */
export default async function BusesPreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();
  const { locale, t } = await getI18n();
  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <Alert tone="warning" className="mb-5">
        Development preview — live bus map with sample data.
      </Alert>
      <BusLiveBoard t={t} locale={locale} day="summit" initial={sampleBoard()} poll={false} />
    </div>
  );
}
