import { NextResponse } from "next/server";
import { getPublicAttendeeCount } from "@/lib/services/events";

/**
 * Public attendee count for the live counter on the home page: people
 * confirmed offline plus seats booked online. Polled by open pages, so the
 * answer is shared at the edge for a few seconds and the stats query behind
 * it is cached too (see getPublicAttendeeCount).
 */
export async function GET() {
  const count = await getPublicAttendeeCount();
  return NextResponse.json(
    { count },
    { headers: { "Cache-Control": "public, max-age=0, s-maxage=15, stale-while-revalidate=30" } },
  );
}
