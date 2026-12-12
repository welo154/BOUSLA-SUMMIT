import { notFound } from "next/navigation";
import { Scanner } from "@/components/staff/scanner";
import { Alert } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";

/**
 * DEVELOPMENT-ONLY harness for Playwright: renders the scanner UI without
 * authentication so its states can be tested with mocked API responses.
 * The real API routes still require a staff session. 404 in production.
 */
export default async function ScannerPreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();
  const { locale, t } = await getI18n();
  return (
    <div className="px-4 py-6">
      <Alert tone="warning" className="mx-auto mb-5 max-w-lg">
        Development preview — scanner UI only.
      </Alert>
      <Scanner
        t={t}
        locale={locale}
        days={[
          { day: "workshop", label: t.days.workshop, dateText: "30 Jan" },
          { day: "summit", label: t.days.summit, dateText: "5 Feb" },
        ]}
        defaultDay="summit"
      />
    </div>
  );
}
