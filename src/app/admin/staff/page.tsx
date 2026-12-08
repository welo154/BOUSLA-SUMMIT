import { StaffManager } from "@/components/admin/staff-manager";
import { getI18n } from "@/lib/i18n/server";
import { listStaff } from "@/lib/services/admin";
import { requireViewer } from "@/lib/services/auth";

export default async function StaffPage() {
  const viewer = await requireViewer("/admin/staff");
  const { t } = await getI18n();
  const rows = await listStaff();
  return <StaffManager t={t} rows={rows} selfId={viewer.user.id} />;
}
