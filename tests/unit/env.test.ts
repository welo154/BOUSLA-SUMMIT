import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
  vi.resetModules();
});

describe("ticketSecrets", () => {
  it("explains placeholders/invalid values without printing them", async () => {
    process.env.TICKET_ENCRYPTION_KEY = "<generate>";
    process.env.APP_HMAC_SECRET = "c2hvcnQ="; // valid base64 but only 5 bytes
    const { ticketSecrets } = await import("@/lib/env");
    let message = "";
    try {
      ticketSecrets();
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain("TICKET_ENCRYPTION_KEY: 32 random bytes in base64");
    expect(message).toContain("APP_HMAC_SECRET");
    expect(message).toContain("npm run env:secrets");
    expect(message).not.toContain("<generate>");
    expect(message).not.toContain("c2hvcnQ=");
  });

  it("accepts keys wrapped in quotes or spaces from copy-paste", async () => {
    const a = randomBytes(32).toString("base64");
    const b = randomBytes(32).toString("base64");
    process.env.TICKET_ENCRYPTION_KEY = ` "${a}" `;
    process.env.APP_HMAC_SECRET = `'${b}'`;
    const { ticketSecrets } = await import("@/lib/env");
    const keys = ticketSecrets();
    expect(keys.encryptionKey.toString("base64")).toBe(a);
    expect(keys.hmacKey.toString("base64")).toBe(b);
  });
});
