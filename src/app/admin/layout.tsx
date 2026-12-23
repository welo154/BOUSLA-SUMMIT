import type { Metadata } from "next";
import { AccessDenied } from "@/components/site/access-denied";
import { SiteHeader } from "@/components/site/header";
import { AdminNav } from "@/components/admin/admin-nav";
import { getI18n } from "@/lib/i18n/server";
import { requireViewer } from "@/lib/services/auth";

export const metadata: Metadata = { title: "Admin", robots: { index: false } };

/**
 * Admin shell for admins and payment approvers. This check protects
 * rendering; every admin page, action, export and database function
 * re-checks the permission it needs independently (approvers only get
 * /admin/payments; see requireAdminPage).
 */
export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const viewer = await requireViewer("/admin");
  const { t } = await getI18n();
  return (
    <>
      <SiteHeader variant="plain" />
      <main id="main" className="flex-1 overflow-x-clip bg-[#faf7ff]">
        {!viewer.isAdmin && !viewer.isApprover ? (
          <AccessDenied t={t} />
        ) : (
          <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <h1 className="font-display text-3xl font-bold uppercase sm:text-4xl">{t.admin.title}</h1>
              <p className="ltr-iso min-w-0 truncate text-sm text-ink/60">{viewer.email}</p>
            </div>
            <AdminNav
              links={
                viewer.isAdmin
                  ? [
                      { href: "/admin", label: t.admin.overview },
                      { href: "/admin/payments", label: t.admin.payments },
                      { href: "/admin/students", label: t.admin.students },
                      { href: "/admin/faculties", label: t.admin.faculties },
                      { href: "/admin/promo-codes", label: t.admin.promoCodes },
                      { href: "/admin/transport", label: t.admin.transport },
                      { href: "/admin/buses", label: t.admin.buses },
                      { href: "/admin/settings", label: t.admin.settings },
                      { href: "/admin/staff", label: t.admin.staff },
                      { href: "/admin/audit", label: t.admin.audit },
                      { href: "/staff/scan", label: t.admin.scanner },
                    ]
                  : [
                      // Payment approvers: only the receipts queue (plus the scanner if they also scan).
                      { href: "/admin/payments", label: t.admin.payments },
                      ...(viewer.isStaff ? [{ href: "/staff/scan", label: t.admin.scanner }] : []),
                      { href: "/staff/account", label: t.common.myAccount },
                    ]
              }
            />
            <div className="anim-page mt-6 sm:mt-8">{children}</div>
          </div>
        )}
      </main>
    </>
  );
}
