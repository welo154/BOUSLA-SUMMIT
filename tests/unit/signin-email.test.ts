import { describe, expect, it } from "vitest";
import { renderSignInEmail } from "@/lib/services/email/auth-email";

describe("Resend sign-in email", () => {
  it("contains the link and the code, escaped", () => {
    const link = "https://bousla-summit.com/auth/callback?token_hash=abc&type=magiclink&next=%2Fregister";
    const m = renderSignInEmail("en", link, "123456");
    expect(m.html).toContain(link.replace(/&/g, "&amp;"));
    expect(m.html).toContain("123456");
    expect(m.text).toContain(link);
  });

  it("renders Arabic right-to-left", () => {
    const m = renderSignInEmail("ar", "https://x.test/a", "654321");
    expect(m.html).toContain('dir="rtl"');
    expect(m.html).toContain("تسجيل الدخول");
  });
});

import { renderTicketEmail } from "@/lib/services/email/templates";

describe("ticket email QR", () => {
  const base = {
    locale: "en" as const,
    name: "Sara",
    reference: "BSL-ABCD-EFGH",
    eventTitle: "Bousla Summit",
    dateText: null,
    venueText: null,
    dashboardUrl: "https://bousla-summit.com/sign-in?next=%2Fdashboard",
    kind: "registration_confirmation" as const,
  };
  it("embeds the inline QR by content id when given", () => {
    const m = renderTicketEmail({ ...base, qrCid: "bousla-ticket-qr" });
    expect(m.html).toContain('src="cid:bousla-ticket-qr"');
    expect(m.html).toContain("Show this QR code at the entrance");
    expect(m.html).toContain(base.dashboardUrl.replace(/&/g, "&amp;"));
  });
  it("has no image without a QR", () => {
    expect(renderTicketEmail(base).html).not.toContain("cid:");
    expect(renderTicketEmail({ ...base, locale: "ar", qrCid: "q" }).html).toContain("اعرض هذا الكود");
  });
});
