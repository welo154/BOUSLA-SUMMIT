/**
 * Reads a location sent by a background tracker app (Traccar Client, or
 * anything speaking the OsmAnd protocol) to /api/track. Three shapes are
 * accepted, as Traccar's own server does:
 *  - query parameters (GET) or form fields (POST): id/deviceid, lat, lon
 *    (or location=lat,lon), timestamp, speed (knots unless speedUnit),
 *    bearing/heading, accuracy/hacc, batt (percent);
 *  - JSON (Traccar Client 9+): { device_id, location: { timestamp,
 *    coords: { latitude, longitude, speed (m/s), heading, accuracy },
 *    battery: { level (0..1) } } }, where location may be a list (offline
 *    buffer) — the newest one is used.
 */

export interface TrackerFix {
  /** The bus's secret tracker token (the app's "device identifier"). */
  token: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  heading: number | null;
  speedMps: number | null;
  /** Percent 0–100. */
  battery: number | null;
  recordedAt: Date | null;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
};
const nonNeg = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 ? n : null;
};

/** Seconds or milliseconds since epoch, ISO 8601, or "yyyy-MM-dd HH:mm:ss" (UTC). */
export function parseTrackerTime(v: unknown): Date | null {
  if (v === null || v === undefined || v === "") return null;
  const s = String(v).trim();
  let d: Date;
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    d = new Date(n > 1e11 ? n : n * 1000);
  } else if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) {
    d = new Date(`${s.replace(" ", "T")}Z`);
  } else {
    d = new Date(s);
  }
  return Number.isNaN(d.getTime()) ? null : d;
}

const SPEED_TO_MPS: Record<string, number> = { kn: 0.514444, knots: 0.514444, kmh: 1 / 3.6, mps: 1, mph: 0.44704 };

const validCoords = (lat: number | null, lng: number | null): lat is number =>
  lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

const cleanToken = (v: unknown): string | null => {
  const s = typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
  return s.length >= 16 && s.length <= 128 && /^[A-Za-z0-9_-]+$/.test(s) ? s : null;
};

function fromParams(p: URLSearchParams): TrackerFix | null {
  const token = cleanToken(p.get("id") ?? p.get("deviceid"));
  let lat = num(p.get("lat"));
  let lng = num(p.get("lon") ?? p.get("lng"));
  const loc = p.get("location");
  if ((lat === null || lng === null) && loc) {
    const [a, b] = loc.split(",");
    lat = num(a);
    lng = num(b);
  }
  if (!token || !validCoords(lat, lng)) return null;
  const unit = (p.get("speedUnit") ?? "kn").toLowerCase();
  const speed = nonNeg(p.get("speed"));
  const heading = nonNeg(p.get("bearing") ?? p.get("heading"));
  const batt = nonNeg(p.get("batt"));
  return {
    token,
    lat,
    lng: lng!,
    accuracy: nonNeg(p.get("accuracy") ?? p.get("hacc")),
    heading: heading !== null && heading <= 360 ? heading : null,
    speedMps: speed !== null ? speed * (SPEED_TO_MPS[unit] ?? SPEED_TO_MPS.kn) : null,
    battery: batt !== null && batt <= 100 ? Math.round(batt) : null,
    recordedAt: parseTrackerTime(p.get("timestamp")),
  };
}

interface JsonLocation {
  timestamp?: unknown;
  coords?: { latitude?: unknown; longitude?: unknown; speed?: unknown; heading?: unknown; accuracy?: unknown };
  battery?: { level?: unknown };
}

function fromJson(body: unknown): TrackerFix | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { device_id?: unknown; location?: unknown };
  const token = cleanToken(b.device_id);
  if (!token) return null;
  const list = (Array.isArray(b.location) ? b.location : [b.location]).filter(
    (l): l is JsonLocation => Boolean(l) && typeof l === "object",
  );
  const newest = list
    .map((l) => ({ l, t: parseTrackerTime(l.timestamp)?.getTime() ?? 0 }))
    .sort((x, y) => y.t - x.t)[0]?.l;
  if (!newest?.coords) return null;
  const lat = num(newest.coords.latitude);
  const lng = num(newest.coords.longitude);
  if (!validCoords(lat, lng)) return null;
  const heading = nonNeg(newest.coords.heading);
  const level = num(newest.battery?.level);
  return {
    token,
    lat,
    lng: lng!,
    accuracy: nonNeg(newest.coords.accuracy),
    heading: heading !== null && heading <= 360 ? heading : null,
    speedMps: nonNeg(newest.coords.speed),
    battery: level !== null && level >= 0 && level <= 1 ? Math.round(level * 100) : null,
    recordedAt: parseTrackerTime(newest.timestamp),
  };
}

/** The location in a tracker request, or null if it carries none we can use. */
export function parseTrackerRequest(query: URLSearchParams, body: { form?: URLSearchParams; json?: unknown }): TrackerFix | null {
  if (body.json !== undefined) return fromJson(body.json);
  const merged = new URLSearchParams(query);
  body.form?.forEach((v, k) => merged.set(k, v));
  return fromParams(merged);
}

/**
 * Link that opens Traccar Client already set up for this bus
 * (org.traccar.client://config?url=…&id=…). Scanning its QR code with the
 * phone camera does the same.
 */
export function traccarSetupLink(serverUrl: string, token: string): string {
  const q = new URLSearchParams({ url: serverUrl, id: token, interval: "10", accuracy: "highest" });
  return `org.traccar.client://config?${q.toString()}`;
}

export const TRACCAR_ANDROID_URL = "https://play.google.com/store/apps/details?id=org.traccar.client";
export const TRACCAR_IOS_URL = "https://apps.apple.com/app/traccar-client/id843156974";
