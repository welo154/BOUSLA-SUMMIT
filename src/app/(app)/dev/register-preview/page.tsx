import { notFound } from "next/navigation";
import { RegistrationForm } from "@/components/student/registration-form";
import type { PickupOption } from "@/components/student/transport-fields";
import { AuthPanel } from "@/components/site/page-shell";
import { Alert } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";

/**
 * DEVELOPMENT-ONLY fixture used by Playwright to test the registration form
 * (including the transport question) without a Supabase backend. Submitting
 * fails safely because no backend is configured. 404 in production.
 */
const SAMPLE_POINTS: PickupOption[] = [
  ["First Settlement", "التجمع الأول"],
  ["Fifth Settlement", "التجمع الخامس"],
  ["Madinaty", "مدينتي"],
  ["El Shorouk", "الشروق"],
  ["El Obour", "العبور"],
  ["Nasr City", "مدينة نصر"],
  ["Heliopolis", "مصر الجديدة"],
  ["Maadi", "المعادي"],
].map(([name_en, name_ar], i) => ({
  id: `00000000-0000-4000-8000-00000000000${i + 1}`,
  name_en,
  name_ar,
  details_en: name_en === "Nasr City" ? "In front of City Stars, Gate 1" : null,
  details_ar: name_en === "Nasr City" ? "أمام سيتي ستارز، بوابة 1" : null,
  pickup_time: name_en === "Nasr City" ? "07:30:00" : null,
}));

export default async function RegisterPreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();
  const { locale, t } = await getI18n();
  return (
    <AuthPanel wide title={t.register.title} sticker="pencil">
      <Alert tone="warning" className="mb-6">
        Development preview — sample data, submitting does nothing.
      </Alert>
      <RegistrationForm t={t} locale={locale} points={SAMPLE_POINTS} />
    </AuthPanel>
  );
}
