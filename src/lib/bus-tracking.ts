/**
 * Live bus tracking: shared types and pure helpers (used by the admin live
 * map, the moderator page and the API). No server-only imports.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

export interface BusStopView {
  pointId: string;
  position: number;
  name_en: string;
  name_ar: string;
  /** "HH:MM:SS" Cairo wall clock, or null. */
  pickupTime: string | null;
  /** Where the checkpoint is on the map (null = not set yet). */
  location: LatLng | null;
  reachedAt: string | null;
  /** Riders booked at this checkpoint for the day (all buses). */
  riders: number;
}

export interface BusView {
  id: string;
  name: string;
  plate: string | null;
  sortOrder: number;
  moderatorEmail: string | null;
  tripStartedAt: string | null;
  tripFinishedAt: string | null;
  position: (LatLng & { accuracyM: number | null; headingDeg: number | null; speedMps: number | null; seenAt: string }) | null;
  battery: number | null;
  /** Where the latest position came from: this web page or the tracker app. */
  source: "web" | "app" | null;
  /** When the tracker-app link was made (null = no tracker app set up). */
  trackerLinkedAt: string | null;
  stops: BusStopView[];
  /** Recent positions, oldest first (admin map only). */
  trail: [number, number][];
}

export interface BusBoard {
  generatedAt: string;
  buses: BusView[];
  /** Where the buses are heading (the day's venue), when known. */
  destination: (LatLng & { name_en: string; name_ar: string }) | null;
}

export type TripState = "not_started" | "on_the_way" | "arrived";
/** How fresh the bus's last location is. */
export type SignalState = "live" | "delayed" | "lost" | "none";

/** No update for this long: the admin sees "delayed". */
export const SIGNAL_DELAYED_MS = 60_000;
/** No update for this long: "signal lost" (phone locked, no network, app closed). */
export const SIGNAL_LOST_MS = 3 * 60_000;
/** How often the moderator's phone sends its position while sharing. */
export const PING_INTERVAL_MS = 10_000;
/** How often the admin live map refreshes. */
export const BOARD_REFRESH_MS = 10_000;

export function tripState(bus: Pick<BusView, "tripStartedAt" | "tripFinishedAt">): TripState {
  if (bus.tripFinishedAt) return "arrived";
  if (bus.tripStartedAt) return "on_the_way";
  return "not_started";
}

export function signalState(seenAt: string | null | undefined, now: number = Date.now()): SignalState {
  if (!seenAt) return "none";
  const age = now - new Date(seenAt).getTime();
  if (age < SIGNAL_DELAYED_MS) return "live";
  if (age < SIGNAL_LOST_MS) return "delayed";
  return "lost";
}

export function busProgress(stops: Pick<BusStopView, "reachedAt">[]): { reached: number; total: number } {
  return { reached: stops.filter((s) => s.reachedAt).length, total: stops.length };
}

/** The first checkpoint on the route not reached yet (route order). */
export function nextStop<T extends Pick<BusStopView, "reachedAt" | "position">>(stops: T[]): T | null {
  return [...stops].sort((a, b) => a.position - b.position).find((s) => !s.reachedAt) ?? null;
}

/** Riders expected on this bus (sum over its checkpoints). */
export function busRiders(stops: Pick<BusStopView, "riders">[]): number {
  return stops.reduce((n, s) => n + s.riders, 0);
}

const inRange = (lat: number, lng: number) =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

/**
 * Reads a map position from what an organiser pastes: "30.05, 31.33", or a
 * Google Maps / OpenStreetMap link (…/@30.05,31.33,15z, ?q=30.05,31.33,
 * !3d30.05!4d31.33, #map=16/30.05/31.33, mlat=…&mlon=…).
 */
export function parseCoordinates(input: string): LatLng | null {
  // Google Maps' "Share" text is "Place name https://…": read the link.
  const s = (extractUrl(input) ?? input).trim();
  if (!s) return null;
  const num = String.raw`(-?\d{1,3}(?:\.\d+)?)`;
  const sep = String.raw`(?:,|%2C)(?:\s|\+|%20)*`;
  const patterns = [
    new RegExp(String.raw`!3d${num}!4d${num}`),
    new RegExp(String.raw`@${num},\s*${num}`),
    new RegExp(String.raw`[?&](?:q|query|ll|sll|daddr|destination|center)=(?:loc:)?${num}${sep}${num}`, "i"),
    new RegExp(String.raw`/maps/(?:search|place|dir)/(?:[^/]*/)?${num}${sep}${num}`, "i"),
    new RegExp(String.raw`#map=\d+(?:\.\d+)?/${num}/${num}`),
    new RegExp(String.raw`^${num}\s*[,\s]\s*${num}$`),
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (inRange(lat, lng)) return { lat, lng };
    }
  }
  const mlat = s.match(new RegExp(String.raw`[?&]mlat=${num}`));
  const mlon = s.match(new RegExp(String.raw`[?&]mlon=${num}`));
  if (mlat && mlon && inRange(Number(mlat[1]), Number(mlon[1]))) return { lat: Number(mlat[1]), lng: Number(mlon[1]) };
  return null;
}

/** The first http(s) link in a piece of text, or null. */
export function extractUrl(input: string): string | null {
  const m = input.match(/https?:\/\/[^\s<>"']+/i);
  return m ? m[0] : null;
}

/** Google's short map links (maps.app.goo.gl/…, goo.gl/maps/…), which carry no position until opened. */
export function isShortMapLink(input: string): boolean {
  const url = extractUrl(input);
  if (!url) return false;
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    return host === "maps.app.goo.gl" || (host === "goo.gl" && u.pathname.startsWith("/maps")) || (host === "g.co" && u.pathname.startsWith("/kgs/"));
  } catch {
    return false;
  }
}

/** Google Maps link that opens a pin at this position (app on phones, web elsewhere). */
export const googleMapsUrl = (p: LatLng): string => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;

export const formatCoordinates = (p: LatLng | null): string => (p ? `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}` : "");

/** Straight-line distance in metres (haversine). */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "12 s", "4 min", "1 h 5 min" ago, in the page language. */
export function formatAgo(iso: string | null | undefined, locale: "en" | "ar", now: number = Date.now()): string | null {
  if (!iso) return null;
  const sec = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  const rtf = new Intl.RelativeTimeFormat(locale === "ar" ? "ar-EG" : "en", { numeric: "auto", style: "short" });
  if (sec < 60) return rtf.format(-sec, "second");
  const min = Math.round(sec / 60);
  if (min < 60) return rtf.format(-min, "minute");
  return rtf.format(-Math.round(min / 60), "hour");
}

/** Wall-clock time (Cairo) of an ISO timestamp, e.g. "2:05 PM". */
export function formatCairoTime(iso: string | null | undefined, locale: "en" | "ar"): string | null {
  if (!iso) return null;
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-GB", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Africa/Cairo",
  }).format(new Date(iso));
}
