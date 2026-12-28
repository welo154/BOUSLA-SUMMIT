"use client";

import { useEffect } from "react";

/**
 * Same condition as the `motion-desk` variant in globals.css: computers only.
 * Phones and tablets get a still page, because constant motion made iOS close
 * the home page ("A problem repeatedly occurred").
 */
const DESK_MOTION = "(prefers-reduced-motion: no-preference) and (hover: hover) and (pointer: fine)";

/**
 * One site-wide observer for motion:
 *  - publishes scroll progress (`--sp`, 0–1) on the header's progress bar;
 *  - on computers only: adds `.is-in` to `[data-reveal]` elements as they
 *    scroll into view (including elements added later by client navigation),
 *    publishes the scroll position (`--sy`, px) on `.parallax` elements, and
 *    marks page sections `data-offscreen` so their animations pause.
 * The variables are set on the elements that use them, never on <html>: every
 * element inherits from <html>, so that would restyle the whole page on every
 * scroll frame. Content is never hidden without JS, on touch devices, or for
 * people who prefer reduced motion.
 */
export function MotionProvider() {
  useEffect(() => {
    const root = document.documentElement;
    const desk = window.matchMedia(DESK_MOTION).matches;

    let raf = 0;
    const publishScroll = () => {
      raf = 0;
      const y = window.scrollY;
      const max = Math.max(1, root.scrollHeight - window.innerHeight);
      const progress = String(Math.min(1, y / max));
      document.querySelectorAll<HTMLElement>(".scroll-progress").forEach((el) => el.style.setProperty("--sp", progress));
      if (desk) {
        const sy = String(Math.round(y));
        document.querySelectorAll<HTMLElement>(".parallax").forEach((el) => el.style.setProperty("--sy", sy));
      }
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(publishScroll);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });

    const stopMotion = desk ? startDeskMotion(root) : undefined;

    return () => {
      stopMotion?.();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);

  return null;
}

/** Scroll reveals, and pausing the animations of sections that are off screen. */
function startDeskMotion(root: HTMLElement) {
  const reveal = (el: Element) => el.classList.add("is-in");

  // Elements already on screen at first paint stay shown (no flash); only
  // content below the fold is hidden and animated in as it scrolls into
  // view. Done here rather than in an inline <script>, which React warns
  // about whenever the root layout re-renders on the client.
  document.querySelectorAll("[data-reveal]").forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.top < window.innerHeight && r.bottom > 0) reveal(el);
  });
  root.classList.add("motion-ready");

  if (!("IntersectionObserver" in window)) {
    root.classList.remove("motion-ready");
    return () => undefined;
  }

  const reveals = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          reveal(e.target);
          reveals.unobserve(e.target);
        }
      }
    },
    { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
  );
  // A little early, so a section is already moving when it comes into view.
  const sections = new IntersectionObserver(
    (entries) => {
      for (const e of entries) e.target.toggleAttribute("data-offscreen", !e.isIntersecting);
    },
    { rootMargin: "150px 0px" },
  );

  // Observing an element again is a no-op, so rescanning is safe.
  const scan = () => {
    document.querySelectorAll("[data-reveal]:not(.is-in)").forEach((el) => reveals.observe(el));
    document.querySelectorAll("main > *").forEach((el) => sections.observe(el));
  };
  scan();

  // Page changes add new elements; plain text updates (the live counters) don't.
  const mo = new MutationObserver((mutations) => {
    if (mutations.some((m) => [...m.addedNodes].some((n) => n instanceof Element))) scan();
  });
  mo.observe(document.body, { childList: true, subtree: true });

  return () => {
    reveals.disconnect();
    sections.disconnect();
    mo.disconnect();
  };
}
