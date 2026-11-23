import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <SiteHeader variant="plain" />
      <main id="main" className="flex-1 overflow-x-clip bg-paper bg-dots">
        <div className="anim-page">{children}</div>
      </main>
      <SiteFooter />
    </>
  );
}
