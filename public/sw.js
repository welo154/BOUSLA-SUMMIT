/*
 * Bousla Summit service worker.
 *
 * Deliberately small and conservative:
 *  - Pages (navigations) always go to the network and are NEVER cached, so
 *    no signed-in, admin, staff or auth response is ever stored. When the
 *    network fails, the pre-cached /offline page is shown instead; it renders
 *    the ticket the dashboard saved on this device (localStorage).
 *  - Build assets (/_next/static, hashed and immutable), brand images and
 *    icons are cache-first so the app shell and the offline page load
 *    without signal.
 *  - Everything else (API routes, server actions, RSC requests, Supabase,
 *    cross-origin) is not touched.
 */
const VERSION = "v1";
const SHELL_CACHE = `bousla-shell-${VERSION}`;
const STATIC_CACHE = `bousla-static-${VERSION}`;
const OFFLINE_URL = "/offline";
const PRECACHE = ["/brand/icon-192.png", "/brand/icon-512.png", "/brand/bousla-logo-pink.svg", "/icon.svg"];

/**
 * Fetches /offline plus the JS, CSS, fonts and images it needs into the shell
 * cache (kept apart from the bounded runtime cache so nothing evicts it).
 */
async function cacheOfflinePage() {
  const res = await fetch(OFFLINE_URL, { cache: "no-store", credentials: "same-origin" });
  if (!res.ok || res.redirected) throw new Error(`offline page: ${res.status}`);
  const html = await res.clone().text();
  const shell = await caches.open(SHELL_CACHE);

  const assets = new Set([...(html.match(/\/_next\/static\/[^"'\s<>\\)]+/g) || []), ...PRECACHE]);
  for (const css of [...assets].filter((a) => a.endsWith(".css"))) {
    try {
      const text = await (await fetch(css)).text();
      for (const m of text.match(/\/_next\/static\/media\/[^"'\s)]+/g) || []) assets.add(m);
    } catch {
      // Best effort: the page still works with fallback fonts.
    }
  }
  await Promise.all(
    [...assets].map(async (url) => {
      if (await shell.match(url)) return;
      try {
        const r = await fetch(url);
        if (r.ok) await shell.put(url, r);
      } catch {
        // ignore single asset failures
      }
    }),
  );
  await shell.put(OFFLINE_URL, res);
  // Drop files of older builds that this offline page no longer uses.
  for (const req of await shell.keys()) {
    const path = new URL(req.url).pathname;
    if (path !== OFFLINE_URL && !assets.has(path)) await shell.delete(req);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(cacheOfflinePage().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, STATIC_CACHE]);
      for (const key of await caches.keys()) {
        if (key.startsWith("bousla-") && !keep.has(key)) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  // Sent by the page when the language changes, so the offline page matches.
  if (event.data && event.data.type === "refresh-offline") {
    event.waitUntil(cacheOfflinePage().catch(() => undefined));
  }
});

function isStaticAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/brand/") ||
    url.pathname === "/icon.svg" ||
    url.pathname === "/apple-icon.png" ||
    url.pathname === "/favicon.ico"
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const offline = await caches.match(OFFLINE_URL, { cacheName: SHELL_CACHE });
        return offline || Response.error();
      }),
    );
    return;
  }

  if (isStaticAsset(url)) {
    // Hashed build files never change: cache-first. Brand images and icons
    // can change between deploys: serve the cached copy, refresh in background.
    const immutable = url.pathname.startsWith("/_next/static/");
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC_CACHE);
        const hit = await caches.match(request);
        const refresh = fetch(request).then(async (res) => {
          if (res.ok && res.type === "basic") {
            await cache.put(request, res.clone());
            await trim(cache);
          }
          return res;
        });
        if (hit) {
          if (!immutable) event.waitUntil(refresh.catch(() => undefined));
          return hit;
        }
        return refresh;
      })(),
    );
  }
});

/** Keeps the asset cache bounded as old builds' files pile up. */
async function trim(cache, max = 250) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}
