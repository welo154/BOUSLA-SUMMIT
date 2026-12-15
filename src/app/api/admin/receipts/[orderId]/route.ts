import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize } from "@/lib/services/auth";
import { readReceipt } from "@/lib/services/booking";

/** Streams a receipt screenshot (current, or `?r=<receipt id>` from the history) to an admin through our own origin. */
export async function GET(request: Request, ctx: RouteContext<"/api/admin/receipts/[orderId]">) {
  const viewer = await authorize("admin");
  if (!viewer) return new NextResponse("Forbidden", { status: 403 });
  const { orderId } = await ctx.params;
  if (!z.uuid().safeParse(orderId).success) return new NextResponse("Not found", { status: 404 });
  const receiptId = new URL(request.url).searchParams.get("r") ?? undefined;
  if (receiptId !== undefined && !z.uuid().safeParse(receiptId).success) return new NextResponse("Not found", { status: 404 });
  const receipt = await readReceipt(orderId, receiptId);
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
