import Link from "next/link";
import { Suspense } from "react";
import { signOutAction } from "@/app/actions/auth";
import { BouslaLogo } from "@/components/brand/logo";
import { InstallAppButton } from "@/components/pwa/install-app";
import { Button } from "@/components/ui/button";
import { BOOK_HREF } from "@/lib/constants";
import { getI18n } from "@/lib/i18n/server";
import { getViewer } from "@/lib/services/auth";
import { getPublicEvent, workshopLeads } from "@/lib/services/events";
import { cn } from "@/lib/utils";
import { LanguageSwitch } from "./language-switch";
import { MobileMenu } from "./mobile-menu";
import { MobileTabBar } from "./mobile-tabbar";

export async function SiteHeader({
  variant = "poster",
  tabBar = true,
}: {
  variant?: "poster" | "plain";
  /** The phone tab bar. Off on pages with their own bottom action bar (the scanner). */
  tabBar?: boolean;
}) {
  const { locale, t } = await getI18n();
  const [viewer, { workshop }] = await Promise.all([getViewer().catch(() => null), getPublicEvent()]);
  const bookLabel = workshopLeads(workshop.registration) ? t.common.bookWorkshop : t.common.registerFree;

  const anchors = [
    { href: "/#workshop", label: t.nav.workshop },
    { href: "/#about", label: t.nav.about },
    { href: "/#programme", label: t.nav.programme },
    { href: "/#speakers", label: t.nav.speakers },
    { href: "/#tickets", label: t.nav.tickets },
    { href: "/#venue", label: t.nav.venue },
    { href: "/#faq", label: t.nav.faq },
  ];
  const appLinks = viewer
    ? [
        { href: "/dashboard", label: t.common.dashboard },
        ...(viewer.isBusModerator ? [{ href: "/staff/bus", label: t.common.myBus }] : []),
        ...(viewer.isStaff ? [{ href: "/staff/scan", label: t.common.scanner }] : []),
        ...(viewer.isAdmin ? [{ href: "/admin", label: t.common.admin }] : []),
        ...(!viewer.isAdmin && viewer.isApprover ? [{ href: "/admin/payments", label: t.common.payments }] : []),
        ...(!viewer.isAdmin && viewer.isTeam ? [{ href: "/staff/account", label: t.common.myAccount }] : []),
      ]
    : [];

  const langSwitch = (
    <Suspense fallback={null}>
      <LanguageSwitch locale={locale} label={t.common.language} ariaLabel={t.common.languageLabel} />
    </Suspense>
  );

  const authActions = viewer ? (
    <form action={signOutAction}>
      <Button type="submit" variant="outline" size="sm" className="w-full">
        {t.common.signOut}
      </Button>
    </form>
  ) : (
    <>
      <Button asChild variant="outline" size="sm">
        <Link href="/sign-in">{t.common.signIn}</Link>
      </Button>
      <Button asChild variant="dark" size="sm">
        <Link href={BOOK_HREF}>{bookLabel}</Link>
      </Button>
    </>
  );

  return (
    <header
      className={cn(
        "no-print sticky top-0 z-40 border-b-[3px] border-ink",
        variant === "poster" ? "bg-magenta" : "bg-white",
      )}
    >
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-3 focus:z-50 focus:rounded-full focus:border-brand focus:bg-white focus:px-4 focus:py-2 focus:font-display"
      >
        {t.common.skipToContent}
      </a>
      <div className="mx-auto flex h-16 max-w-7xl sm:h-20 items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/" className="group shrink-0 rounded-lg text-ink" aria-label={t.common.siteName}>
          <BouslaLogo
            className="h-10 w-auto transition-transform duration-300 ease-[var(--ease-spring)] group-hover:-rotate-3 group-hover:scale-105 sm:h-14"
            title={t.common.siteName}
          />
        </Link>

        <nav aria-label={t.nav.mainNav} className="hidden items-center gap-0.5 lg:flex xl:gap-1">
          {[...anchors, ...appLinks].map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className="link-underline px-2 py-2 font-display text-base font-medium uppercase tracking-wide xl:px-3 xl:text-lg"
            >
              {l.label}
            </Link>
          ))}
        </nav>

        <div className="hidden items-center gap-1.5 lg:flex xl:gap-3">
          {langSwitch}
          {authActions}
        </div>

        <div className="flex items-center gap-2 lg:hidden">
          {!viewer ? (
            <Button asChild variant="dark" size="sm" className="hidden min-[400px]:inline-flex">
              <Link href={BOOK_HREF}>{bookLabel}</Link>
            </Button>
          ) : null}
          <MobileMenu
            links={[...anchors, ...appLinks]}
            openLabel={t.nav.openMenu}
            closeLabel={t.nav.closeMenu}
            footer={
              <>
                <InstallAppButton t={t.pwa} />
                {langSwitch}
                {authActions}
              </>
            }
          />
        </div>
      </div>
      {tabBar ? (
        <MobileTabBar
          ticketHref={viewer ? "/dashboard" : BOOK_HREF}
          labels={{
            tabBar: t.nav.tabBar,
            home: t.nav.home,
            programme: t.nav.programme,
            venue: t.nav.venue,
            ticket: viewer ? t.nav.myTicket : t.nav.getTicket,
            menu: t.nav.menu,
          }}
        />
      ) : null}
      <div aria-hidden className="scroll-progress absolute inset-x-0 -bottom-[3px] h-[3px] bg-amber" />
    </header>
  );
}
