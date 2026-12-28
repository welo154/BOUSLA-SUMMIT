import { NextResponse } from "next/server";
import { getPublicAttendeeCount, getPublicWorkshopSeats } from "@/lib/services/events";

/**
 * Public numbers for the live counters on the home page: summit attendees
 * (people confirmed offline plus seats booked online) and workshop seats. Polled by open pages, so the
 * answer is shared at the edge for a few seconds and the stats query behind
 * it is cached too (see getPublicAttendeeCount).
 */
export async function GET() {
  const [count, workshop] = await Promise.all([getPublicAttendeeCount(), getPublicWorkshopSeats()]);
  return NextResponse.json(
    { count, workshop },
    { headers: { "Cache-Control": "public, max-age=0, s-maxage=15, stale-while-revalidate=30" } },
  );
}
