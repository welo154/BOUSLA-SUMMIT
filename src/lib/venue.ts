import type { Locale } from "./constants";

/**
 * Main-day venue: Seven Pillars International School, New Administrative
 * Capital. Taken from the organisers' Google Maps link (place id below), so
 * directions land on the school itself rather than the city centre.
 */
export const venueLocation = {
  lat: 30.0265343,
  lng: 31.6816084,
  /** Google Maps place (CID) for the school. */
  cid: "6606674609873311458",
  plot: { en: "Plot H 10, Area MU23", ar: "قطعة H 10، منطقة MU23" },
  fullAddress: {
    en: "Plot H 10, Area MU23, New Administrative Capital, Cairo 11865",
    ar: "قطعة H 10، منطقة MU23، العاصمة الإدارية الجديدة، القاهرة 11865",
  },
} as const;

/** Opens the school's place page in Google Maps (app on phones). */
export function venueMapUrl(override?: string | null): string {
  return override || `https://www.google.com/maps?cid=${venueLocation.cid}`;
}

/** Turn-by-turn directions from wherever the visitor is. */
export function venueDirectionsUrl(): string {
  const { lat, lng } = venueLocation;
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
}

/** Keyless Google Maps embed, labelled in the page language. */
export function venueEmbedUrl(locale: Locale): string {
  return `https://www.google.com/maps?cid=${venueLocation.cid}&hl=${locale}&z=16&output=embed`;
}
