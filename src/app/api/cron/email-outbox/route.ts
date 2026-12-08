import { NextResponse } from "next/server";
import { isEmailConfigured } from "@/lib/env";
import { constantTimeEqual } from "@/lib/security/tickets";
import { processOutbox } from "@/lib/services/email/outbox";

export const maxDuration = 60;

/**
 * Email outbox worker. Called by Vercel Cron (vercel.json) or any scheduler
 * with `Authorization: Bearer $CRON_SECRET`. Idempotent and safe to run
 * concurrently.
 */
export async function GET(request: Request) {
  // Read directly so a missing backend config still yields 401, not 500.
  const secret = process.env.CRON_SECRET && process.env.CRON_SECRET.length >= 24 ? process.env.CRON_SECRET : null;
  const header = request.headers.get("authorization") ?? "";
  if (!secret || !constantTimeEqual(header, `Bearer ${secret}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!isEmailConfigured()) {
    return NextResponse.json({ configured: false, message: "Email delivery is not configured (RESEND_API_KEY / EMAIL_FROM)." });
  }
  const report = await processOutbox(50);
  return NextResponse.json(report, { headers: { "Cache-Control": "no-store" } });
}
