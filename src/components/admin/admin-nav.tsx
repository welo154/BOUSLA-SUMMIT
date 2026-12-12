"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/**
 * Admin section tabs. On phones the row scrolls sideways and stays pinned
 * under the site header, and the current tab is scrolled into view so you
 * can always see where you are.
 */
export function AdminNav({ links }: { links: { href: string; label: string }[] }) {
  const pathname = usePathname();
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const active = listRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    active?.scrollIntoView({ block: "nearest", inline: "center", behavior: "instant" as ScrollBehavior });
  }, [pathname]);

  return (
    <nav
      aria-label="Admin"
      className="sticky top-16 z-20 -mx-4 overflow-x-auto overscroll-x-contain bg-[#faf7ff]/95 px-4 py-2 backdrop-blur-sm [scrollbar-width:none] sm:top-20 sm:-mx-6 sm:px-6 lg:static lg:bg-transparent lg:backdrop-blur-none"
    >
      <ul ref={listRef} className="flex min-w-max gap-2">
        {links.map((l) => {
          const active = l.href === "/admin" ? pathname === "/admin" : pathname.startsWith(l.href);
          return (
            <li key={l.href}>
              <Link
                href={l.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 items-center rounded-full border-2 border-ink px-4 font-display text-base font-medium uppercase tracking-wide",
                  active ? "bg-ink text-blush" : "bg-white hover:bg-blush-50",
                )}
              >
                {l.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
