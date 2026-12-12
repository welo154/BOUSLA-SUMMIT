import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { log } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";
import { parseTrackerRequest } from "@/lib/tracker-protocol";

/**
 * Location endpoint for the background tracker app (Traccar Client) on each
 * bus. No session: the bus is identified by its secret tracker token (the
 * app's device identifier), of which only the SHA-256 hash is stored.
 * Answers 200 for anything the app shouldn't retry (including a finished
 * trip), so its offline buffer doesn't grow forever.
 */
const MAX_BODY = 64 * 1024;

async function handle(request: NextRequest): Promise<NextResponse> {
  let form: URLSearchParams | undefined;
  let json: unknown;
  if (request.method === "POST") {
    const text = await request.text();
    if (text.length > MAX_BODY) return new NextResponse(null, { status: 413 });
    const type = request.headers.get("content-type") ?? "";
    if (type.includes("json") || text.trimStart().startsWith("{")) {
      try {
        json = JSON.parse(text);
      } catch {
        return new NextResponse(null, { status: 400 });
      }
    } else if (text) {
      form = new URLSearchParams(text);
    }
  }
  const fix = parseTrackerRequest(request.nextUrl.searchParams, { form, json });
  if (!fix) return new NextResponse(null, { status: 400 });

  const { data, error } = await adminClient().rpc("bus_report_location_by_token", {
    p_token_hash: `\\x${createHash("sha256").update(fix.token).digest("hex")}`,
    p_lat: fix.lat,
    p_lng: fix.lng,
    p_accuracy_m: fix.accuracy,
    p_heading: fix.heading,
    p_speed_mps: fix.speedMps,
    p_battery: fix.battery,
    p_recorded_at: fix.recordedAt?.toISOString() ?? null,
  });
  if (error) {
    log.error("track.failed", { error: error.message });
    return new NextResponse(null, { status: 503 });
  }
  const outcome = (data as { outcome: string }).outcome;
  // Unknown or switched-off link: tell the app (it shows a send error).
  if (outcome === "not_found") return new NextResponse(null, { status: 401 });
  return new NextResponse(null, { status: 200 });
}

export const GET = handle;
export const POST = handle;
