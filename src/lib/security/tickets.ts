import "server-only";
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * QR admission ticket cryptography.
 *
 * - The admission token is 32 random bytes (256 bits) from the OS CSPRNG,
 *   encoded base64url. It contains no personal data.
 * - The QR payload is `BSL1:<token>`; the prefix lets the scanner reject
 *   unrelated QR codes (e.g. the public registration-page QR) locally.
 * - The database stores HMAC-SHA256(APP_HMAC_SECRET, token) for lookup, so a
 *   database leak alone does not reveal valid QR contents.
 * - For owner redisplay the token is also stored encrypted with AES-256-GCM
 *   (TICKET_ENCRYPTION_KEY), bound to the owner's user id as associated data.
 */

export const QR_PREFIX = "BSL1:";
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const QR_RE = /^BSL1:([A-Za-z0-9_-]{43})$/;
const REF_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32 (no I, L, O, U)
export const REFERENCE_RE = /^BSL-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;

export interface TicketKeys {
  encryptionKey: Buffer; // 32 bytes
  hmacKey: Buffer; // 32 bytes
}

export function generateAdmissionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function toQrPayload(token: string): string {
  if (!TOKEN_RE.test(token)) throw new Error("malformed admission token");
  return `${QR_PREFIX}${token}`;
}

/** Returns the token if `text` is a well-formed Bousla admission QR, else null. */
export function parseQrPayload(text: string): string | null {
  const m = QR_RE.exec(text.trim());
  return m ? m[1] : null;
}

export function hashToken(token: string, keys: Pick<TicketKeys, "hmacKey">): Buffer {
  return createHmac("sha256", keys.hmacKey).update(`ticket:${token}`).digest();
}

/** Postgres bytea hex literal for PostgREST RPC parameters. */
export function toByteaHex(buf: Buffer): string {
  return `\\x${buf.toString("hex")}`;
}

export function encryptToken(token: string, ownerId: string, keys: Pick<TicketKeys, "encryptionKey">): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keys.encryptionKey, iv);
  cipher.setAAD(Buffer.from(`owner:${ownerId}`));
  const ct = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${Buffer.concat([iv, ct, tag]).toString("base64url")}`;
}

export function decryptToken(payload: string, ownerId: string, keys: Pick<TicketKeys, "encryptionKey">): string {
  if (!payload.startsWith("v1.")) throw new Error("unsupported ticket ciphertext version");
  const raw = Buffer.from(payload.slice(3), "base64url");
  if (raw.length < 12 + 16 + 1) throw new Error("ticket ciphertext too short");
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(raw.length - 16);
  const ct = raw.subarray(12, raw.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", keys.encryptionKey, iv);
  decipher.setAAD(Buffer.from(`owner:${ownerId}`));
  decipher.setAuthTag(tag);
  const token = Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  if (!TOKEN_RE.test(token)) throw new Error("decrypted token malformed");
  return token;
}

/** Random, non-sequential human-readable reference, e.g. BSL-7KQ4-M2XD. */
export function generateReference(): string {
  const bytes = randomBytes(8);
  const chars = Array.from(bytes, (b) => REF_ALPHABET[b & 31]);
  return `BSL-${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
}

/** Normalises staff-typed references: case, spaces, common look-alikes. */
export function normalizeReference(input: string): string | null {
  let v = input.toUpperCase().replace(/[\s_\-–—]/g, "");
  if (v.startsWith("BSL")) v = v.slice(3);
  v = v.replace(/O/g, "0").replace(/[IL]/g, "1");
  if (!/^[0-9A-Z]{8}$/.test(v)) return null;
  const ref = `BSL-${v.slice(0, 4)}-${v.slice(4)}`;
  return REFERENCE_RE.test(ref) ? ref : null;
}

export function constantTimeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
