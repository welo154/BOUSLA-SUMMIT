import { describe, expect, it } from "vitest";
import { isIos, parseOfflineTicket } from "@/lib/pwa/offline-ticket";

const valid = {
  v: 1,
  holderName: "Mona Ahmed",
  reference: "BSL-7KQ4-M2XD",
  qrSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h1v1H0z"/></svg>',
  eventTitle: "Bousla Summit",
  dateText: "Fri 5 Feb 2027",
  venueText: "Seven Pillars International School",
  transportText: null,
  locale: "en",
  savedAt: "2026-12-11T20:00:00.000Z",
};

describe("parseOfflineTicket", () => {
  it("accepts a ticket saved by the dashboard", () => {
    expect(parseOfflineTicket(JSON.stringify(valid))?.reference).toBe("BSL-7KQ4-M2XD");
    expect(parseOfflineTicket(JSON.stringify({ ...valid, transportText: "Nasr City · 7:30 am" }))?.transportText).toBe(
      "Nasr City · 7:30 am",
    );
  });

  it("rejects missing, corrupt or old-format data", () => {
    expect(parseOfflineTicket(null)).toBeNull();
    expect(parseOfflineTicket("{not json")).toBeNull();
    expect(parseOfflineTicket(JSON.stringify({ ...valid, v: 0 }))).toBeNull();
    expect(parseOfflineTicket(JSON.stringify({ ...valid, reference: "" }))).toBeNull();
    expect(parseOfflineTicket(JSON.stringify({ ...valid, transportText: 3 }))).toBeNull();
  });

  it("never renders markup that isn't a plain QR svg", () => {
    expect(parseOfflineTicket(JSON.stringify({ ...valid, qrSvg: "<img src=x onerror=alert(1)>" }))).toBeNull();
    expect(parseOfflineTicket(JSON.stringify({ ...valid, qrSvg: "<svg><script>alert(1)</script></svg>" }))).toBeNull();
    expect(parseOfflineTicket(JSON.stringify({ ...valid, qrSvg: '<svg onload="alert(1)"></svg>' }))).toBeNull();
  });
});

describe("isIos", () => {
  it("detects iPhone and iPadOS (which reports as a Mac with touch)", () => {
    expect(isIos("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", "iPhone", 5)).toBe(true);
    expect(isIos("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 5)).toBe(true);
    expect(isIos("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 0)).toBe(false);
    expect(isIos("Mozilla/5.0 (Linux; Android 15; Pixel 9)", "Linux armv8l", 5)).toBe(false);
  });
});
