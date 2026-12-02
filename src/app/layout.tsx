import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { BrandSvgDefs } from "@/components/brand/stickers";
import { MOTION_BOOT_SCRIPT, MotionProvider } from "@/components/motion/motion-provider";
import { publicEnv } from "@/lib/env-public";
import { dirFor, getDictionary } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";
import { banzeen, oswald } from "./fonts";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = getDictionary(await getLocale());
  return {
    metadataBase: new URL(publicEnv.siteUrl),
    title: { default: t.meta.title, template: `%s · ${t.common.siteName}` },
    description: t.meta.description,
    openGraph: { title: t.meta.title, description: t.meta.description, type: "website" },
    robots: { index: true, follow: true },
  };
}

export const viewport: Viewport = {
  themeColor: "#ff7eff",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await getLocale();
  return (
    <html
      lang={locale}
      dir={dirFor(locale)}
      className={`${oswald.variable} ${banzeen.variable} h-full antialiased`}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <body className="flex min-h-full flex-col overflow-x-clip">
        {/* Pre-paint motion boot (see MotionProvider); injected into the server HTML before hydration. */}
        <Script id="motion-boot" strategy="beforeInteractive" dangerouslySetInnerHTML={{ __html: MOTION_BOOT_SCRIPT }} />
        <BrandSvgDefs />
        <MotionProvider />
        {children}
      </body>
    </html>
  );
}
