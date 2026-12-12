"use client";

import { CalendarDays, House, MapPin, Menu, Ticket } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ComponentType, type SVGProps } from "react";
import { cn } from "@/lib/utils";
import { OPEN_MOBILE_MENU_EVENT } from "./mobile-menu";

type Section = "home" | "programme" | "venue";

/** Landing sections the bar can highlight, in page order. */
const TRACKED: Exclude<Section, "home">[] = ["programme", "venue"];

/**
 * Highlights the landing section that fills the middle of the screen, so the
 * bar shows where you are while you scroll the long home page.
 */
function useCurrentSection(enabled: boolean): Section {
  const [section, setSection] = useState<Section>("home");
  useEffect(() => {
    if (!enabled || !("IntersectionObserver" in window)) return;
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target.id, e.isIntersecting);
        const current = TRACKED.find((id) => seen.get(id));
        setSection(current ?? "home");
      },
      // A thin band across the middle of the viewport.
      { rootMargin: "-45% 0px -45% 0px" },
    );
    for (const id of TRACKED) {
      const el = document.getElementById(id);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [enabled]);
  return enabled ? section : "home";
}

interface Labels {
  tabBar: string;
  home: string;
  programme: string;
  venue: string;
  ticket: string;
  menu: string;
}

/**
 * Thumb-reach navigation for phones and tablets (hidden from `lg`): Home,
 * Programme, the ticket (Register when signed out, My ticket when signed in),
 * Venue and Menu. It sits in the safe area above the iPhone home bar, hides
 * while a form field has focus (so it never rides on top of the keyboard),
 * and is left out of print.
 */
export function MobileTabBar({ labels, ticketHref }: { labels: Labels; ticketHref: "/register" | "/dashboard" }) {
  const pathname = usePathname();
  const onHome = pathname === "/";
  const section = useCurrentSection(onHome);

  const ticketActive = pathname.startsWith(ticketHref);

  return (
    <nav aria-label={labels.tabBar} className="mobile-tabbar no-print fixed inset-x-0 bottom-0 z-30 lg:hidden">
      <ul className="mx-auto grid max-w-xl grid-cols-5 items-end border-t-[3px] border-ink bg-white px-1 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_0_0_rgb(26_0_102/0.08)]">
        <Tab
          href="/"
          label={labels.home}
          icon={House}
          active={onHome && section === "home"}
          // Already home: a tap goes back to the top, like native apps.
          onClick={onHome ? () => window.scrollTo({ top: 0, behavior: "smooth" }) : undefined}
        />
        <Tab href="/#programme" label={labels.programme} icon={CalendarDays} active={onHome && section === "programme"} />
        <li className="flex justify-center">
          <Link
            href={ticketHref}
            aria-current={ticketActive ? "page" : undefined}
            className="group -mt-5 flex min-h-16 w-full flex-col items-center justify-end gap-1 pb-1.5 text-center"
          >
            <span
              className={cn(
                "inline-flex size-14 items-center justify-center rounded-full border-brand shadow-brutal-sm transition-transform group-active:translate-y-0.5 group-active:shadow-none",
                ticketActive ? "bg-ink text-blush" : "bg-magenta text-ink",
              )}
            >
              <Ticket aria-hidden className="size-6 -rotate-12" />
            </span>
            <span className="max-w-full truncate px-0.5 font-display text-[0.8rem] font-semibold uppercase leading-none tracking-wide">
              {labels.ticket}
            </span>
          </Link>
        </li>
        <Tab href="/#venue" label={labels.venue} icon={MapPin} active={onHome && section === "venue"} />
        <li>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event(OPEN_MOBILE_MENU_EVENT))}
            aria-controls="mobile-nav"
            aria-haspopup="true"
            className={tabClass(false)}
          >
            <Menu aria-hidden className="size-6" />
            <span className={labelClass}>{labels.menu}</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}

const labelClass = "max-w-full truncate px-0.5 font-display text-[0.8rem] font-semibold uppercase leading-none tracking-wide";

function tabClass(active: boolean) {
  return cn(
    "relative flex min-h-16 w-full flex-col items-center justify-center gap-1 rounded-xl text-ink/75 transition-colors active:bg-blush-50",
    active && "text-ink after:absolute after:inset-x-1/4 after:top-0 after:h-1 after:rounded-b-full after:bg-tangerine",
  );
}

function Tab({
  href,
  label,
  icon: Icon,
  active,
  onClick,
}: {
  href: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  active: boolean;
  onClick?: () => void;
}) {
  return (
    <li>
      <Link href={href} onClick={onClick} aria-current={active ? "location" : undefined} className={tabClass(active)}>
        <Icon aria-hidden className={cn("size-6", active && "stroke-[2.5]")} />
        <span className={labelClass}>{label}</span>
      </Link>
    </li>
  );
}
