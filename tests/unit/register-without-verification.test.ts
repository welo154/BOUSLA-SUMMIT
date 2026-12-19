import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The one-step registration action: email in the form, no verification.
 * Every backend call is mocked; this checks the decisions it makes.
 */
const m = vi.hoisted(() => ({
  user: null as null | { id: string; email: string },
  account: null as null | { userId: string; email: string; created: boolean },
  held: [] as { status: string }[],
  openOrder: null as unknown,
  bookOutcome: { outcome: "booked", orderId: "o", amount: 0, orderStatus: "paid", reference: "R" } as Record<string, unknown>,
  calls: [] as string[],
  session: { signedIn: true } as { signedIn: true } | { signedIn: false; handoff: string | null },
}));

vi.mock("next/cache", () => ({ revalidatePath: () => {}, updateTag: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("@/lib/env", () => ({ isBackendConfigured: () => true, isEmailConfigured: () => true }));
vi.mock("@/lib/i18n/server", () => ({ getLocale: async () => "en" }));
vi.mock("@/lib/log", () => ({ log: { info: () => {}, warn: () => {}, error: () => {} } }));
vi.mock("@/lib/security/bot", () => ({ isLikelyBot: async () => false }));
vi.mock("@/lib/security/rate-limit", () => ({ rateLimit: async () => ({ allowed: true, remaining: 1, retryAfterSeconds: 0 }) }));
vi.mock("@/lib/security/request", () => ({ clientIp: async () => "1.2.3.4" }));
vi.mock("@/lib/services/auth", () => ({ getCurrentUser: async () => m.user }));
vi.mock("@/lib/services/email/outbox", () => ({ processOutbox: async () => ({}) }));
vi.mock("@/lib/services/events", () => ({ EVENT_STATS_CACHE_TAG: "t", getEventDays: async () => ({}), getEventForDay: async () => null }));
vi.mock("@/lib/services/tickets", () => ({ enqueueTicketEmail: async () => ({}) }));
vi.mock("@/lib/services/transport", () => ({ getTransportChoice: async () => null, setTransportChoice: async () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({ createUserClient: async () => ({}) }));
vi.mock("@/lib/supabase/admin", () => ({
  adminClient: () => ({ auth: { admin: { deleteUser: async (id: string) => m.calls.push(`delete:${id}`) } } }),
}));
vi.mock("@/lib/services/booking-context", () => ({
  getBookingContext: async () => ({
    days: [{ day: "summit" }],
    held: m.held,
    events: { summit: { id: "e" }, workshop: null },
    options: { summitOpen: true, workshopOpen: false, summitTransport: false, workshopTransport: false, faculties: false },
  }),
}));
vi.mock("@/lib/services/booking", () => ({
  getOpenOrder: async () => m.openOrder,
  bookTickets: async (account: { id: string }) => {
    m.calls.push(`book:${account.id}`);
    return m.bookOutcome;
  },
}));
vi.mock("@/lib/services/email/auth-email", () => ({
  sendTicketLinkEmail: async (email: string) => m.calls.push(`link-email:${email}`),
}));
vi.mock("@/lib/services/student-access", () => ({
  findOrCreateStudentAccount: async () => m.account,
  startSession: async (email: string) => {
    m.calls.push(`session:${email}`);
    return m.session;
  },
  ticketLinkUrl: async () => "https://x/my-ticket/t",
}));

const { bookAction } = await import("@/app/actions/student");

const form = {
  wantSummit: true,
  fullName: "Mona Ali",
  schoolName: "Cairo School",
  schoolYear: "grade_11",
  certificateType: "thanaweya_amma",
  governorate: "cairo",
  phone: "",
  marketingOptIn: false,
  privacyAck: true,
  email: "New@Example.com",
};

beforeEach(() => {
  m.session = { signedIn: true };
  m.user = null;
  m.account = { userId: "u1", email: "new@example.com", created: true };
  m.held = [];
  m.openOrder = null;
  m.bookOutcome = { outcome: "booked", orderId: "o", amount: 0, orderStatus: "paid", reference: "R" };
  m.calls = [];
});

describe("registering without email verification", () => {
  it("asks for a valid email along with the other fields", async () => {
    const r = await bookAction({ ...form, email: "nope", fullName: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.fieldErrors?.email).toBe("invalid_email");
      expect(r.fieldErrors?.fullName).toBeDefined();
    }
    expect(m.calls).toEqual([]);
  });

  it("books a new email in one step and signs this browser in", async () => {
    const r = await bookAction(form);
    expect(r).toEqual({ ok: true, orderStatus: "paid", signedIn: true, email: "new@example.com" });
    expect(m.calls).toEqual(["book:u1", "session:new@example.com"]);
  });

  it("hands the sign-in to the browser when the server is rate-limited", async () => {
    m.session = { signedIn: false, handoff: "hash123" };
    const r = await bookAction(form);
    expect(r).toEqual({ ok: true, orderStatus: "paid", signedIn: false, email: "new@example.com", handoff: "hash123" });
  });

  it("never hands a sign-in token out for an existing account", async () => {
    m.account = { userId: "u3", email: "acc@example.com", created: false };
    m.session = { signedIn: false, handoff: "hash123" };
    const r = await bookAction({ ...form, email: "acc@example.com" });
    expect(r).toEqual({ ok: true, orderStatus: "paid", signedIn: false, email: "acc@example.com" });
    expect(m.calls).not.toContain("session:acc@example.com");
  });

  it("never books over or signs into an email that already has a booking", async () => {
    m.account = { userId: "u2", email: "old@example.com", created: false };
    m.held = [{ status: "active" }];
    const r = await bookAction({ ...form, email: "old@example.com" });
    expect(r).toEqual({ ok: false, formError: "email_registered", email: "old@example.com" });
    expect(m.calls).toEqual(["link-email:old@example.com"]);
  });

  it("treats a booking waiting for payment as already registered", async () => {
    m.account = { userId: "u2", email: "old@example.com", created: false };
    m.openOrder = { id: "o1" };
    const r = await bookAction({ ...form, email: "old@example.com" });
    expect(r.ok).toBe(false);
    expect(m.calls).not.toContain("book:u2");
  });

  it("books an existing account with no booking but doesn't sign it in", async () => {
    m.account = { userId: "u3", email: "acc@example.com", created: false };
    m.held = [{ status: "cancelled" }];
    const r = await bookAction({ ...form, email: "acc@example.com" });
    expect(r).toEqual({ ok: true, orderStatus: "paid", signedIn: false, email: "acc@example.com" });
    expect(m.calls).toEqual(["book:u3"]);
  });

  it("removes the just-created account when the booking fails", async () => {
    m.bookOutcome = { outcome: "sold_out", day: "summit" };
    const r = await bookAction(form);
    expect(r).toMatchObject({ ok: false, formError: "sold_out" });
    expect(m.calls).toEqual(["book:u1", "delete:u1"]);
  });

  it("a signed-in student books without typing an email", async () => {
    m.user = { id: "me", email: "me@example.com" };
    const { email: _omit, ...rest } = form;
    void _omit;
    const r = await bookAction(rest);
    expect(r).toEqual({ ok: true, orderStatus: "paid", signedIn: true, email: "me@example.com" });
    expect(m.calls).toEqual(["book:me"]);
  });
});
