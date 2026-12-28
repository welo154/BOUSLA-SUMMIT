import { parseCoordinates, type LatLng } from "./bus-tracking";
import type { Locale } from "./constants";

/** The venue columns of an event row (edited in /admin/settings). */
export interface VenueFields {
  venue_name_en: string | null;
  venue_name_ar: string | null;
  venue_address_en: string | null;
  venue_address_ar: string | null;
  map_url?: string | null;
}

export interface Venue {
  name: string;
  address: string | null;
  /** Opens the place in Google Maps (the organiser's own link when set). */
  mapUrl: string;
  /** Turn-by-turn directions from wherever the visitor is. */
  directionsUrl: string;
  /** Keyless Google Maps embed, labelled in the page language. */
  embedUrl: string;
}

/**
 * Everything the site, tickets and emails say about where a day happens.
 * Comes only from the event row, so changing the venue needs no code change.
 * Null while the venue has no name: callers show "To be announced" and no map
 * or directions, even if an address or map link was left behind.
 */
export function eventVenue(event: VenueFields, locale: Locale): Venue | null {
  const ar = locale === "ar";
  const name = ar ? event.venue_name_ar || event.venue_name_en : event.venue_name_en || event.venue_name_ar;
  if (!name) return null;
  const address = (ar ? event.venue_address_ar || event.venue_address_en : event.venue_address_en || event.venue_address_ar) || null;
  const at = event.map_url ? parseCoordinates(event.map_url) : null;
  const place = at
    ? `${at.lat},${at.lng}`
    : [event.venue_name_en || event.venue_name_ar, event.venue_address_en || event.venue_address_ar].filter(Boolean).join(", ");
  const query = encodeURIComponent(place);
  return {
    name,
    address,
    mapUrl: event.map_url || `https://www.google.com/maps/search/?api=1&query=${query}`,
    directionsUrl: `https://www.google.com/maps/dir/?api=1&destination=${query}&travelmode=driving`,
    embedUrl: `https://www.google.com/maps?q=${query}&hl=${locale}&z=16&output=embed`,
  };
}

/** The venue's pin for the live bus map: needs a name and a map link that carries a position. */
export function venuePosition(event: VenueFields): (LatLng & { name_en: string; name_ar: string }) | null {
  const en = eventVenue(event, "en");
  const ar = eventVenue(event, "ar");
  const at = event.map_url ? parseCoordinates(event.map_url) : null;
  return en && ar && at ? { ...at, name_en: en.name, name_ar: ar.name } : null;
}
