import type { Metadata } from "next";
import { PasswordForm } from "@/components/admin/password-form";
import { AccessDenied } from "@/components/site/access-denied";
import { SiteHeader } from "@/components/site/header";
import { Badge } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";
import { requireViewer } from "@/lib/services/auth";

export const metadata: Metadata = { title: "My account", robots: { index: false } };

/** For every team member: what they may do, and changing the starting password. */
export default async function StaffAccountPage() {
  const viewer = await requireViewer("/staff/account");
  const { t } = await getI18n();
  const s = t.admin.staffPage;
  const perms: ("staff" | "approver" | "admin" | "bus_moderator")[] = [
    ...(viewer.isAdmin ? (["admin"] as const) : [...(viewer.isStaff ? (["staff"] as const) : []), ...(viewer.isApprover ? (["approver"] as const) : [])]),
    ...(viewer.isBusModerator ? (["bus_moderator"] as const) : []),
  ];
  return (
    <>
      <SiteHeader variant="plain" />
      <main id="main" className="flex-1 overflow-x-clip bg-paper px-4 py-6">
        {!viewer.isTeam ? (
          <AccessDenied t={t} />
        ) : (
          <div className="mx-auto max-w-2xl">
            <p className="font-display text-sm uppercase tracking-widest text-plum">{t.staff.staffOnly}</p>
            <h1 className="font-display text-4xl font-bold uppercase leading-none">{t.common.myAccount}</h1>
            <p className="ltr-iso mt-2 text-ink/70">{viewer.email}</p>
            <div className="mt-4">
              <p className="font-display text-sm uppercase tracking-wide text-ink/60">{s.youCan}</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {perms.map((p) => (
                  <Badge key={p} tone={p === "admin" ? "checked_in" : "neutral"}>
                    {s.perm[p]}
                  </Badge>
                ))}
              </div>
            </div>
            <PasswordForm t={t} />
          </div>
        )}
      </main>
    </>
  );
}
