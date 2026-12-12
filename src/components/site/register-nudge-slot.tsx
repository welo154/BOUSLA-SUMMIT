import { getI18n } from "@/lib/i18n/server";
import { getRegisterNudge } from "@/lib/services/register-nudge";
import { RegisterNudge } from "./register-nudge";

/** Server side of the "register now" reminder: renders nothing unless it should be offered. */
export async function RegisterNudgeSlot() {
  const data = await getRegisterNudge();
  if (!data) return null;
  const { locale, t } = await getI18n();
  return <RegisterNudge data={data} t={{ nudge: t.nudge }} locale={locale} />;
}
