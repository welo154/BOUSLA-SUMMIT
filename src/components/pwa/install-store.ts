"use client";

import { useSyncExternalStore } from "react";
import { isIos } from "@/lib/pwa/offline-ticket";

/** Chrome/Edge/Samsung Internet's deferred install prompt (not in lib.dom yet). */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export type InstallMode = "prompt" | "ios" | null;

let deferred: BeforeInstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

if (typeof window !== "undefined") {
  const early = (window as Window & { __bouslaInstall?: BeforeInstallPromptEvent }).__bouslaInstall;
  if (early) deferred = early;
  window.addEventListener("beforeinstallprompt", (e) => {
    // Keep the browser's own mini-infobar from popping up over the page; we
    // offer install from the menu and the ticket page instead.
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    deferred = null;
    emit();
  });
}

export function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function getMode(): InstallMode {
  if (installed || isStandalone()) return null;
  if (deferred) return "prompt";
  if (isIos(navigator.userAgent, navigator.platform, navigator.maxTouchPoints)) return "ios";
  return null;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** How this browser can install the app right now (null: already installed or not offered). */
export function useInstallMode(): InstallMode {
  return useSyncExternalStore(subscribe, getMode, () => null);
}

/** Shows the browser's install dialog. Resolves true if the user accepted. */
export async function promptInstall(): Promise<boolean> {
  const e = deferred;
  if (!e) return false;
  deferred = null;
  await e.prompt();
  const { outcome } = await e.userChoice;
  if (outcome === "accepted") installed = true;
  emit();
  return outcome === "accepted";
}
