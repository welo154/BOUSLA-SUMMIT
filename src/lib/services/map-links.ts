import "server-only";
import { extractUrl, isShortMapLink, parseCoordinates, type LatLng } from "@/lib/bus-tracking";
import { log } from "@/lib/log";

export type ResolveMapLinkResult =
  | { outcome: "resolved"; location: LatLng }
  /** The link opened, but on a place name or search with no position in it. */
  | { outcome: "no_position" }
  /** Not a short Google Maps link, or it could not be opened. */
  | { outcome: "invalid" };

const MAX_HOPS = 5;
const TIMEOUT_MS = 6000;

/** Hosts a short map link may redirect through (anything else is refused, so this can't be pointed elsewhere). */
function isGoogleHost(host: string): boolean {
  const h = host.toLowerCase();
  return (
    h === "goo.gl" ||
    h === "maps.app.goo.gl" ||
    h === "g.co" ||
    h === "google.com" ||
    /^(?:[a-z0-9-]+\.)*google\.(?:com|com\.eg|co\.uk|de|fr|ae|com\.sa)$/.test(h)
  );
}

/**
 * Opens a short Google Maps link (maps.app.goo.gl/…, goo.gl/maps/…) and reads
 * the position from where it redirects to. Only https Google hosts are
 * followed, and the page body is never read.
 */
export async function resolveShortMapLink(input: string, fetchImpl: typeof fetch = fetch): Promise<ResolveMapLinkResult> {
  const first = extractUrl(input);
  if (!first || !isShortMapLink(first)) return { outcome: "invalid" };

  let url = first;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return { outcome: "invalid" };
    }
    if (u.protocol !== "https:" || !isGoogleHost(u.hostname)) return { outcome: "invalid" };

    const found = hop > 0 ? parseCoordinates(decodeSafe(url)) : null;
    if (found) return { outcome: "resolved", location: found };

    let res: Response;
    try {
      res = await fetchImpl(u.toString(), {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { "user-agent": "Mozilla/5.0 (compatible; BouslaSummit/1.0)" },
        cache: "no-store",
      });
    } catch (e) {
      log.warn("maps.short_link_fetch_failed", { error: e instanceof Error ? e.message : String(e) });
      return { outcome: "invalid" };
    }
    // Only the redirect target matters; drop the body.
    res.body?.cancel().catch(() => {});
    const next = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && next) {
      url = new URL(next, u).toString();
      continue;
    }
    // Landed on a page whose URL has no position (e.g. a search by name).
    return res.ok ? { outcome: "no_position" } : { outcome: "invalid" };
  }
  return { outcome: "invalid" };
}

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
