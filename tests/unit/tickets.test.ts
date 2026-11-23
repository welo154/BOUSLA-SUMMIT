import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decryptToken,
  encryptToken,
  generateAdmissionToken,
  generateReference,
  hashToken,
  normalizeReference,
  parseQrPayload,
  REFERENCE_RE,
  toByteaHex,
  toQrPayload,
} from "@/lib/security/tickets";

const keys = { encryptionKey: randomBytes(32), hmacKey: randomBytes(32) };
const owner = "6a3f4b6e-5d1c-4f8e-9a2b-1c2d3e4f5a6b";

describe("admission tokens", () => {
  it("are 256-bit, URL-safe and unique", () => {
    const tokens = new Set(Array.from({ length: 1000 }, generateAdmissionToken));
    expect(tokens.size).toBe(1000);
    for (const t of tokens) {
      expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(t, "base64url")).toHaveLength(32);
    }
  });

  it("QR payload round-trips and contains no personal data", () => {
    const token = generateAdmissionToken();
    const payload = toQrPayload(token);
    expect(payload).toBe(`BSL1:${token}`);
    expect(parseQrPayload(payload)).toBe(token);
    expect(parseQrPayload(`  ${payload}\n`)).toBe(token);
  });

  it("rejects unrelated or malformed QR content (including the public registration URL)", () => {
    for (const bad of [
      "https://bousla.example/register",
      "BSL1:short",
      `BSL2:${generateAdmissionToken()}`,
      `BSL1:${generateAdmissionToken()}extra`,
      "",
      "<script>",
    ]) {
      expect(parseQrPayload(bad)).toBeNull();
    }
  });

  it("hash is keyed (HMAC) and deterministic", () => {
    const token = generateAdmissionToken();
    expect(hashToken(token, keys).equals(hashToken(token, keys))).toBe(true);
    expect(hashToken(token, keys)).toHaveLength(32);
    expect(hashToken(token, { hmacKey: randomBytes(32) }).equals(hashToken(token, keys))).toBe(false);
    expect(toByteaHex(Buffer.from([0xde, 0xad]))).toBe("\\xdead");
  });

  it("encryption round-trips and is bound to the owner", () => {
    const token = generateAdmissionToken();
    const ct = encryptToken(token, owner, keys);
    expect(ct.startsWith("v1.")).toBe(true);
    expect(ct).not.toContain(token);
    expect(decryptToken(ct, owner, keys)).toBe(token);
    expect(() => decryptToken(ct, "00000000-0000-0000-0000-000000000000", keys)).toThrow();
    expect(() => decryptToken(ct, owner, { encryptionKey: randomBytes(32) })).toThrow();
    // Tampering is detected by the GCM tag.
    const raw = Buffer.from(ct.slice(3), "base64url");
    raw[14] ^= 0xff;
    expect(() => decryptToken(`v1.${raw.toString("base64url")}`, owner, keys)).toThrow();
  });

  it("uses a fresh IV each time", () => {
    const token = generateAdmissionToken();
    expect(encryptToken(token, owner, keys)).not.toBe(encryptToken(token, owner, keys));
  });
});

describe("ticket references", () => {
  it("are random Crockford base32 and match the DB constraint", () => {
    const refs = Array.from({ length: 500 }, generateReference);
    for (const r of refs) expect(r).toMatch(REFERENCE_RE);
    expect(new Set(refs).size).toBe(500);
  });

  it("normalises staff input", () => {
    expect(normalizeReference("bsl-7kq4-m2xd")).toBe("BSL-7KQ4-M2XD");
    expect(normalizeReference("BSL 7KQ4 M2XD")).toBe("BSL-7KQ4-M2XD");
    expect(normalizeReference("7kq4m2xd")).toBe("BSL-7KQ4-M2XD");
    expect(normalizeReference("BSL-7KQ4–M2XD")).toBe("BSL-7KQ4-M2XD");
    // Look-alikes in the code part are corrected; the BSL prefix is untouched.
    expect(normalizeReference("BSL-OKQ4-I2XL")).toBe("BSL-0KQ4-12X1");
    expect(normalizeReference("BSL-UUUU-0000")).toBeNull();
    expect(normalizeReference("hello")).toBeNull();
    expect(normalizeReference("' or 1=1 --")).toBeNull();
  });
});
