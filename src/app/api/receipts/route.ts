import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { RECEIPT_MAX_BYTES } from "@/lib/constants";
import { log } from "@/lib/log";
import { rateLimit } from "@/lib/security/rate-limit";
import { verifySameOrigin } from "@/lib/security/request";
import { getCurrentUser } from "@/lib/services/auth";
import { getOpenOrder, submitReceipt } from "@/lib/services/booking";
import { receiptNoteSchema } from "@/lib/validation";

const noStore = { "Cache-Control": "no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: noStore });

/**
 * Student uploads their InstaPay receipt (multipart: `file`, optional `note`).
 * The order is resolved from the session, never from the request. The image
 * type is sniffed from its bytes and it is stored in a private bucket.
 */
export async function POST(request: Request) {
  if (!verifySameOrigin(request)) return json({ outcome: "forbidden" }, 403);
  const len = Number(request.headers.get("content-length") ?? "0");
  if (len > RECEIPT_MAX_BYTES + 16_384) return json({ outcome: "too_large" }, 413);

  const user = await getCurrentUser();
  if (!user) return json({ outcome: "auth" }, 401);
  const limit = await rateLimit("receipt", user.id);
  if (!limit.allowed) return json({ outcome: "rate_limited" }, 429);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ outcome: "bad_request" }, 400);
  }
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return json({ outcome: "invalid_file" }, 400);
  if (file.size > RECEIPT_MAX_BYTES) return json({ outcome: "too_large" }, 413);
  const note = receiptNoteSchema.safeParse(form.get("note") ?? undefined);
  if (!note.success) return json({ outcome: "bad_request" }, 400);

  const order = await getOpenOrder(user.id);
  if (!order) return json({ outcome: "no_order" }, 404);

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const outcome = await submitReceipt(user.id, order.id, bytes, note.data);
    if (outcome === "submitted") revalidatePath("/dashboard");
    return json({ outcome }, outcome === "submitted" ? 200 : outcome === "error" ? 500 : 400);
  } catch (err) {
    log.error("receipt.unhandled", { error: err instanceof Error ? err.message : "unknown" });
    return json({ outcome: "error" }, 500);
  }
}
