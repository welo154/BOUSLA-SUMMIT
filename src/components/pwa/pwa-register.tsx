"use client";

import { useEffect } from "react";
import { clearOfflineTicket } from "@/lib/pwa/offline-ticket";

const REFRESH_KEY = "bousla:offline-page";
const DAY = 24 * 60 * 60 * 1000;

/**
 * Registers the service worker (production only: it would fight dev HMR),
 * keeps the cached offline page in the current language, and wipes the
 * device copy of the ticket after sign-out.
 */
export function PwaRegister() {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("signed_out")) clearOfflineTicket();

    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then(async () => {
        const reg = await navigator.serviceWorker.ready;
        const lang = document.documentElement.lang;
        let last: { lang?: string; at?: number } = {};
        try {
          last = JSON.parse(localStorage.getItem(REFRESH_KEY) ?? "{}");
        } catch {}
        // The SW caches /offline when it installs; re-cache it when the
        // language changes or once a day so it follows new deploys.
        if (!last.lang) {
          localStorage.setItem(REFRESH_KEY, JSON.stringify({ lang, at: Date.now() }));
        } else if (last.lang !== lang || Date.now() - (last.at ?? 0) > DAY) {
          reg.active?.postMessage({ type: "refresh-offline" });
          localStorage.setItem(REFRESH_KEY, JSON.stringify({ lang, at: Date.now() }));
        }
      })
      .catch(() => undefined);
  }, []);
  return null;
}
