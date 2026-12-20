import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize } from "@/lib/services/auth";
import { readReceipt } from "@/lib/services/booking";

/** Streams a receipt screenshot to an admin or payment approver through our own origin. */
export async function GET(_request: Request, ctx: RouteContext<"/api/admin/receipts/[orderId]">) {
  const viewer = await authorize("approver");
  if (!viewer) return new NextResponse("Forbidden", { status: 403 });
  const { orderId } = await ctx.params;
  if (!z.uuid().safeParse(orderId).success) return new NextResponse("Not found", { status: 404 });
  const receipt = await readReceipt(orderId);
  if (!receipt) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(receipt.bytes, {
    headers: {
      "Content-Type": receipt.type,
      "Cache-Control": "private, no-store",
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
