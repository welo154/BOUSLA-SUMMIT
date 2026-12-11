import { describe, expect, it } from "vitest";
import { newPasswordSchema, passwordSignInSchema } from "@/lib/validation";

describe("staff password sign-in validation", () => {
  it("normalises the email and requires a password", () => {
    const ok = passwordSignInSchema.safeParse({ email: " Bousla.Summit@Gmail.com ", password: "x" });
    expect(ok.success && ok.data.email).toBe("bousla.summit@gmail.com");
    expect(passwordSignInSchema.safeParse({ email: "a@b.co", password: "" }).success).toBe(false);
  });

  it("enforces length and matching confirmation for new passwords", () => {
    expect(newPasswordSchema.safeParse({ password: "short", confirm: "short" }).error?.issues[0]?.message).toBe("password_too_short");
    expect(newPasswordSchema.safeParse({ password: "long-enough-1", confirm: "different-1" }).error?.issues[0]?.message).toBe("password_mismatch");
    expect(newPasswordSchema.safeParse({ password: "x".repeat(73), confirm: "x".repeat(73) }).success).toBe(false);
    expect(newPasswordSchema.safeParse({ password: "long-enough-1", confirm: "long-enough-1" }).success).toBe(true);
  });
});
