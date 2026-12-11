import { PasswordForm } from "@/components/admin/password-form";
import { SettingsForm } from "@/components/admin/settings-form";
import { Alert } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";
import { getCurrentEvent, getEventStats } from "@/lib/services/events";

export default async function SettingsPage() {
  const { t } = await getI18n();
  const event = await getCurrentEvent();
  if (!event)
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
      <SettingsForm key={event.id + event.capacity} t={t} event={event} allocated={allocated} />
      <PasswordForm t={t} />
    </>
  );
}
