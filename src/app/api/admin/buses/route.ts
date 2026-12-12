import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { DAYS } from "@/lib/constants";
import { log } from "@/lib/log";
import { authorize } from "@/lib/services/auth";
import { getBusBoard } from "@/lib/services/buses";
import { getEventForDay } from "@/lib/services/events";

/** Live bus positions and checkpoint progress for the admin map (polled every ~10 s). */
export async function GET(request: NextRequest) {
  const viewer = await authorize("admin");
  if (!viewer) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const day = z.enum(DAYS).safeParse(request.nextUrl.searchParams.get("day"));
  if (!day.success) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const event = await getEventForDay(day.data);
  if (!event) return NextResponse.json({ error: "not_found" }, { status: 404 });
  try {
    const board = await getBusBoard(event.id, day.data);
    return NextResponse.json(board, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    log.error("buses.board_failed", { error: err instanceof Error ? err.message : String(err) });
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
