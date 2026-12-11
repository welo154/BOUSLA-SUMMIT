/**
 * The copy of the student's ticket kept on their own device so the QR opens
 * at the entrance without signal. Written only by the signed-in dashboard,
 * removed on sign-out or when the ticket stops being active. Holds exactly
 * what the dashboard already shows (and lets them download as a PNG).
 */
export const OFFLINE_TICKET_KEY = "bousla:offline-ticket";
const VERSION = 1;

export interface OfflineTicket {
  v: typeof VERSION;
  holderName: string;
  reference: string;
  qrSvg: string;
  eventTitle: string;
  dateText: string;
  venueText: string;
  transportText: string | null;
  locale: string;
  savedAt: string;
}

export function parseOfflineTicket(raw: string | null): OfflineTicket | null {
  if (!raw) return null;
  try {
    const t = JSON.parse(raw) as Partial<OfflineTicket>;
    if (t.v !== VERSION) return null;
    const strings = [t.holderName, t.reference, t.qrSvg, t.eventTitle, t.dateText, t.venueText, t.locale, t.savedAt];
    if (!strings.every((s) => typeof s === "string" && s.length > 0)) return null;
    // Only ever render an SVG produced by the qrcode library.
    if (!/^<svg[\s>]/.test(t.qrSvg!.trim()) || /<script|on\w+=/i.test(t.qrSvg!)) return null;
    if (t.transportText != null && typeof t.transportText !== "string") return null;
    return t as OfflineTicket;
  } catch {
    return null;
  }
}

export function loadOfflineTicket(): OfflineTicket | null {
  try {
    return parseOfflineTicket(localStorage.getItem(OFFLINE_TICKET_KEY));
  } catch {
    return null;
  }
}

export function saveOfflineTicket(ticket: Omit<OfflineTicket, "v" | "savedAt">): void {
  try {
    const record: OfflineTicket = { ...ticket, v: VERSION, savedAt: new Date().toISOString() };
    localStorage.setItem(OFFLINE_TICKET_KEY, JSON.stringify(record));
  } catch {
    // Private mode / storage full: the online ticket still works.
  }
}

export function clearOfflineTicket(): void {
  try {
    localStorage.removeItem(OFFLINE_TICKET_KEY);
  } catch {
    // ignore
  }
}

/** iPhone/iPad, including iPadOS that reports itself as a Mac. */
export function isIos(ua: string, platform: string, maxTouchPoints: number): boolean {
  return /iphone|ipad|ipod/i.test(ua) || (platform === "MacIntel" && maxTouchPoints > 1);
}
