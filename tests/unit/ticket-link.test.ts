import { describe, expect, it } from "vitest";
import { renderTicketLinkEmail } from "@/lib/services/email/auth-email";
import { renderTicketEmail } from "@/lib/services/email/templates";
import { makeTicketLinkToken, parseTicketLinkToken, verifyTicketLinkToken } from "@/lib/security/ticket-link";

const key = Buffer.alloc(32, 7);
const other = Buffer.alloc(32, 8);
const id = "3f2b8a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";

describe("ticket link tokens", () => {
  it("round-trips for the same user and version", () => {
    const token = makeTicketLinkToken(id, 1, key);
    expect(token.startsWith(`${id}.`)).toBe(true);
    expect(verifyTicketLinkToken(token, 1, key)).toBe(id);
  });

  it("is revoked by bumping the version", () => {
    const token = makeTicketLinkToken(id, 1, key);
    expect(verifyTicketLinkToken(token, 2, key)).toBeNull();
    expect(verifyTicketLinkToken(makeTicketLinkToken(id, 2, key), 2, key)).toBe(id);
  });

  it("rejects another key, another user and tampering", () => {
    const token = makeTicketLinkToken(id, 1, key);
    expect(verifyTicketLinkToken(token, 1, other)).toBeNull();
    const otherId = "00000000-0000-4000-8000-000000000001";
    expect(verifyTicketLinkToken(`${otherId}.${token.split(".")[1]}`, 1, key)).toBeNull();
    const sig = token.split(".")[1]!;
    const flipped = `${id}.${sig[0] === "A" ? "B" : "A"}${sig.slice(1)}`;
    expect(verifyTicketLinkToken(flipped, 1, key)).toBeNull();
  });

  it("parses only well-formed tokens", () => {
    expect(parseTicketLinkToken("nope")).toBeNull();
    expect(parseTicketLinkToken(`${id}.short`)).toBeNull();
    expect(parseTicketLinkToken(`not-a-uuid.${"a".repeat(32)}`)).toBeNull();
    expect(parseTicketLinkToken(`${id}.${"a".repeat(32)}.x`)).toBeNull();
    expect(parseTicketLinkToken(`${id.toUpperCase()}.${"a".repeat(32)}`)?.userId).toBe(id);
  });
});

describe("emails carry the personal ticket link", () => {
  it("ticket email uses an Open my ticket button instead of sign-in", () => {
    const link = `https://bousla.test/my-ticket/${makeTicketLinkToken(id, 1, key)}`;
    const { html, text } = renderTicketEmail({
      locale: "en",
      kind: "registration_confirmation",
      name: "Mona",
      reference: "BSL-ABCD",
      eventTitle: "Bousla Summit",
      dateText: null,
      venueText: null,
      dashboardUrl: link,
    });
    expect(html).toContain(link);
    expect(html).toContain("Open my ticket");
    expect(html).not.toContain("Sign in to view");
    expect(text).toContain(link);
  });

  it("duplicate-email notice links to the ticket in both languages", () => {
    const link = "https://bousla.test/my-ticket/x";
    expect(renderTicketLinkEmail("en", link).html).toContain(link);
    const ar = renderTicketLinkEmail("ar", link);
    expect(ar.html).toContain('dir="rtl"');
    expect(ar.html).toContain("افتح تذكرتي");
  });
});
