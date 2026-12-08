import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { renderTicketEmail } from "@/lib/services/email/templates";
import { eventSettingsSchema, registrationSchema, scanRequestSchema, studentFilterSchema } from "@/lib/validation";

beforeAll(() => {
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_key_123456",
    SUPABASE_SECRET_KEY: "sb_secret_test_key_1234567890",
    NEXT_PUBLIC_SITE_URL: "https://bousla.example",
    TICKET_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    APP_HMAC_SECRET: randomBytes(32).toString("base64"),
    RESEND_API_KEY: "re_test_123",
    EMAIL_FROM: "Bousla <tickets@bousla.example>",
  });
});

describe("registration validation", () => {
  const valid = {
    fullName: "  Mona   Ahmed ",
    schoolName: "Cairo STEM",
    schoolYear: "grade_11",
    governorate: "cairo",
    phone: "010 1234 5678",
    marketingOptIn: false,
    privacyAck: true,
  };

  it("normalises and accepts valid input", () => {
    const r = registrationSchema.parse(valid);
    expect(r.fullName).toBe("Mona Ahmed");
    expect(r.phone).toBe("01012345678");
  });

  it("treats an empty phone as null and defaults marketing to false", () => {
    const rest: Partial<typeof valid> = { ...valid, phone: "" };
    delete rest.marketingOptIn;
    const r = registrationSchema.parse(rest);
    expect(r.phone).toBeNull();
    expect(r.marketingOptIn).toBe(false);
  });

  it("requires the privacy acknowledgement and valid enums", () => {
    const issues = (input: object) =>
      registrationSchema.safeParse(input).error?.issues.map((i) => `${i.path.join(".")}:${i.message}`) ?? [];
    expect(issues({ ...valid, privacyAck: false })).toContain("privacyAck:privacy_required");
    expect(issues({ ...valid, schoolYear: "grade_99" })).toContain("schoolYear:required");
    expect(issues({ ...valid, governorate: "atlantis" })).toContain("governorate:required");
    expect(issues({ ...valid, phone: "12ab" })).toContain("phone:invalid_phone");
    expect(issues({ ...valid, fullName: "A" })).toContain("fullName:too_short");
  });
});

describe("scan request validation", () => {
  it("accepts exactly one of qr or reference", () => {
    expect(scanRequestSchema.safeParse({ qr: "BSL1:x" }).success).toBe(true);
    expect(scanRequestSchema.safeParse({ reference: "BSL-AAAA-BBBB" }).success).toBe(true);
    expect(scanRequestSchema.safeParse({ qr: "x", reference: "y" }).success).toBe(false);
    expect(scanRequestSchema.safeParse({ qr: "x", studentId: "1" }).success).toBe(false);
    expect(scanRequestSchema.safeParse({ qr: "x".repeat(500) }).success).toBe(false);
  });
});

describe("event settings validation", () => {
  const base = { title_en: "Bousla", title_ar: "بوصلة", time_confirmed: false, capacity: "300", registration_open: true };
  it("coerces capacity and rejects bad URLs / windows", () => {
    expect(eventSettingsSchema.parse(base).capacity).toBe(300);
    expect(eventSettingsSchema.safeParse({ ...base, map_url: "javascript:alert(1)" }).success).toBe(false);
    expect(eventSettingsSchema.safeParse({ ...base, map_url: "https://maps.app.goo.gl/x" }).success).toBe(true);
    expect(
      eventSettingsSchema.safeParse({ ...base, starts_at: "2027-02-05T10:00:00Z", ends_at: "2027-02-05T09:00:00Z" }).success,
    ).toBe(false);
    expect(eventSettingsSchema.safeParse({ ...base, capacity: "-1" }).success).toBe(false);
  });
});

describe("student filters", () => {
  it("ignores invalid values instead of failing", () => {
    expect(studentFilterSchema.parse({ status: "bogus", page: "-4", gov: "giza" })).toEqual({
      status: undefined,
      page: 1,
      gov: "giza",
      q: undefined,
      year: undefined,
      checkin: undefined,
    });
  });
});

describe("confirmation email", () => {
  const data = {
    locale: "en" as const,
    kind: "registration_confirmation" as const,
    name: "<b>Mona</b>",
    reference: "BSL-7KQ4-M2XD",
    eventTitle: "Bousla Summit",
    dateText: "Friday 5 February 2027",
    venueText: "Seven Pillars International School",
    dashboardUrl: "https://bousla.example/sign-in?next=%2Fdashboard",
  };

  it("contains reference, event details and a sign-in link but no QR or token", () => {
    const { subject, html, text } = renderTicketEmail(data);
    expect(subject).toContain("BSL-7KQ4-M2XD");
    expect(html).toContain("BSL-7KQ4-M2XD");
    expect(html).toContain("Seven Pillars International School");
    expect(html).toContain("https://bousla.example/sign-in?next=%2Fdashboard");
    expect(html).not.toMatch(/BSL1:|<img|qr(server|code)\.|chart\.googleapis/i);
    expect(html).toContain("&lt;b&gt;Mona&lt;/b&gt;"); // escaped
    expect(text).toContain("BSL-7KQ4-M2XD");
  });

  it("renders Arabic right-to-left", () => {
    const { html, subject } = renderTicketEmail({ ...data, locale: "ar" });
    expect(html).toContain('dir="rtl"');
    expect(subject).toContain("تذكرتك");
  });
});

describe("Resend delivery", () => {
  it("sends with an idempotency key and classifies failures", async () => {
    const { sendViaResend } = await import("@/lib/services/email/outbox");
    const msg = { to: "s@example.test", subject: "s", html: "<p>x</p>", text: "x" };

    const ok = vi.fn(async () => new Response(JSON.stringify({ id: "msg_1" }), { status: 200 }));
    expect(await sendViaResend(msg, "key-1", ok as unknown as typeof fetch)).toEqual({ ok: true, retryable: false, providerId: "msg_1" });
    const init = (ok.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBe("key-1");

    const flaky = vi.fn(async () => new Response("", { status: 503 }));
    expect((await sendViaResend(msg, "k", flaky as unknown as typeof fetch)).retryable).toBe(true);
    const bad = vi.fn(async () => new Response("", { status: 422 }));
    expect((await sendViaResend(msg, "k", bad as unknown as typeof fetch)).retryable).toBe(false);
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await sendViaResend(msg, "k", down as unknown as typeof fetch)).toMatchObject({ ok: false, retryable: true });
  });
});
