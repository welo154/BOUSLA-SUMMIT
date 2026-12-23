import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { BrandSvgDefs } from "@/components/brand/stickers";
import { MotionProvider } from "@/components/motion/motion-provider";
import { EARLY_INSTALL_CAPTURE } from "@/lib/pwa/early-install";
import { PwaRegister } from "@/components/pwa/pwa-register";
import { NavigationProgress } from "@/components/site/navigation-progress";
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
    appleWebApp: { capable: true, title: t.common.siteName, statusBarStyle: "default" },
  };
}

export const viewport: Viewport = {
  themeColor: "#ff7eff",
  width: "device-width",
  initialScale: 1,
  // Lets the mobile tab bar sit in the iPhone safe area (env(safe-area-inset-*)).
  viewportFit: "cover",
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
      <head>
        <script dangerouslySetInnerHTML={{ __html: EARLY_INSTALL_CAPTURE }} />
      </head>
      <body className="flex min-h-full flex-col overflow-x-clip">
        <BrandSvgDefs />
        <MotionProvider />
        <PwaRegister />
        <Suspense fallback={null}>
          <NavigationProgress />
        </Suspense>
        {children}
      </body>
    </html>
  );
}
