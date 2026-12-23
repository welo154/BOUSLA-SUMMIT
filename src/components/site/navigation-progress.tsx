"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * Slim bar across the top of the screen while a page change is in progress.
 * It starts on a click on any same-site link and finishes as soon as the new
 * URL is showing, so every navigation gives feedback within one frame, even
 * before the loading screen or the page arrives.
 */
export function NavigationProgress() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const current = search ? `${pathname}?${search}` : pathname;
  // The URL a navigation started from; once the shown URL differs, it's done.
  const [from, setFrom] = useState<string | null>(null);

  useEffect(() => {
    let timeout = 0;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || !a.href || a.hasAttribute("download")) return;
      if (a.target && a.target !== "_self") return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      // Same page (or an in-page #anchor): nothing to load.
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      setFrom(window.location.pathname + window.location.search);
      // Never leave the bar stuck if a navigation is cancelled or fails.
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => setFrom(null), 15000);
    };
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.clearTimeout(timeout);
    };
  }, []);

  const state = from === null ? "idle" : from === current ? "loading" : "done";
  return <div aria-hidden className="nav-progress" data-state={state} />;
}
