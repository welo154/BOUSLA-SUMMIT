"use client";

import { Menu, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

/** Fired by the bottom tab bar's Menu button to open this menu. */
export const OPEN_MOBILE_MENU_EVENT = "bousla:open-mobile-menu";

interface NavLink {
  href: string;
  label: string;
}

/** Touch + keyboard friendly disclosure menu (Escape closes, focus returns). */
export function MobileMenu({
  links,
  openLabel,
  closeLabel,
  footer,
}: {
  links: NavLink[];
  openLabel: string;
  closeLabel: string;
  footer: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Where focus goes back to on Escape: the control that opened the menu.
  const openerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const onOpen = () => {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setOpen(true);
    };
    window.addEventListener(OPEN_MOBILE_MENU_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_MOBILE_MENU_EVENT, onOpen);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        (openerRef.current ?? buttonRef.current)?.focus();
        openerRef.current = null;
      }
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    panelRef.current?.querySelector<HTMLElement>("a,button")?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <div className="lg:hidden">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls="mobile-nav"
        aria-label={open ? closeLabel : openLabel}
        onClick={() => {
          openerRef.current = null;
          setOpen((v) => !v);
        }}
        className="relative z-50 inline-flex size-12 items-center justify-center rounded-full border-brand bg-white shadow-brutal-sm active:translate-y-0.5 active:shadow-none"
      >
        {open ? <X aria-hidden className="size-6" /> : <Menu aria-hidden className="size-6" />}
      </button>
      {open ? (
        // Tap outside the panel to close it.
        <div aria-hidden className="fixed inset-0 z-[35] bg-ink/40" onClick={() => setOpen(false)} />
      ) : null}
      <div
        id="mobile-nav"
        ref={panelRef}
        hidden={!open}
        className="fixed inset-x-0 top-0 z-40 max-h-dvh overflow-y-auto overscroll-contain border-b-[3px] border-ink bg-blush-50 bg-dots px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-20 shadow-brutal"
      >
        <ul className="grid grid-cols-2 gap-3">
          {links.map((l) => (
            <li key={l.href}>
              <Link
                href={l.href}
                onClick={() => setOpen(false)}
                className="flex min-h-14 items-center rounded-2xl border-brand bg-white px-5 py-3 font-display text-xl font-semibold uppercase shadow-brutal-sm active:translate-y-0.5 active:shadow-none"
              >
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
        <div className="mt-6 flex flex-col gap-3 [&_a]:min-h-12 [&_a]:text-base [&_button]:min-h-12 [&_button]:text-base">{footer}</div>
      </div>
    </div>
  );
}
