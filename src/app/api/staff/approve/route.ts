import { approveCheckIn } from "@/lib/services/checkin";
import { handleStaffScan } from "@/lib/services/staff-api";

/**
 * Records admission after explicit staff approval. The ticket is re-resolved
 * from the QR/reference and fully re-validated in one atomic DB operation.
 */
export async function POST(request: Request) {
  return handleStaffScan(request, "staffApprove", (viewer, eventId, input) => approveCheckIn(viewer.user.id, eventId, input));
}
