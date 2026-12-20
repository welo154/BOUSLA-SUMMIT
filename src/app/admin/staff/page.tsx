import { StaffManager } from "@/components/admin/staff-manager";
import { formatDateTime } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { listStaff } from "@/lib/services/admin";
import { requireAdminPage } from "@/lib/services/auth";

export default async function StaffPage() {
  const viewer = await requireAdminPage();
  const { locale, t } = await getI18n();
  const staff = await listStaff();
  const rows = staff.map((r) => ({
    userId: r.userId,
    email: r.email,
    permissions: r.permissions,
    lastSignInText: r.lastSignInAt ? formatDateTime(r.lastSignInAt, locale) : null,
  }));
  return <StaffManager t={t} rows={rows} selfId={viewer.user.id} />;
}
