"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { RESEND_COOLDOWN_SECONDS } from "@/lib/constants";
import { isEmailConfigured } from "@/lib/env";
import { getLocale } from "@/lib/i18n/server";
import { log } from "@/lib/log";
import { isLikelyBot } from "@/lib/security/bot";
import { rateLimit } from "@/lib/security/rate-limit";
import { getCurrentUser } from "@/lib/services/auth";
import { processOutbox } from "@/lib/services/email/outbox";
import { getCurrentEvent } from "@/lib/services/events";
import { registerStudent } from "@/lib/services/registration";
import { enqueueTicketEmail } from "@/lib/services/tickets";
import { getTransportChoice, listTransportPoints, setTransportChoice } from "@/lib/services/transport";
import { createUserClient } from "@/lib/supabase/server";
import { profileUpdateSchema, registrationSchemaFor, toTransportChoice, transportChoiceSchema } from "@/lib/validation";

export type FieldErrors = Partial<Record<string, string>>;

export type RegisterActionResult =
  | { ok: false; fieldErrors?: FieldErrors; formError?: "closed" | "sold_out" | "failed" | "rate_limited" | "auth" | "transport_changed" };

function toFieldErrors(issues: { path: PropertyKey[]; message: string }[]): FieldErrors {
  const out: FieldErrors = {};
  for (const i of issues) {
    const key = String(i.path[0] ?? "form");
    out[key] ??= i.message;
  }
  return out;
}

/** Best-effort immediate delivery; the cron worker retries anything left. */
function deliverSoon() {
  if (!isEmailConfigured()) return;
  after(async () => {
    try {
      await processOutbox(5);
    } catch (err) {
      log.error("outbox.inline_delivery_failed", { error: err instanceof Error ? err.message : "unknown" });
    }
  });
}

export async function registerAction(input: unknown): Promise<RegisterActionResult> {
  const user = await getCurrentUser();
  // Only verified email addresses can register.
  if (!user?.email || !user.email_confirmed_at) return { ok: false, formError: "auth" };
  if (await isLikelyBot("registration.submit")) return { ok: false, formError: "failed" };

  const event = await getCurrentEvent();
  if (!event) return { ok: false, formError: "failed" };

  // The transport question is required only while pickup points are offered.
  const points = await listTransportPoints(event.id);
  const parsed = registrationSchemaFor(points.length > 0).safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: toFieldErrors(parsed.error.issues) };

  const limit = await rateLimit("register", user.id);
  if (!limit.allowed) return { ok: false, formError: "rate_limited" };

  const result = await registerStudent({ id: user.id, email: user.email }, event.id, parsed.data, await getLocale());
  switch (result.outcome) {
    case "registered":
      deliverSoon();
      break;
    case "already_registered":
      break;
    case "closed":
    case "event_not_found":
      return { ok: false, formError: "closed" };
    case "sold_out":
      return { ok: false, formError: "sold_out" };
    // Points changed while the form was open (e.g. one was hidden).
    case "transport_required":
      return { ok: false, fieldErrors: { needsTransport: "transport_required" }, formError: "transport_changed" };
    case "invalid_transport":
      return { ok: false, fieldErrors: { transportPointId: "transport_point_unavailable" }, formError: "transport_changed" };
    default:
      return { ok: false, formError: "failed" };
  }
  revalidatePath("/dashboard");
  redirect("/dashboard?welcome=1");
}

export type ProfileActionResult = { ok: true } | { ok: false; fieldErrors?: FieldErrors; formError?: "rate_limited" | "failed" | "auth" };

export async function updateProfileAction(input: unknown): Promise<ProfileActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, formError: "auth" };
  const parsed = profileUpdateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: toFieldErrors(parsed.error.issues) };
  const limit = await rateLimit("profile", user.id);
  if (!limit.allowed) return { ok: false, formError: "rate_limited" };

  // User-scoped client: RLS + column grants restrict this to allowed fields
  // of the caller's own profile.
  const supabase = await createUserClient();
  const { error } = await supabase
    .from("profiles")
    .update({
      full_name: parsed.data.fullName,
      school_name: parsed.data.schoolName,
      school_year: parsed.data.schoolYear,
      governorate: parsed.data.governorate,
      phone: parsed.data.phone,
      marketing_opt_in: parsed.data.marketingOptIn,
    })
    .eq("id", user.id);
  if (error) {
    log.error("profile.update_failed", { error: error.message });
    return { ok: false, formError: "failed" };
  }
  revalidatePath("/dashboard");
  return { ok: true };
}

export type TransportActionResult =
  | { ok: true }
  | { ok: false; fieldErrors?: FieldErrors; formError?: "rate_limited" | "failed" | "auth" | "locked" | "no_registration" };

/** Student changes their own transport answer (until check-in opens). */
export async function updateTransportAction(input: unknown): Promise<TransportActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, formError: "auth" };
  const parsed = transportChoiceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: toFieldErrors(parsed.error.issues) };
  const limit = await rateLimit("profile", user.id);
  if (!limit.allowed) return { ok: false, formError: "rate_limited" };
  const event = await getCurrentEvent();
  if (!event) return { ok: false, formError: "failed" };

  // Resolve the caller's own registration server-side; never trust a client id.
  const current = await getTransportChoice(user.id, event.id);
  if (!current) return { ok: false, formError: "no_registration" };

  const choice = toTransportChoice(parsed.data);
  const r = await setTransportChoice(user.id, current.registrationId, choice.needsTransport === true, choice.transportPointId);
  switch (r.outcome) {
    case "updated":
      revalidatePath("/dashboard");
      return { ok: true };
    case "locked":
      return { ok: false, formError: "locked" };
    case "invalid_transport":
      return { ok: false, fieldErrors: { transportPointId: "transport_point_unavailable" } };
    case "transport_required":
      return { ok: false, fieldErrors: { transportPointId: "transport_point_required" } };
    default:
      return { ok: false, formError: "failed" };
  }
}

export type ResendActionResult =
  | { outcome: "queued"; emailConfigured: boolean }
  | { outcome: "cooldown"; retryAfterSeconds: number }
  | { outcome: "error" | "rate_limited" | "auth" | "no_ticket" };

export async function resendTicketEmailAction(): Promise<ResendActionResult> {
  const user = await getCurrentUser();
  if (!user) return { outcome: "auth" };
  const limit = await rateLimit("resend", user.id);
  if (!limit.allowed) return { outcome: "rate_limited" };
  const event = await getCurrentEvent();
  if (!event) return { outcome: "error" };

  // Look up the caller's own ticket through RLS; never trust a client-sent id.
  const supabase = await createUserClient();
  const { data: ticket } = await supabase
    .from("tickets")
    .select("id")
    .eq("user_id", user.id)
    .eq("event_id", event.id)
    .maybeSingle();
  if (!ticket) return { outcome: "no_ticket" };

  const result = await enqueueTicketEmail(user.id, ticket.id, RESEND_COOLDOWN_SECONDS);
  if (result.outcome === "queued") {
    deliverSoon();
    return { outcome: "queued", emailConfigured: isEmailConfigured() };
  }
  if (result.outcome === "cooldown") return result;
  if (result.outcome === "no_ticket") return { outcome: "no_ticket" };
  return { outcome: "error" };
}
