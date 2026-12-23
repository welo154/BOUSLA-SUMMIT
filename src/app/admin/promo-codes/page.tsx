import { PromoCodesManager } from "@/components/admin/promo-codes-manager";
import { Alert } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";
import { authorize, requireAdminPage } from "@/lib/services/auth";
import { listPromoBatches } from "@/lib/services/promo-codes";

export default async function PromoCodesPage() {
  await requireAdminPage();
  // Defence in depth: the admin layout checks too, but pages render alongside it.
  if (!(await authorize("admin"))) return null;
  const { locale, t } = await getI18n();
  const batches = await listPromoBatches();
  if (batches === null) return <Alert tone="warning">{t.admin.promoPage.notReady}</Alert>;
  return <PromoCodesManager t={t} locale={locale} batches={batches} />;
}
