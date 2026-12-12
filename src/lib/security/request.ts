import "server-only";
import { headers } from "next/headers";
import { publicEnv } from "@/lib/env-public";

/**
 * Client IP for rate limiting. Prefers the headers Vercel's edge sets itself
 * (a client can't forge them), then falls back to x-forwarded-for.
 */
export async function clientIp(): Promise<string> {
  const h = await headers();
  const trusted = h.get("x-vercel-forwarded-for") ?? h.get("x-real-ip");
  if (trusted) return trusted.split(",")[0]!.trim();
  const fwd = h.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return "unknown";
}

function allowedOrigins(): Set<string> {
  const set = new Set<string>([publicEnv.siteUrl]);
  if (process.env.VERCEL_URL) set.add(`https://${process.env.VERCEL_URL}`);
  if (process.env.NODE_ENV !== "production") {
    set.add("http://localhost:3000");
    set.add("http://127.0.0.1:3000");
  }
  return set;
}

/**
 * CSRF protection for cookie-authenticated JSON route handlers.
 * Requires a same-origin `Origin` header (or same-origin Sec-Fetch-Site) and a
 * JSON content type, which also forces a CORS preflight for cross-site calls.
 * (Server Actions get equivalent Origin checks from Next.js.)
 */
export function verifySameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  if (!origin) return site === "same-origin";
  if (allowedOrigins().has(origin)) return true;
  try {
    return host !== null && new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function isJsonRequest(request: Request): boolean {
  return (request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json");
}

/** Reads a JSON body with a hard size limit. */
export async function readJsonLimited(request: Request, maxBytes = 4096): Promise<unknown> {
  const len = Number(request.headers.get("content-length") ?? "0");
  if (len > maxBytes) throw new BodyTooLargeError();
  const text = await request.text();
  if (Buffer.byteLength(text) > maxBytes) throw new BodyTooLargeError();
  return JSON.parse(text);
}

export class BodyTooLargeError extends Error {
  constructor() {
    super("request body too large");
  }
}

/** Only allow same-site relative redirect targets (prevents open redirects). */
export function safeNextPath(next: string | null | undefined, fallback = "/dashboard"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  if (/[\r\n]/.test(next)) return fallback;
  return next;
}
