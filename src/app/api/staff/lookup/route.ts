import { lookupTicket } from "@/lib/services/checkin";
import { handleStaffScan } from "@/lib/services/staff-api";

/** Validates a scanned QR / typed reference. Never records attendance. */
export async function POST(request: Request) {
  return handleStaffScan(request, "staffLookup", (viewer, eventId, input) => lookupTicket(viewer.user.id, eventId, input));
}
