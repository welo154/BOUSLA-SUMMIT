import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/security/rate-limit";
import { writeAudit } from "@/lib/services/admin";
import { authorize } from "@/lib/services/auth";
import { exportPromoCodesCsv } from "@/lib/services/promo-codes";

/** Admin-only CSV of one promo code list, to send to the school (formula-injection escaped, audited). */
export async function GET(request: NextRequest) {
  const viewer = await authorize("admin");
  if (!viewer) return new NextResponse("Forbidden", { status: 403 });
  const limit = await rateLimit("export", viewer.user.id);
  if (!limit.allowed) return new NextResponse("Too many requests", { status: 429 });
  const id = z.uuid().safeParse(request.nextUrl.searchParams.get("batch"));
  if (!id.success) return new NextResponse("Bad request", { status: 400 });
  const out = await exportPromoCodesCsv(id.data);
  if (!out) return new NextResponse("Not found", { status: 404 });
  await writeAudit(viewer.user.id, "promo_codes.export_csv", { batch_id: id.data, count: out.count });
  const slug = out.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "list";
  return new NextResponse(out.csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="bousla-promo-codes-${slug}.csv"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
