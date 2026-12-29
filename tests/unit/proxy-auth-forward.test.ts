import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { staffRegisterHref } from "@/lib/promo";
import { proxy } from "@/proxy";

describe("proxy forwards stray sign-in links to /auth/callback", () => {
  it("sends ?code= on the landing page to the callback with all params", async () => {
    const res = await proxy(new NextRequest("https://bousla.test/?code=abc123&next=%2Fadmin"));
    expect(res.status).toBe(307);
    const to = new URL(res.headers.get("location")!);
    expect(to.pathname).toBe("/auth/callback");
    expect(to.searchParams.get("code")).toBe("abc123");
    expect(to.searchParams.get("next")).toBe("/admin");
  });

  it("forwards token_hash links and Supabase error redirects", async () => {
    const a = await proxy(new NextRequest("https://bousla.test/sign-in?token_hash=h&type=email"));
    expect(new URL(a.headers.get("location")!).pathname).toBe("/auth/callback");
    const b = await proxy(new NextRequest("https://bousla.test/?error=access_denied&error_code=otp_expired"));
    expect(new URL(b.headers.get("location")!).pathname).toBe("/auth/callback");
  });

  it("leaves the callback itself and normal pages alone", async () => {
    const a = await proxy(new NextRequest("https://bousla.test/auth/callback?code=abc"));
    expect(a.headers.get("location")).toBeNull();
    const b = await proxy(new NextRequest("https://bousla.test/register"));
    expect(b.headers.get("location")).toBeNull();
  });

  it("leaves a shared staff link alone", async () => {
    const res = await proxy(new NextRequest(`https://bousla.test${staffRegisterHref("BOUSLA-STAFF")}`));
    expect(res.headers.get("location")).toBeNull();
  });
});
