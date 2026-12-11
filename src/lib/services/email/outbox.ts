import "server-only";
import type { Locale } from "@/lib/constants";
import { isEmailConfigured, serverEnv } from "@/lib/env";
import { formatEventDate } from "@/lib/format";
import { log } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";
import { ticketTransportText, type PickupPointLabel } from "@/lib/transport";
import { venueDirectionsUrl } from "@/lib/venue";
import { getOwnerTicketQr } from "@/lib/services/tickets";
import { ownTransportLabel, renderTicketEmail } from "./templates";

const QR_CID = "bousla-ticket-qr";

interface OutboxRow {
  id: string;
  kind: "registration_confirmation" | "ticket_resend";
  ticket_id: string | null;
  user_id: string | null;
  to_email: string;
  locale: Locale;
  attempts: number;
  max_attempts: number;
}

export interface SendResult {
  ok: boolean;
  retryable: boolean;
  providerId?: string;
  error?: string;
}

/**
 * Sends one email through the Resend REST API. The outbox id is used as the
 * Idempotency-Key so a retry after a crash never sends a duplicate.
 */
export interface InlineAttachment {
  filename: string;
  /** Base64 file content. */
  content: string;
  /** Referenced from the HTML as cid:<contentId>. */
  contentId: string;
}

export async function sendViaResend(
  message: { to: string; subject: string; html: string; text: string; attachments?: InlineAttachment[] },
  idempotencyKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SendResult> {
  const env = serverEnv();
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return { ok: false, retryable: false, error: "email_not_configured" };
  try {
    const res = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
        ...(message.attachments?.length
          ? {
              attachments: message.attachments.map((a) => ({
                filename: a.filename,
                content: a.content,
                content_id: a.contentId,
              })),
            }
          : {}),
        ...(env.EMAIL_REPLY_TO ? { reply_to: env.EMAIL_REPLY_TO } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) {
      const body = (await res.json().catch(() => ({}))) as { id?: string };
      return { ok: true, retryable: false, providerId: body.id };
    }
    // 429 and 5xx are transient; other 4xx are configuration/validation errors.
    const retryable = res.status === 429 || res.status >= 500;
    return { ok: false, retryable, error: `resend_http_${res.status}` };
  } catch (err) {
    return { ok: false, retryable: true, error: err instanceof Error ? err.name : "network_error" };
  }
}

async function buildMessage(row: OutboxRow) {
  const db = adminClient();
  const { data: ticket } = await db
    .from("tickets")
    .select("reference, status, event_id, user_id, registrations (needs_transport, transport_points (name_en, name_ar, details_en, details_ar, pickup_time))")
    .eq("id", row.ticket_id)
    .maybeSingle();
  if (!ticket) return null;
  const [{ data: profile }, { data: event }] = await Promise.all([
    db.from("profiles").select("full_name").eq("id", ticket.user_id).maybeSingle(),
    db
      .from("events")
      .select("title_en, title_ar, starts_at, time_confirmed, venue_name_en, venue_name_ar, venue_address_en, venue_address_ar")
      .eq("id", ticket.event_id)
      .maybeSingle(),
  ]);
  if (!profile || !event) return null;
  const ar = row.locale === "ar";
  const venueName = ar ? event.venue_name_ar : event.venue_name_en;
  const venueAddr = ar ? event.venue_address_ar : event.venue_address_en;
  const reg = ticket.registrations as unknown as {
    needs_transport: boolean | null;
    transport_points: PickupPointLabel | null;
  } | null;
  const transportText = reg
    ? ticketTransportText(reg.needs_transport, reg.transport_points, row.locale, ownTransportLabel(row.locale))
    : null;
  const site = serverEnv().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  // Entry QR as an inline PNG (only for active tickets; null = email without QR).
  const qr = row.ticket_id ? await getOwnerTicketQr(ticket.user_id as string, row.ticket_id).catch(() => null) : null;
  const qrBase64 = qr?.pngDataUrl.split(",")[1] ?? null;
  const rendered = renderTicketEmail({
    locale: row.locale,
    kind: row.kind,
    name: profile.full_name,
    reference: ticket.reference,
    eventTitle: ar ? event.title_ar : event.title_en,
    dateText: formatEventDate(event.starts_at, row.locale, event.time_confirmed),
    venueText: [venueName, venueAddr].filter(Boolean).join(" — ") || null,
    transportText,
    directionsUrl: venueDirectionsUrl(),
    // No secrets in links: the student signs in to see the QR.
    dashboardUrl: `${site}/sign-in?next=%2Fdashboard`,
    qrCid: qrBase64 ? QR_CID : null,
  });
  return {
    ...rendered,
    attachments: qrBase64 ? [{ filename: `bousla-ticket-${ticket.reference}.png`, content: qrBase64, contentId: QR_CID }] : undefined,
  };
}

export interface WorkerReport {
  configured: boolean;
  claimed: number;
  sent: number;
  failed: number;
}

/**
 * Delivers due outbox messages. Safe to run concurrently (SKIP LOCKED) and
 * repeatedly (idempotency keys). Called by the cron endpoint and, best
 * effort, right after registration/resend.
 */
export async function processOutbox(limit = 20): Promise<WorkerReport> {
  if (!isEmailConfigured()) {
    return { configured: false, claimed: 0, sent: 0, failed: 0 };
  }
  const db = adminClient();
  const { data, error } = await db.rpc("claim_email_batch", { p_limit: limit, p_lock_seconds: 120 });
  if (error) {
    log.error("outbox.claim_failed", { error: error.message });
    return { configured: true, claimed: 0, sent: 0, failed: 0 };
  }
  const rows = (data ?? []) as OutboxRow[];
  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    let result: SendResult;
    const message = await buildMessage(row).catch(() => null);
    if (!message) {
      result = { ok: false, retryable: false, error: "message_build_failed" };
    } else {
      result = await sendViaResend({ to: row.to_email, ...message }, `bousla-outbox-${row.id}`);
    }
    const { error: completeError } = await db.rpc("complete_email", {
      p_id: row.id,
      p_success: result.ok,
      p_provider_message_id: result.providerId ?? null,
      // Non-retryable errors still back off; they become 'failed' at max_attempts.
      p_error: result.error ?? null,
    });
    if (completeError) log.error("outbox.complete_failed", { error: completeError.message });
    if (result.ok) sent++;
    else {
      failed++;
      log.warn("outbox.send_failed", { outboxId: row.id, error: result.error, attempt: row.attempts });
    }
  }
  return { configured: true, claimed: rows.length, sent, failed };
}
