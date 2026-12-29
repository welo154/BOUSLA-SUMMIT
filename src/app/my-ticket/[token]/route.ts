import { NextResponse, type NextRequest } from "next/server";
import { isBackendConfigured } from "@/lib/env";
import { log } from "@/lib/log";
import { clientIp } from "@/lib/security/request";
import { rateLimit } from "@/lib/security/rate-limit";
import { getCurrentUser } from "@/lib/services/auth";
import { hasStaffRole, resolveTicketLink, startSession } from "@/lib/services/student-access";

/**
 * The personal "Open my ticket" link from the confirmation email. Signs this
 * browser in as the student it was sent to and opens their ticket, with no
 * code or password. Invalid, revoked or staff links fall back to the normal
 * sign-in page.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/my-ticket/[token]">) {
  const origin = request.nextUrl.origin;
  const go = (path: string) => {
    const res = NextResponse.redirect(new URL(path, origin));
    res.headers.set("Cache-Control", "private, no-store");
    res.headers.set("Referrer-Policy", "no-referrer");
    return res;
  };
  const fallback = () => go("/sign-in?next=%2Fdashboard&link=invalid");
  if (!isBackendConfigured()) return fallback();

  const limit = await rateLimit("ticketLink", await clientIp());
  if (!limit.allowed) return fallback();

  const { token } = await ctx.params;
  const account = await resolveTicketLink(token);
  if (!account) {
    log.warn("ticket_link.invalid");
    return fallback();
  }
  const current = await getCurrentUser();
  if (current?.id === account.userId) return go("/dashboard");
  // Team accounts always sign in themselves (the link is fine, so no "invalid" notice).
  if (await hasStaffRole(account.userId)) return go("/sign-in?next=%2Fdashboard");
  const session = await startSession(account.email);
  if (!session.signedIn) {
    // Let the browser finish the sign-in from its own address (the token
    // rides in the fragment, which never reaches a server or a log).
    if (session.handoff) return go(`/auth/continue#th=${encodeURIComponent(session.handoff)}`);
    return fallback();
  }
  log.info("ticket_link.signed_in");
  return go("/dashboard");
}
