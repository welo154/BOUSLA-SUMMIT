import { describe, expect, it } from "vitest";
import { ar } from "@/lib/i18n/ar";
import { en } from "@/lib/i18n/en";
import { otpSchema } from "@/lib/validation";

const email = "student@example.com";

describe("sign-in code length", () => {
  // Supabase Auth's OTP length is a project setting (6 by default in older
  // projects, 8 in newer ones). The site must accept whatever is emailed.
  it.each(["123456", "1234567", "12345678", " 12345678 "])("accepts %j", (code) => {
    expect(otpSchema.safeParse({ email, code }).success).toBe(true);
  });

  it.each(["12345", "123456789", "1234abcd", ""])("rejects %j", (code) => {
    expect(otpSchema.safeParse({ email, code }).success).toBe(false);
  });

  it("does not promise a fixed number of digits in either language", () => {
    for (const s of [en.auth.checkEmailBody, en.auth.code, ar.auth.checkEmailBody, ar.auth.code]) {
      expect(s).not.toMatch(/[0-9٠-٩]/);
    }
    expect(JSON.stringify(en)).not.toMatch(/6-digit/);
    expect(JSON.stringify(ar)).not.toMatch(/٦ أرقام/);
  });
});
