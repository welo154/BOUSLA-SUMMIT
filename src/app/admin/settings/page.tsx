import { PasswordForm } from "@/components/admin/password-form";
import { SettingsForm } from "@/components/admin/settings-form";
import { Alert } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";
import { DayTabs } from "@/components/admin/day-tabs";
import { resolveAdminDay } from "@/lib/services/admin-day";
import { getEventStats } from "@/lib/services/events";
import { requireAdminPage } from "@/lib/services/auth";

export default async function SettingsPage(props: PageProps<"/admin/settings">) {
  await requireAdminPage();
  const { t } = await getI18n();
  const sel = await resolveAdminDay((await props.searchParams).day);
  const event = sel?.event;
  if (!sel || !event)
    return (
      <>
        <Alert tone="warning">{t.common.notConfigured}</Alert>
        <PasswordForm t={t} />
      </>
    );
  const stats = await getEventStats(event.id);
  const allocated = stats ? stats.active + stats.checked_in : 0;
  return (
    <>
      <DayTabs t={t} path="/admin/settings" current={sel.day} available={sel.available} />
      <SettingsForm key={event.id + event.capacity} t={t} event={event} allocated={allocated} />
      <PasswordForm t={t} />
    </>
  );
}
