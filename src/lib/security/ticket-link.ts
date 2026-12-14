import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Personal "open my ticket" link tokens: `<user id>.<signature>`.
 *
 * The signature is an HMAC of the user id and a per-student version number
 * (profiles.ticket_link_version). Bumping that number in the database
 * revokes every link sent so far without touching anyone else's. Pure
 * functions (no I/O) so they are unit-testable.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SIG_LENGTH = 32;

function sign(userId: string, version: number, key: Buffer): string {
  return createHmac("sha256", key).update(`ticket-link:v${version}:${userId}`).digest("base64url").slice(0, SIG_LENGTH);
}

export function makeTicketLinkToken(userId: string, version: number, key: Buffer): string {
  return `${userId}.${sign(userId.toLowerCase(), version, key)}`;
}

/** Splits a token without checking the signature (that needs the version). */
export function parseTicketLinkToken(token: string): { userId: string; signature: string } | null {
  if (typeof token !== "string" || token.length > 100) return null;
  const [userId, signature, extra] = token.split(".");
  if (extra !== undefined || !userId || !signature) return null;
  const id = userId.toLowerCase();
  if (!UUID.test(id) || !/^[A-Za-z0-9_-]+$/.test(signature) || signature.length !== SIG_LENGTH) return null;
  return { userId: id, signature };
}

export function verifyTicketLinkToken(token: string, version: number, key: Buffer): string | null {
  const parsed = parseTicketLinkToken(token);
  if (!parsed) return null;
  const expected = Buffer.from(sign(parsed.userId, version, key));
  const given = Buffer.from(parsed.signature);
  return expected.length === given.length && timingSafeEqual(expected, given) ? parsed.userId : null;
}
