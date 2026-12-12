import { NextResponse, type NextRequest } from "next/server";
import { rateLimit } from "@/lib/security/rate-limit";
import { exportStudentsCsv, writeAudit } from "@/lib/services/admin";
import { authorize } from "@/lib/services/auth";
import { resolveAdminDay } from "@/lib/services/admin-day";
import { studentFilterSchema } from "@/lib/validation";

/** Admin-only CSV export (formula-injection escaped, audited). */
export async function GET(request: NextRequest) {
  const viewer = await authorize("admin");
  if (!viewer) return new NextResponse("Forbidden", { status: 403 });
  const limit = await rateLimit("export", viewer.user.id);
  if (!limit.allowed) return new NextResponse("Too many requests", { status: 429 });
  const parsedFilters = studentFilterSchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsedFilters.success) return new NextResponse("Bad request", { status: 400 });
  const filters = parsedFilters.data;
  const sel = await resolveAdminDay(filters.day);
  if (!sel) return new NextResponse("Not configured", { status: 503 });
  const event = sel.event;
  const { csv, count } = await exportStudentsCsv(event.id, filters);
  await writeAudit(viewer.user.id, "students.export_csv", { count, day: sel.day, filters: { ...filters, page: undefined } });

  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="bousla-${sel.day}-students-${stamp}.csv"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
