import "server-only";
import { createHmac } from "node:crypto";
import { ticketSecrets } from "@/lib/env";
import type { TicketKeys } from "./tickets";

export function ticketKeys(): TicketKeys {
  return ticketSecrets();
}

/** Pseudonymous key for rate-limit counters (no raw IPs/emails stored). */
export function pseudonymize(namespace: string, value: string): string {
  return createHmac("sha256", ticketSecrets().hmacKey).update(`${namespace}:${value}`).digest("base64url").slice(0, 32);
}
