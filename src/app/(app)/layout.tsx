import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { RegisterNudgeSlot } from "@/components/site/register-nudge-slot";
import { Suspense } from "react";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <SiteHeader variant="plain" />
      <main id="main" className="flex-1 overflow-x-clip bg-paper bg-dots">
        <div className="anim-page">{children}</div>
      </main>
      <SiteFooter />
      <Suspense fallback={null}>
        <RegisterNudgeSlot />
      </Suspense>
    </>
  );
}
