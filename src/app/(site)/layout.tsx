import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { RegisterNudgeSlot } from "@/components/site/register-nudge-slot";
import { Suspense } from "react";

export default function SiteLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <SiteHeader variant="poster" />
      <main id="main" className="calm-on-touch flex-1 overflow-x-clip">
        {children}
      </main>
      <SiteFooter />
      <Suspense fallback={null}>
        <RegisterNudgeSlot />
      </Suspense>
    </>
  );
}
