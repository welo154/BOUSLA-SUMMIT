"use client";

import { useEffect } from "react";

/**
 * One site-wide observer for motion:
 *  - adds `.is-in` to `[data-reveal]` elements as they scroll into view
 *    (including elements added later by client navigation);
 *  - publishes scroll position (`--sy`, px) and progress (`--sp`, 0–1) as CSS
 *    variables on <html> for parallax and the progress bar.
 * Does nothing visible for users who prefer reduced motion (CSS keeps
 * everything shown), and content is never hidden without JS.
 */
export function MotionProvider() {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("motion-ready", "motion-live");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");

    const reveal = (el: Element) => el.classList.add("is-in");
    const io =
      "IntersectionObserver" in window
        ? new IntersectionObserver(
            (entries) => {
              for (const e of entries) {
                if (e.isIntersecting) {
                  reveal(e.target);
                  io?.unobserve(e.target);
                }
              }
            },
            { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
          )
        : null;

    const scan = (node: ParentNode) => {
      node.querySelectorAll("[data-reveal]:not(.is-in)").forEach((el) => (io ? io.observe(el) : reveal(el)));
    };
    scan(document);

    const mo = new MutationObserver((mutations) => {
      for (const m of mutations) {
        m.addedNodes.forEach((n) => {
          if (n instanceof Element) {
            if (n.matches("[data-reveal]:not(.is-in)")) {
              if (io) io.observe(n);
              else reveal(n);
            }
            scan(n);
          }
        });
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });

    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const y = window.scrollY;
        const max = Math.max(1, root.scrollHeight - window.innerHeight);
        root.style.setProperty("--sp", String(Math.min(1, y / max)));
        if (!reduce.matches) root.style.setProperty("--sy", String(Math.round(y)));
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });

    return () => {
      io?.disconnect();
      mo.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);

  return null;
}

/**
 * Inline (pre-paint) script: hides reveal targets before first paint so they
 * don't flash, and un-hides everything if the provider never starts.
 */
export const MOTION_BOOT_SCRIPT = `(function(){try{var d=document.documentElement;if(!('IntersectionObserver' in window))return;d.classList.add('motion-ready');setTimeout(function(){if(!d.classList.contains('motion-live')){d.classList.remove('motion-ready');}},3000);}catch(e){}})();`;
