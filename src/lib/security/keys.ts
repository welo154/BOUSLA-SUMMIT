import "server-only";
import { createHmac } from "node:crypto";
import { serverEnv } from "@/lib/env";
import type { TicketKeys } from "./tickets";

export function ticketKeys(): TicketKeys {
  const env = serverEnv();
  return {
    encryptionKey: Buffer.from(env.TICKET_ENCRYPTION_KEY, "base64"),
    hmacKey: Buffer.from(env.APP_HMAC_SECRET, "base64"),
  };
}

/** Pseudonymous key for rate-limit counters (no raw IPs/emails stored). */
export function pseudonymize(namespace: string, value: string): string {
  const key = Buffer.from(serverEnv().APP_HMAC_SECRET, "base64");
  return createHmac("sha256", key).update(`${namespace}:${value}`).digest("base64url").slice(0, 32);
}
