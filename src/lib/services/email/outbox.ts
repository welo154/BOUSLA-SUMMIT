import "server-only";
import type { Locale } from "@/lib/constants";
import { isEmailConfigured, serverEnv } from "@/lib/env";
import { formatDateTime, formatEventDate } from "@/lib/format";
import { formatEgp } from "@/lib/pricing";
import { log } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";
import { ticketTransportText, type PickupPointLabel } from "@/lib/transport";
import { venueDirectionsUrl } from "@/lib/venue";
import { getOwnerTicketQr } from "@/lib/services/tickets";
import { ticketLinkUrl } from "@/lib/services/student-access";
import { ownTransportLabel, renderPaymentEmail, renderTicketEmail } from "./templates";

const QR_CID = "bousla-ticket-qr";

interface OutboxRow {
  id: string;
  kind: "registration_confirmation" | "ticket_resend" | "payment_pending" | "payment_rejected";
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

type TicketRow = {
  id: string;
  reference: string;
  status: string;
  event_id: string;
  user_id: string;
  registrations: {
    needs_transport: boolean | null;
    faculty_id?: string | null;
    order_id?: string | null;
    transport_points: PickupPointLabel | null;
  } | null;
};

type EventInfo = {
  id: string;
  kind?: string;
  title_en: string;
  title_ar: string;
  starts_at: string | null;
  time_confirmed: boolean;
  venue_name_en: string | null;
  venue_name_ar: string | null;
  venue_address_en: string | null;
  venue_address_ar: string | null;
};

const DAY_TITLES = {
  en: { workshop: "Workshop day", summit: "Bousla Summit", withBus: "with bus" },
  ar: { workshop: "يوم الورش", summit: "قمة بوصلة", withBus: "مع الباص" },
} as const;

/** The ticket and its sibling tickets (same QR, other days), with their events. */
async function loadTicketSet(ticketId: string) {
  const db = adminClient();
  const regCols = "needs_transport, faculty_id, order_id, transport_points (name_en, name_ar, details_en, details_ar, pickup_time)";
  const cols = (reg: string) => `id, reference, status, event_id, user_id, registrations (${reg})`;
  const first = await db.from("tickets").select(cols(regCols)).eq("id", ticketId).maybeSingle();
  let primary = first.data;
  if (first.error) {
    // Before the workshop migration (no faculty/order columns).
    ({ data: primary } = await db
      .from("tickets")
      .select(cols("needs_transport, transport_points (name_en, name_ar, details_en, details_ar, pickup_time)"))
      .eq("id", ticketId)
      .maybeSingle());
  }
  if (!primary) return null;
  const p = primary as unknown as TicketRow;
  const { data: siblings } = await db
    .from("tickets")
    .select(cols(regCols))
    .eq("user_id", p.user_id)
    .eq("reference", p.reference)
    .neq("id", p.id);
  const all = [p, ...((siblings ?? []) as unknown as TicketRow[])];
  const { data: events } = await db
    .from("events")
    .select("id, kind, title_en, title_ar, starts_at, time_confirmed, venue_name_en, venue_name_ar, venue_address_en, venue_address_ar")
    .in(
      "id",
      all.map((x) => x.event_id),
    );
  const byId = new Map(((events ?? []) as EventInfo[]).map((e) => [e.id, e]));
  const facultyIds = all.map((x) => x.registrations?.faculty_id).filter((v): v is string => Boolean(v));
  const faculties = new Map<string, { name_en: string; name_ar: string }>();
  if (facultyIds.length) {
    const { data } = await db.from("faculties").select("id, name_en, name_ar").in("id", facultyIds);
    for (const f of data ?? []) faculties.set(f.id as string, { name_en: f.name_en as string, name_ar: f.name_ar as string });
  }
  const sorted = all
    .filter((x) => byId.has(x.event_id))
    .sort((a, b) => (byId.get(a.event_id)!.starts_at ?? "").localeCompare(byId.get(b.event_id)!.starts_at ?? ""));
  return { primary: p, tickets: sorted, events: byId, faculties };
}

async function buildMessage(row: OutboxRow) {
  if (!row.ticket_id) return null;
  const set = await loadTicketSet(row.ticket_id);
  if (!set) return null;
  const { primary: ticket, events, faculties } = set;
  const db = adminClient();
  const { data: profile } = await db.from("profiles").select("full_name").eq("id", ticket.user_id).maybeSingle();
  const event = events.get(ticket.event_id);
  if (!profile || !event) return null;
  const ar = row.locale === "ar";
  // The student's personal "Open my ticket" link: opens their ticket page
  // signed in, with no code (they registered without verifying their email).
  const dashboardUrl = await ticketLinkUrl(ticket.user_id);
  const dayTitle = (e: EventInfo) =>
    e.kind === "workshop" || e.kind === "summit" ? DAY_TITLES[row.locale][e.kind] : ar ? e.title_ar : e.title_en;

  if (row.kind === "payment_pending" || row.kind === "payment_rejected") {
    const orderId = ticket.registrations?.order_id;
    if (!orderId) return null;
    const [{ data: order }, { data: settings }] = await Promise.all([
      // "*": works before and after the payment checks columns (15 Dec upgrade).
      db.from("orders").select("*").eq("id", orderId).maybeSingle(),
      // "*": works before and after payment_link was added (13 Dec upgrade).
      db.from("payment_settings").select("*").maybeSingle(),
    ]);
    if (!order) return null;
    // A reminder for an order that's already settled would only confuse.
    if (order.status !== "awaiting_payment" && order.status !== "in_review") return "skip" as const;
    const inOrder = set.tickets.filter((x) => x.registrations?.order_id === orderId);
    const orderText = inOrder
      .map((x) => {
        const e = events.get(x.event_id)!;
        return x.registrations?.needs_transport ? `${dayTitle(e)} + ${DAY_TITLES[row.locale].withBus}` : dayTitle(e);
      })
      .join(" · ");
    return renderPaymentEmail({
      locale: row.locale,
      kind: row.kind,
      name: profile.full_name,
      amountText: formatEgp(order.amount_egp as number, row.locale),
      orderText,
      holdText: order.hold_expires_at ? formatDateTime(order.hold_expires_at as string, row.locale) : null,
      note: row.kind === "payment_rejected" ? ((order.review_note as string | null) ?? null) : null,
      ...(row.kind === "payment_rejected" ? rejectionDetails(order, row.locale) : {}),
      instapay: (settings?.instapay_address as string | null | undefined) ?? null,
      payLink: (settings?.payment_link as string | null | undefined) ?? null,
      dashboardUrl,
    });
  }

  const venueOf = (e: EventInfo) =>
    [ar ? e.venue_name_ar : e.venue_name_en, ar ? e.venue_address_ar : e.venue_address_en].filter(Boolean).join(" — ") || null;
  const transportOf = (x: TicketRow) =>
    x.registrations
      ? ticketTransportText(x.registrations.needs_transport, x.registrations.transport_points, row.locale, ownTransportLabel(row.locale))
      : null;
  // Days this QR admits to (paid or free).
  const valid = set.tickets.filter((x) => x.status === "active" || x.status === "checked_in");
  const days = valid.map((x) => {
    const e = events.get(x.event_id)!;
    const f = x.registrations?.faculty_id ? faculties.get(x.registrations.faculty_id) : null;
    return {
      title: dayTitle(e),
      dateText: formatEventDate(e.starts_at, row.locale, e.time_confirmed),
      venueText: venueOf(e),
      detail: f ? (ar ? f.name_ar : f.name_en) : null,
      transportText: transportOf(x),
    };
  });
  // Entry QR as an inline PNG (only for active tickets; null = email without QR).
  const qrTicket = valid.find((x) => x.status === "active") ?? null;
  const qr = qrTicket ? await getOwnerTicketQr(ticket.user_id, qrTicket.id).catch(() => null) : null;
  const qrBase64 = qr?.pngDataUrl.split(",")[1] ?? null;
  const rendered = renderTicketEmail({
    locale: row.locale,
    kind: row.kind,
    name: profile.full_name,
    reference: ticket.reference,
    eventTitle: days.length > 1 ? (ar ? "بوصلة" : "Bousla") : dayTitle(event),
    dateText: formatEventDate(event.starts_at, row.locale, event.time_confirmed),
    venueText: venueOf(event),
    transportText: transportOf(ticket),
    // Directions point at the summit venue; the workshop day uses its own map link on the ticket page.
    directionsUrl: event.kind === "workshop" ? null : venueDirectionsUrl(),
    dashboardUrl,
    qrCid: qrBase64 ? QR_CID : null,
    days,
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
    if (message === "skip") {
      // Nothing to send any more (e.g. the order was paid or cancelled first).
      await db.rpc("complete_email", { p_id: row.id, p_success: true, p_provider_message_id: null, p_error: "skipped" });
      continue;
    }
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

/** Reason, reference and amounts for a "please send a new receipt" email. */
export function rejectionDetails(order: Record<string, unknown>, locale: Locale) {
  const reasons = ["not_found", "amount_short", "unreadable", "wrong_account", "other"] as const;
  const reason = reasons.find((r) => r === order.review_reason) ?? null;
  const amount = typeof order.amount_egp === "number" ? order.amount_egp : null;
  const received = typeof order.verified_amount_egp === "number" ? order.verified_amount_egp : null;
  const short = reason === "amount_short" && amount !== null && received !== null && received < amount;
  return {
    // Without the amounts the short-payment text can't be filled: fall back to the note.
    reason: reason === "amount_short" && !short ? ("other" as const) : reason,
    reference: typeof order.instapay_reference === "string" ? order.instapay_reference : null,
    receivedText: short ? formatEgp(received!, locale) : null,
    remainingText: short ? formatEgp(amount! - received!, locale) : null,
  };
}
