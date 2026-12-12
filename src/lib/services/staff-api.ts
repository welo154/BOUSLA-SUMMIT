import "server-only";
import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { rateLimit, type LimitName } from "@/lib/security/rate-limit";
import { BodyTooLargeError, isJsonRequest, readJsonLimited, verifySameOrigin } from "@/lib/security/request";
import { scanRequestSchema, type ScanRequest } from "@/lib/validation";
import { authorize, type Viewer } from "./auth";
import type { ScanResult } from "./checkin";
import { getCurrentEvent, getEventForDay } from "./events";

const noStore = { "Cache-Control": "no-store" };

export function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: noStore });
}

/**
 * Shared guard for staff scanner endpoints: CSRF (same-origin + JSON),
 * size limit, server-side staff authorization, rate limit and schema.
 */
export async function handleStaffScan(
  request: Request,
  limitName: LimitName,
  run: (viewer: Viewer, eventId: string, input: ScanRequest) => Promise<ScanResult | "error">,
) {
  if (!verifySameOrigin(request) || !isJsonRequest(request)) return json({ error: "forbidden" }, 403);

  const viewer = await authorize("staff");
  if (!viewer) return json({ error: "forbidden" }, 403);

  let body: unknown;
  try {
    body = await readJsonLimited(request, 2048);
  } catch (err) {
    return json({ error: err instanceof BodyTooLargeError ? "too_large" : "bad_request" }, err instanceof BodyTooLargeError ? 413 : 400);
  }
  const parsed = scanRequestSchema.safeParse(body);
  if (!parsed.success) return json({ error: "bad_request" }, 400);

  const limit = await rateLimit("reference" in parsed.data ? "staffManual" : limitName, viewer.user.id);
  if (!limit.allowed) return json({ error: "rate_limited" }, 429);

  // Only configured events can be scanned for: the day maps to an event server-side.
  const event = parsed.data.day ? await getEventForDay(parsed.data.day) : await getCurrentEvent();
  if (!event) return json({ error: parsed.data.day ? "bad_request" : "server_error" }, parsed.data.day ? 400 : 503);

  try {
    const result = await run(viewer, event.id, parsed.data);
    if (result === "error") return json({ error: "server_error" }, 500);
    return json(result);
  } catch (err) {
    log.error("staff_api.unhandled", { error: err instanceof Error ? err.message : "unknown" });
    return json({ error: "server_error" }, 500);
  }
}
