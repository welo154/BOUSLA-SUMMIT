import type { Metadata } from "next";
import Link from "next/link";
import { BouslaLogo } from "@/components/brand/logo";
import { OfflineTicketView } from "@/components/pwa/offline-ticket-view";
import { getI18n } from "@/lib/i18n/server";

export const metadata: Metadata = { title: "Offline", robots: { index: false, follow: false } };

/**
 * Cached by the service worker and shown whenever a page can't load. Holds no
 * user data itself (it is shared by everyone on the device and must stay
 * cacheable); the ticket comes from this device's storage on the client.
 */
export default async function OfflinePage() {
  const { locale, t } = await getI18n();
  return (
    <main id="main" className="flex-1 overflow-x-clip bg-paper bg-dots">
      <header className="border-b-[3px] border-ink bg-magenta">
        <div className="mx-auto flex h-20 max-w-3xl items-center px-4">
          <Link href="/" className="rounded-lg text-ink" aria-label={t.common.siteName}>
            <BouslaLogo className="h-12 w-auto" title={t.common.siteName} />
          </Link>
        </div>
      </header>
      <div className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
        <OfflineTicketView t={t} locale={locale} />
      </div>
    </main>
  );
}
