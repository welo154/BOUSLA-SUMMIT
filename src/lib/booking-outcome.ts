import type { BookActionResult } from "@/app/actions/student";
import type { Day } from "@/lib/constants";

type BookingFailure = Extract<BookActionResult, { ok: false }>;

/** Turns a failed booking outcome (students, parents or staff) into the form's answer. */
export function bookFailure(result: { outcome: string; day?: Day }): BookingFailure {
  const day = "day" in result ? result.day : undefined;
  switch (result.outcome) {
    case "closed":
    case "event_not_found":
      return { ok: false, formError: "closed", day };
    case "sold_out":
      return { ok: false, formError: "sold_out", day };
    case "pending_order":
      return { ok: false, formError: "pending_order" };
    case "already_registered":
      return { ok: false, formError: "already_registered", day };
    case "grade_not_allowed":
      return { ok: false, fieldErrors: { schoolYear: "grade_not_allowed" }, formError: "grade_not_allowed" };
    case "grade_locked":
      return { ok: false, fieldErrors: { schoolYear: "grade_locked" }, formError: "grade_locked" };
    case "wrong_audience":
      return {
        ok: false,
        formError: "wrong_audience",
        registeredAs: (result as { attendee_type?: string }).attendee_type === "parent" ? "parent" : "student",
      };
    case "faculty_required":
    case "invalid_faculty":
      return { ok: false, fieldErrors: { facultyId: "faculty_unavailable" }, formError: "faculty_full" };
    case "faculty_full":
      return { ok: false, fieldErrors: { facultyId: "faculty_full" }, formError: "faculty_full" };
    // Points changed while the form was open (e.g. one was hidden).
    case "transport_required":
      return {
        ok: false,
        fieldErrors: { [day === "workshop" ? "workshopBus" : "summitBus"]: "transport_required" },
        formError: "transport_changed",
      };
    case "invalid_transport":
      return {
        ok: false,
        fieldErrors: { [day === "workshop" ? "workshopPointId" : "summitPointId"]: "transport_point_unavailable" },
        formError: "transport_changed",
      };
    case "transport_full":
      return {
        ok: false,
        fieldErrors: { [day === "workshop" ? "workshopPointId" : "summitPointId"]: "transport_point_full" },
        formError: "transport_full",
      };
    case "package_unavailable":
      return { ok: false, formError: "price_unavailable" };
    case "promo_invalid":
    case "promo_expired":
    case "promo_used_up":
    case "promo_already_used":
    case "promo_staff_code":
      return { ok: false, fieldErrors: { promoCode: result.outcome }, formError: "promo" };
    default:
      return { ok: false, formError: "failed" };
  }
}
