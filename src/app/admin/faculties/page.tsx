import { FacultiesManager } from "@/components/admin/faculties-manager";
import { Alert } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";
import { authorize, requireAdminPage } from "@/lib/services/auth";
import { bookingSchemaReady, listFaculties } from "@/lib/services/booking";
import { getWorkshopEvent } from "@/lib/services/events";

export default async function FacultiesPage() {
  await requireAdminPage();
  // Defence in depth: the admin layout checks too, but pages render alongside it.
  if (!(await authorize("admin"))) return null;
  const { locale, t } = await getI18n();
  const event = await getWorkshopEvent();
  if (!event || !(await bookingSchemaReady())) return <Alert tone="warning">{t.admin.facultiesPage.noWorkshop}</Alert>;
  const faculties = await listFaculties(event.id, true);
  return <FacultiesManager t={t} locale={locale} faculties={faculties} />;
}
