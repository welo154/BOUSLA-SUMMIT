"use client";

import { useEffect } from "react";
import { clearOfflineTicket, saveOfflineTicket, type OfflineTicket } from "@/lib/pwa/offline-ticket";

/**
 * Keeps this device's offline copy of the ticket in step with the dashboard:
 * saved while the ticket is active (QR shown), removed when it isn't.
 */
export function OfflineTicketSync({ ticket }: { ticket: Omit<OfflineTicket, "v" | "savedAt"> | null }) {
  const key = ticket ? JSON.stringify(ticket) : null;
  useEffect(() => {
    if (key) saveOfflineTicket(JSON.parse(key));
    else clearOfflineTicket();
  }, [key]);
  return null;
}
