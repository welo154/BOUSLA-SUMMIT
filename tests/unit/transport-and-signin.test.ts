import { describe, expect, it } from "vitest";
import { toCsv } from "@/lib/csv";
import { formatClockTime, toTimeInput } from "@/lib/format";
import { renderTicketEmail } from "@/lib/services/email/templates";
import { isTransportLocked, pointSummary, ticketTransportText } from "@/lib/transport";
import {
  registrationSchemaFor,
  studentFilterSchema,
  toTransportChoice,
  transportChoiceSchema,
  transportPointSchema,
} from "@/lib/validation";

const POINT_ID = "3f1d2c4b-8a9e-4f6d-9b2a-1c3e5d7f9a0b";

const base = {
  fullName: "Mona Ahmed",
  schoolName: "Cairo STEM",
  schoolYear: "grade_11",
  governorate: "cairo",
  phone: "",
  marketingOptIn: false,
  privacyAck: true,
};

const issues = (r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  Object.fromEntries((r.error?.issues ?? []).map((i) => [String(i.path[0]), i.message]));

describe("registration transport question", () => {
  const schema = registrationSchemaFor(true);

  it("is required when pickup points are offered", () => {
    const r = schema.safeParse({ ...base, needsTransport: "", transportPointId: "" });
    expect(r.success).toBe(false);
    expect(issues(r)).toMatchObject({ needsTransport: "transport_required" });
  });

  it("needs a pickup point after 'yes'", () => {
    const r = schema.safeParse({ ...base, needsTransport: "yes", transportPointId: "" });
    expect(issues(r)).toEqual({ transportPointId: "transport_point_required" });
    const bad = schema.safeParse({ ...base, needsTransport: "yes", transportPointId: "nasr-city" });
    expect(issues(bad)).toMatchObject({ transportPointId: "transport_point_required" });
  });

  it("accepts yes + point and no without a point", () => {
    const yes = schema.parse({ ...base, needsTransport: "yes", transportPointId: POINT_ID });
    expect(toTransportChoice(yes)).toEqual({ needsTransport: true, transportPointId: POINT_ID });
    const no = schema.parse({ ...base, needsTransport: "no", transportPointId: POINT_ID });
    expect(toTransportChoice(no)).toEqual({ needsTransport: false, transportPointId: null });
  });

  it("is skipped when no pickup points are offered", () => {
    const r = registrationSchemaFor(false).parse({ ...base, needsTransport: "", transportPointId: "" });
    expect(toTransportChoice(r)).toEqual({ needsTransport: null, transportPointId: null });
  });

  it("validates later changes the same way", () => {
    expect(transportChoiceSchema.safeParse({ needsTransport: "yes" }).success).toBe(false);
    expect(transportChoiceSchema.parse({ needsTransport: "no" })).toEqual({ needsTransport: "no", transportPointId: null });
  });
});

describe("pickup point admin form", () => {
  const valid = { name_en: " Nasr  City ", name_ar: "مدينة نصر", pickup_time: "07:30", sort_order: "60", is_active: true };

  it("normalises names and coerces order", () => {
    expect(transportPointSchema.parse(valid)).toMatchObject({
      name_en: "Nasr City",
      name_ar: "مدينة نصر",
      details_en: null,
      pickup_time: "07:30",
      sort_order: 60,
    });
  });

  it("rejects bad times and blank names", () => {
    expect(issues(transportPointSchema.safeParse({ ...valid, pickup_time: "25:00" }))).toEqual({ pickup_time: "invalid_time" });
    expect(issues(transportPointSchema.safeParse({ ...valid, name_ar: " " }))).toEqual({ name_ar: "too_short" });
    expect(transportPointSchema.parse({ ...valid, pickup_time: "" }).pickup_time).toBeNull();
  });
});

describe("admin transport filter", () => {
  it("accepts yes/no/none or a point id and drops anything else", () => {
    expect(studentFilterSchema.parse({ transport: "yes" }).transport).toBe("yes");
    expect(studentFilterSchema.parse({ transport: POINT_ID }).transport).toBe(POINT_ID);
    expect(studentFilterSchema.parse({ transport: "'; drop" }).transport).toBeUndefined();
  });
});

describe("transport display", () => {
  const point = { name_en: "Nasr City", name_ar: "مدينة نصر", details_en: null, details_ar: null, pickup_time: "07:30:00" };

  it("formats pickup times per locale", () => {
    expect(formatClockTime("07:30:00", "en")).toMatch(/^7:30\s?am$/i);
    expect(formatClockTime("19:05", "ar")).toMatch(/^7:05\s?م$/);
    expect(formatClockTime(null, "en")).toBeNull();
    expect(toTimeInput("07:30:00")).toBe("07:30");
  });

  it("shows the name in the reader's language", () => {
    expect(pointSummary(point, "en")).toMatch(/^Nasr City · 7:30/);
    expect(pointSummary({ ...point, pickup_time: null }, "ar")).toBe("مدينة نصر");
  });

  it("builds the ticket line", () => {
    expect(ticketTransportText(null, null, "en", "Own transport")).toBeNull();
    expect(ticketTransportText(false, null, "en", "Own transport")).toBe("Own transport");
    expect(ticketTransportText(true, { ...point, pickup_time: null }, "ar", "x")).toBe("مدينة نصر");
  });

  it("locks changes once check-in opens, the event starts or the ticket isn't active", () => {
    const now = new Date("2027-02-01T10:00:00Z");
    const open = { checkin_opens_at: null, starts_at: "2027-02-05T06:00:00Z" };
    expect(isTransportLocked(open, "active", now)).toBe(false);
    expect(isTransportLocked(open, "cancelled", now)).toBe(true);
    expect(isTransportLocked({ ...open, checkin_opens_at: "2027-02-01T09:00:00Z" }, "active", now)).toBe(true);
    expect(isTransportLocked({ ...open, starts_at: "2027-01-31T00:00:00Z" }, "active", now)).toBe(true);
  });
});

describe("transport in email and CSV", () => {
  it("includes the pickup point in the confirmation email when set", () => {
    const data = {
      locale: "ar" as const,
      kind: "registration_confirmation" as const,
      name: "منى",
      reference: "BSL-7KQ4-M2XD",
      eventTitle: "قمة بوصلة",
      dateText: null,
      venueText: null,
      dashboardUrl: "https://bousla.example/sign-in",
    };
    const withPickup = renderTicketEmail({ ...data, transportText: "مدينة نصر" });
    expect(withPickup.html).toContain("المواصلات");
    expect(withPickup.text).toContain("المواصلات: مدينة نصر");
    expect(renderTicketEmail(data).html).not.toContain("المواصلات");
  });

  it("keeps Arabic pickup names intact in the CSV", () => {
    const csv = toCsv(["Pickup point (Arabic)"], [["مدينة نصر"]]);
    expect(csv).toContain('"مدينة نصر"');
  });
});

describe("sign-in limits", async () => {
  const { describeProviderLimit, waitMinutes } = await import("@/lib/auth-limits");
  it("maps Supabase 429s to actionable reasons", () => {
    expect(describeProviderLimit("over_request_rate_limit", "For security purposes, you can only request this after 42 seconds.")).toEqual({
      reason: "cooldown",
      retryAfterSeconds: 42,
    });
    expect(describeProviderLimit("over_email_send_rate_limit", "Email rate limit exceeded")).toEqual({
      reason: "email_quota",
      retryAfterSeconds: 3600,
    });
    expect(describeProviderLimit(undefined, "Too many requests").reason).toBe("cooldown");
    expect(waitMinutes(30)).toBe(1);
    expect(waitMinutes(901)).toBe(16);
  });
});

describe("event time range", async () => {
  const { formatEventTimeRange, formatLongDate } = await import("@/lib/format");
  it("formats 2–10 PM Cairo in both languages", () => {
    expect(formatEventTimeRange("2027-02-05T12:00:00Z", "2027-02-05T20:00:00Z", "en")).toMatch(/^2:00\s?pm – 10:00\s?pm$/i);
    expect(formatEventTimeRange("2027-02-05T12:00:00Z", null, "ar")).toMatch(/^2:00\s?م$/);
    expect(formatLongDate("2027-01-30T10:00:00Z", "en")).toBe("Saturday, 30 January 2027");
  });
});
