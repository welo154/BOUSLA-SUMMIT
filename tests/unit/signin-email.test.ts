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
